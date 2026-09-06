import type {
  CoachAskResponse,
  CoachConversation,
  CoachConversationMessage,
  CoachMode,
  GameIdentity,
  JsonScalar,
  ObservedEventEnvelope,
  VisibleAction,
  VisiblePageSnapshot,
  VisibleVisualElement,
} from "@bga-ai-coach/protocol";

import {
  gameSlugFromUrl,
  normalizeGameSlug,
  slugFromPath,
} from "./game-identity.js";
import { isGameObservationEndpoint } from "./observation-policy.js";
import { isLikelyRuleLink, normalizeVisibleRuleUrl } from "./rule-links.js";
import { shouldResyncServer } from "./server-sync.js";

const API_BASE = "http://127.0.0.1:43127";
const HOST_ID = "bga-ai-coach-host";
const MAX_TRANSPORT_TEXT = 500_000;
const pageWindow = typeof unsafeWindow === "undefined" ? window : unsafeWindow;
const originalFetch = pageWindow.fetch.bind(pageWindow);

let identity: GameIdentity | undefined;
let captureActive = false;
let rawForGameSlugs = new Set<string>();
let connected = false;
let serverStartedAt: number | undefined;
let lastVisible: VisiblePageSnapshot | undefined;
let mutationTimer: number | undefined;
let mutationCount = 0;

interface CoachElements {
  host: HTMLElement;
  panel: HTMLElement;
  status: HTMLElement;
  game: HTMLElement;
  thread: HTMLElement;
  error: HTMLElement;
  question: HTMLTextAreaElement;
  ask: HTMLButtonElement;
  newConversation: HTMLButtonElement;
  modes: HTMLButtonElement[];
}

let ui: CoachElements | undefined;
let selectedMode: CoachMode = "rules";
let conversation: CoachConversation | undefined;
let pendingQuestion: string | undefined;

void bootstrap();

async function bootstrap(): Promise<void> {
  installReadOnlyFetchObserver();
  installReadOnlyXhrObserver();
  await domReady();
  if (window.top === window.self) ui = mountCoachUi();
  refreshIdentity();
  lastVisible = captureVisiblePage();
  installDomObserver();
  await postObservation({
    timestamp: Date.now(),
    source: "initial",
    visibleAfter: lastVisible,
  });
  void pollStatus();
  window.setInterval(refreshIdentity, 4_000);
}

function refreshIdentity(): void {
  const next = detectIdentity();
  if (!next) return;
  const changed = !identity || identityKey(identity) !== identityKey(next);
  identity = next;
  if (ui) ui.game.textContent = next.displayName ?? next.gameSlug;
  if (changed && ui) void restoreConversation(next);
  if (changed && lastVisible) {
    void postObservation({
      timestamp: Date.now(),
      source: "initial",
      eventName: "identity-detected",
      visibleAfter: lastVisible,
      ...(shouldReadRaw() ? { raw: captureInitialPageState() } : {}),
    });
  }
}

function detectIdentity(): GameIdentity | undefined {
  const globals = [pageWindow.g_gamedatas, pageWindow.gameui].filter(isRecord);
  const gameFrameUrl = detectGameFrameUrl();
  const fromGlobals = firstString(globals, [
    "game_name",
    "gameName",
    "game",
    "game_slug",
  ]);
  const query = new URL(location.href).searchParams;
  const fromQuery = query.get("game") ?? undefined;
  const fromBody =
    document.body?.dataset.gameName ?? document.body?.dataset.game;
  const rawSlug =
    fromGlobals ??
    fromQuery ??
    fromBody ??
    gameSlugFromUrl(gameFrameUrl) ??
    slugFromPath(location.pathname);
  const gameSlug = normalizeGameSlug(rawSlug);
  if (!gameSlug) return undefined;

  const tableId =
    query.get("table") ??
    query.get("tableid") ??
    gameFrameUrl?.searchParams.get("table") ??
    gameFrameUrl?.searchParams.get("tableid") ??
    firstString(globals, ["table_id", "tableId"]) ??
    undefined;
  const playerId = firstString(globals, [
    "player_id",
    "playerId",
    "current_player_id",
  ]);
  const displayName = cleanDocumentTitle(document.title);
  return {
    platform: "bga",
    gameSlug,
    ...(displayName ? { displayName } : {}),
    ...(tableId ? { tableId } : {}),
    ...(playerId ? { playerId } : {}),
    locale: (document.documentElement.lang || navigator.language || "en").slice(
      0,
      20,
    ),
  };
}

function detectGameFrameUrl(): URL | undefined {
  const frame = document.querySelector<HTMLIFrameElement>("iframe#gameIframe");
  if (!frame?.src) return undefined;
  try {
    return new URL(frame.src, location.href);
  } catch {
    return undefined;
  }
}

function captureVisiblePage(): VisiblePageSnapshot {
  const root =
    document.querySelector<HTMLElement>("#overall-content.gamestate_gameEnd") ??
    document.querySelector<HTMLElement>("#game_play_area") ??
    document.querySelector<HTMLElement>("#game_play_area_wrap") ??
    document.querySelector<HTMLElement>(".game_play_area") ??
    document.querySelector<HTMLElement>("main") ??
    document.body;
  if (!root) return { title: document.title };

  const actions: VisibleAction[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(
    'button,[role="button"],[role="menuitem"],a[href]',
  )) {
    if (
      actions.length >= 80 ||
      !isVisible(element) ||
      element.closest(`#${HOST_ID}`)
    )
      continue;
    const label = visibleLabel(element);
    if (!label) continue;
    actions.push({
      ...(element.id ? { id: element.id.slice(0, 160) } : {}),
      label,
      enabled:
        !(element instanceof HTMLButtonElement && element.disabled) &&
        element.getAttribute("aria-disabled") !== "true",
      kind:
        element instanceof HTMLButtonElement
          ? "button"
          : element instanceof HTMLAnchorElement
            ? "link"
            : element.getAttribute("role") === "menuitem"
              ? "menuitem"
              : "other",
    });
  }

  const fields: Record<string, JsonScalar> = {};
  const fieldSelector = [
    "[data-coach-field]",
    "[aria-live]",
    '[role="status"]',
    '[id*="round" i]',
    '[id*="phase" i]',
    '[id*="turn" i]',
    '[id*="active_player" i]',
    '[id*="current_player" i]',
    '[id*="counter" i]',
    '[id*="resource" i]',
    '[id*="score" i]',
  ].join(",");
  for (const element of root.querySelectorAll<HTMLElement>(fieldSelector)) {
    if (Object.keys(fields).length >= 120 || !isVisible(element)) continue;
    const key =
      element.dataset.coachField ??
      element.id ??
      element.getAttribute("aria-label") ??
      element.getAttribute("role");
    const value = visibleLabel(element, 180);
    if (key && value) fields[key.slice(0, 160)] = value;
  }

  const seenRuleUrls = new Set<string>();
  const ruleLinks = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .flatMap((link) => {
      if (!isVisible(link)) return [];
      const title = visibleLabel(link, 300);
      if (!isLikelyRuleLink(title, link.href)) return [];
      const url = normalizeVisibleRuleUrl(link.href);
      if (!url || seenRuleUrls.has(url)) return [];
      seenRuleUrls.add(url);
      return [{ title: title || "Rules", url }];
    })
    .slice(0, 20);
  const visuals = captureVisibleVisuals(root);

  return {
    title: document.title.slice(0, 500),
    text: (root.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 12_000),
    ...(actions.length ? { actions } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(ruleLinks.length ? { ruleLinks } : {}),
    ...(visuals.length ? { visuals } : {}),
  };
}

function captureVisibleVisuals(root: HTMLElement): VisibleVisualElement[] {
  const selector = [
    "img",
    '[class*="card" i]',
    '[class*="tile" i]',
    '[class*="token" i]',
    '[class*="piece" i]',
    '[class*="quest" i]',
    '[id*="card" i]',
    '[id*="tile" i]',
    '[id*="token" i]',
    '[id*="quest" i]',
  ].join(",");
  const candidates = [...root.querySelectorAll<HTMLElement>(selector)].slice(
    0,
    1_200,
  );
  const visuals: VisibleVisualElement[] = [];
  const seen = new Set<string>();

  for (const element of candidates) {
    if (
      visuals.length >= 240 ||
      element.closest(`#${HOST_ID}`) ||
      !isVisuallyExposed(element)
    )
      continue;
    const style = getComputedStyle(element);
    const imageUrl =
      element instanceof HTMLImageElement
        ? element.currentSrc || element.src
        : cssImageUrl(style.backgroundImage);
    const url = imageUrl ? safeBgaAssetUrl(imageUrl) : undefined;
    if (!url) continue;

    const box = element.getBoundingClientRect();
    if (box.width < 24 || box.height < 24) continue;
    const owner = semanticVisualOwner(element, root);
    const id = element.id || owner?.id || undefined;
    if (id && /(?:back|fake-top-card)(?:-|$)/i.test(id)) continue;
    const containerId = visualContainerId(element, owner, root);
    const key = id
      ? id.slice(0, 240)
      : `${element.tagName.toLocaleLowerCase()}:${Math.round(box.x)}:${Math.round(box.y)}:${url}`.slice(
          0,
          240,
        );
    const duplicateKey = `${key}\u0000${url}`;
    if (seen.has(duplicateKey)) continue;
    seen.add(duplicateKey);

    const data = copyVisibleDataset(element, root);
    const classes = [
      ...new Set([
        ...element.classList,
        ...(owner && owner !== element ? [...owner.classList] : []),
      ]),
    ]
      .slice(0, 16)
      .map((item) => item.slice(0, 120));
    const backgroundPosition =
      element instanceof HTMLImageElement
        ? undefined
        : style.backgroundPosition;
    const backgroundSize =
      element instanceof HTMLImageElement ? undefined : style.backgroundSize;
    const sprite =
      backgroundPosition && backgroundSize
        ? parseSpriteCrop(backgroundPosition, backgroundSize)
        : undefined;
    const label =
      element.getAttribute("aria-label") ??
      element.getAttribute("title") ??
      owner?.getAttribute("aria-label") ??
      owner?.getAttribute("title") ??
      undefined;
    const text =
      visibleLabel(element, 500) || visibleLabel(owner ?? element, 500);

    visuals.push({
      key,
      tag: element.tagName.toLocaleLowerCase(),
      ...(id ? { id: id.slice(0, 200) } : {}),
      ...(containerId ? { containerId } : {}),
      ...(classes.length ? { classes } : {}),
      ...(text ? { text } : {}),
      ...(label ? { label: label.slice(0, 500) } : {}),
      ...(Object.keys(data).length ? { data } : {}),
      box: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      },
      asset: {
        kind: element instanceof HTMLImageElement ? "image" : "background",
        url,
        ...(backgroundPosition ? { backgroundPosition } : {}),
        ...(backgroundSize ? { backgroundSize } : {}),
        ...(element instanceof HTMLImageElement && element.naturalWidth
          ? { naturalWidth: element.naturalWidth }
          : {}),
        ...(element instanceof HTMLImageElement && element.naturalHeight
          ? { naturalHeight: element.naturalHeight }
          : {}),
        ...(sprite ? { sprite } : {}),
      },
    });
  }
  return visuals;
}

function installReadOnlyFetchObserver(): void {
  pageWindow.fetch = async function observedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const visibleBefore = document.body ? captureVisiblePage() : undefined;
    const response = await originalFetch(input, init);
    const endpoint = requestEndpoint(input);
    void observeFetchResponse(response.clone(), endpoint, visibleBefore);
    return response;
  };
}

async function observeFetchResponse(
  response: Response,
  endpoint: string | undefined,
  visibleBefore: VisiblePageSnapshot | undefined,
): Promise<void> {
  const raw = shouldReadTransportRaw(endpoint)
    ? await readResponseClone(response)
    : undefined;
  await postObservation({
    timestamp: Date.now(),
    source: "fetch",
    ...(endpoint ? { endpoint } : {}),
    ...(raw !== undefined ? { raw } : {}),
    ...(visibleBefore ? { visibleBefore } : {}),
    visibleAfter: document.body ? captureVisiblePage() : undefined,
  });
}

function installReadOnlyXhrObserver(): void {
  const OriginalXhr = pageWindow.XMLHttpRequest;
  const originalOpen = OriginalXhr.prototype.open;
  const originalSend = OriginalXhr.prototype.send;
  const metadata = new WeakMap<
    XMLHttpRequest,
    { endpoint?: string; visibleBefore?: VisiblePageSnapshot }
  >();

  OriginalXhr.prototype.open = function observedOpen(
    method: string,
    url: string | URL,
    async = true,
    username?: string | null,
    password?: string | null,
  ): void {
    metadata.set(this, { endpoint: safeEndpoint(String(url)) });
    Reflect.apply(originalOpen, this, [method, url, async, username, password]);
  };

  OriginalXhr.prototype.send = function observedSend(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const current = metadata.get(this) ?? {};
    current.visibleBefore = document.body ? captureVisiblePage() : undefined;
    metadata.set(this, current);
    this.addEventListener(
      "load",
      () => {
        const observed = metadata.get(this);
        const raw = shouldReadTransportRaw(observed?.endpoint)
          ? readXhrResponse(this)
          : undefined;
        void postObservation({
          timestamp: Date.now(),
          source: "xhr",
          ...(observed?.endpoint ? { endpoint: observed.endpoint } : {}),
          ...(raw !== undefined ? { raw } : {}),
          ...(observed?.visibleBefore
            ? { visibleBefore: observed.visibleBefore }
            : {}),
          visibleAfter: document.body ? captureVisiblePage() : undefined,
        });
      },
      { once: true },
    );
    originalSend.call(this, body);
  };
}

function installDomObserver(): void {
  const observer = new MutationObserver((records) => {
    mutationCount += records.length;
    if (mutationTimer !== undefined) window.clearTimeout(mutationTimer);
    mutationTimer = window.setTimeout(() => {
      const next = captureVisiblePage();
      const before = lastVisible;
      lastVisible = next;
      if (!before || visibleSignature(before) === visibleSignature(next))
        return;
      void postObservation({
        timestamp: Date.now(),
        source: "dom",
        eventName: "visible-state-change",
        ...(captureActive ? { raw: { mutationCount } } : {}),
        visibleBefore: before,
        visibleAfter: next,
      });
      mutationCount = 0;
    }, 450);
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "class",
      "hidden",
      "aria-hidden",
      "aria-disabled",
      "disabled",
      "data-slot-id",
    ],
  });
}

async function postObservation(
  partial: Omit<ObservedEventEnvelope, "identity">,
): Promise<void> {
  if (!identity) refreshIdentity();
  if (!identity) return;
  try {
    await localJson("/api/events", {
      method: "POST",
      body: { ...partial, identity },
    });
    setConnection(true);
  } catch {
    setConnection(false);
  }
}

async function pollStatus(): Promise<void> {
  let previousCapture = false;
  let previousModRaw = false;
  while (true) {
    try {
      const status = await localJson<{
        startedAt?: number;
        capture?: { active?: boolean };
        connection?: string;
        observation?: { rawForGameSlugs?: string[] };
      }>("/api/status");
      captureActive = Boolean(status.capture?.active);
      rawForGameSlugs = new Set(status.observation?.rawForGameSlugs ?? []);
      const modRawActive = isModRawActive();
      const shouldResync = shouldResyncServer(
        connected,
        serverStartedAt,
        status.startedAt,
      );
      serverStartedAt = status.startedAt ?? serverStartedAt;
      setConnection(true);
      if (
        shouldResync ||
        (captureActive && !previousCapture) ||
        (modRawActive && !previousModRaw)
      ) {
        const visible = captureVisiblePage();
        const includeRaw =
          captureActive || modRawActive || (shouldResync && shouldReadRaw());
        await postObservation({
          timestamp: Date.now(),
          source: "initial",
          eventName: shouldResync
            ? "server-synchronized"
            : captureActive && !previousCapture
              ? "developer-capture-started"
              : "mod-observation-started",
          ...(includeRaw ? { raw: captureInitialPageState() } : {}),
          visibleBefore: lastVisible,
          visibleAfter: visible,
        });
        lastVisible = visible;
      }
      previousCapture = captureActive;
      previousModRaw = modRawActive;
    } catch {
      setConnection(false);
    }
    await delay(2_500);
  }
}

function captureInitialPageState(): Record<string, unknown> {
  return {
    location: `${location.origin}${location.pathname}`,
    g_gamedatas: cloneForTransport(
      pageWindow.g_gamedatas ?? pageWindow.gameui?.gamedatas,
    ),
  };
}

function mountCoachUi(): CoachElements {
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement("div");
  host.id = HOST_ID;
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>${coachStyles}</style>
    <button class="launcher" type="button" aria-label="Open BGA AI Coach" title="BGA AI Coach">?</button>
    <section class="panel" aria-label="BGA AI Coach" hidden>
      <header>
        <div><strong>BGA AI Coach</strong><span class="game">Waiting for game</span></div>
        <div class="header-actions">
          <button class="new-conversation icon" type="button" aria-label="New conversation" title="New conversation">+</button>
          <button class="close icon" type="button" aria-label="Close" title="Close">×</button>
        </div>
      </header>
      <div class="connection"><span class="dot"></span><span class="status">Local server offline</span></div>
      <div class="thread" role="log" aria-live="polite"></div>
      <div class="composer">
        <div class="modes" role="tablist" aria-label="Coach mode">
          <button type="button" data-mode="rules" aria-selected="true">Rules</button>
          <button type="button" data-mode="explain" aria-selected="false">Explain</button>
          <button type="button" data-mode="hint" aria-selected="false">Hint</button>
        </div>
        <div class="compose-row">
          <textarea id="coach-question" rows="2" placeholder="Message Coach" aria-label="Message Coach"></textarea>
          <button class="ask" type="button" aria-label="Send message" title="Send">↑</button>
        </div>
        <div class="error" role="alert" hidden></div>
      </div>
    </section>`;
  document.documentElement.append(host);

  const launcher = shadow.querySelector<HTMLButtonElement>(".launcher")!;
  const panel = shadow.querySelector<HTMLElement>(".panel")!;
  const close = shadow.querySelector<HTMLButtonElement>(".close")!;
  const newConversation =
    shadow.querySelector<HTMLButtonElement>(".new-conversation")!;
  const status = shadow.querySelector<HTMLElement>(".status")!;
  const game = shadow.querySelector<HTMLElement>(".game")!;
  const thread = shadow.querySelector<HTMLElement>(".thread")!;
  const error = shadow.querySelector<HTMLElement>(".error")!;
  const question = shadow.querySelector<HTMLTextAreaElement>("textarea")!;
  const ask = shadow.querySelector<HTMLButtonElement>(".ask")!;
  const modes = [...shadow.querySelectorAll<HTMLButtonElement>("[data-mode]")];

  launcher.addEventListener("click", () => {
    panel.hidden = false;
    launcher.hidden = true;
    question.focus();
  });
  close.addEventListener("click", () => {
    panel.hidden = true;
    launcher.hidden = false;
  });
  newConversation.addEventListener("click", () => startNewConversation());
  for (const mode of modes) {
    mode.addEventListener("click", () => {
      selectedMode = mode.dataset.mode as CoachMode;
      for (const candidate of modes) {
        candidate.setAttribute("aria-selected", String(candidate === mode));
      }
      question.placeholder =
        selectedMode === "rules"
          ? "Ask a rules question"
          : selectedMode === "explain"
            ? "Ask about the current state"
            : "Ask for a beginner reminder";
    });
  }
  ask.addEventListener("click", () => void askCoach());
  question.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void askCoach();
    }
  });

  const elements = {
    host,
    panel,
    status,
    game,
    thread,
    error,
    question,
    ask,
    newConversation,
    modes,
  };
  ui = elements;
  renderConversation();
  return elements;
}

async function askCoach(): Promise<void> {
  if (!ui || !identity) return;
  const question = ui.question.value.trim();
  if (!question) return;
  ui.ask.disabled = true;
  ui.question.disabled = true;
  ui.question.value = "";
  pendingQuestion = question;
  setCoachError();
  renderConversation();
  try {
    const response = await localJson<CoachAskResponse>("/api/coach/ask", {
      method: "POST",
      body: {
        mode: selectedMode,
        identity,
        question,
        ...(conversation ? { conversationId: conversation.id } : {}),
      },
    });
    conversation = response.conversation;
    writeConversationId(identity, conversation.id);
  } catch (error) {
    ui.question.value = question;
    setCoachError(
      error instanceof Error ? error.message : "Coach request failed.",
    );
  } finally {
    pendingQuestion = undefined;
    ui.ask.disabled = false;
    ui.question.disabled = false;
    renderConversation();
    ui.question.focus();
  }
}

function startNewConversation(): void {
  if (identity) clearConversationId(identity);
  conversation = undefined;
  pendingQuestion = undefined;
  setCoachError();
  renderConversation();
  ui?.question.focus();
}

async function restoreConversation(nextIdentity: GameIdentity): Promise<void> {
  const scope = identityScope(nextIdentity);
  conversation = undefined;
  pendingQuestion = undefined;
  setCoachError();
  renderConversation();
  const id = readConversationId(nextIdentity);
  if (!id) return;
  try {
    const restored = await localJson<CoachConversation>(
      `/api/coach/conversations/${encodeURIComponent(id)}`,
    );
    if (!identity || identityScope(identity) !== scope) return;
    conversation = restored;
    renderConversation();
  } catch (error) {
    if (error instanceof Error && error.message === "Conversation not found.")
      clearConversationId(nextIdentity);
  }
}

function renderConversation(): void {
  if (!ui) return;
  ui.thread.replaceChildren();
  for (const message of conversation?.messages ?? []) {
    ui.thread.append(createMessageElement(message));
  }
  if (pendingQuestion) {
    ui.thread.append(
      createMessageElement({
        id: "pending-user",
        role: "user",
        content: pendingQuestion,
        mode: selectedMode,
        createdAt: Date.now(),
      }),
      createPendingMessage(),
    );
  }
  if (!ui.thread.childElementCount) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const title = document.createElement("strong");
    title.textContent = "No conversation yet";
    const detail = document.createElement("span");
    detail.textContent = "Ask about a rule or the visible game state.";
    empty.append(title, detail);
    ui.thread.append(empty);
  }
  requestAnimationFrame(() => {
    if (ui) ui.thread.scrollTop = ui.thread.scrollHeight;
  });
}

function createMessageElement(message: CoachConversationMessage): HTMLElement {
  const article = document.createElement("article");
  article.className = `message ${message.role}`;
  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.textContent = message.role === "assistant" ? "Coach" : "You";
  if (message.mode) meta.textContent += ` · ${message.mode}`;
  const content = document.createElement("div");
  content.className = "message-content";
  content.textContent = message.content;
  article.append(meta, content);
  if (message.citations?.length) {
    const citations = document.createElement("div");
    citations.className = "citations";
    for (const citation of message.citations) {
      const item = citation.sourceUrl
        ? document.createElement("a")
        : document.createElement("span");
      item.textContent = citation.title;
      if (item instanceof HTMLAnchorElement && citation.sourceUrl) {
        item.href = citation.sourceUrl;
        item.target = "_blank";
        item.rel = "noreferrer";
      }
      citations.append(item);
    }
    article.append(citations);
  }
  return article;
}

function createPendingMessage(): HTMLElement {
  const article = document.createElement("article");
  article.className = "message assistant pending";
  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.textContent = "Coach";
  const dots = document.createElement("div");
  dots.className = "typing";
  dots.append(
    document.createElement("span"),
    document.createElement("span"),
    document.createElement("span"),
  );
  article.append(meta, dots);
  return article;
}

function setCoachError(message?: string): void {
  if (!ui) return;
  ui.error.hidden = !message;
  ui.error.textContent = message ?? "";
}

function setConnection(value: boolean): void {
  connected = value;
  if (!ui) return;
  ui.host.toggleAttribute("data-connected", connected);
  ui.status.textContent = connected
    ? captureActive
      ? "Connected · capture active"
      : "Connected locally"
    : "Local server offline";
}

async function localJson<T = unknown>(
  path: string,
  options: { method?: "GET" | "POST" | "PUT"; body?: unknown } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const data =
    options.body === undefined ? undefined : JSON.stringify(options.body);
  if (typeof GM !== "undefined" && GM?.xmlHttpRequest) {
    return await new Promise<T>((resolve, reject) => {
      GM.xmlHttpRequest({
        method,
        url: `${API_BASE}${path}`,
        headers: { "content-type": "application/json" },
        ...(data ? { data } : {}),
        timeout: 130_000,
        onload(response) {
          const body = parseJson(response.responseText);
          if (response.status >= 200 && response.status < 300)
            resolve(body as T);
          else reject(new Error(errorFromBody(body, response.status)));
        },
        onerror: () =>
          reject(new Error("Cannot reach the local Coach server.")),
        ontimeout: () => reject(new Error("Local Coach server timed out.")),
      });
    });
  }

  const response = await originalFetch(`${API_BASE}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(data ? { body: data } : {}),
  });
  const body = parseJson(await response.text());
  if (!response.ok) throw new Error(errorFromBody(body, response.status));
  return body as T;
}

async function readResponseClone(response: Response): Promise<unknown> {
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_TRANSPORT_TEXT)
    return { omitted: "response-too-large", bytes: length };
  const contentType = response.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("json")) return await response.json();
    return (await response.text()).slice(0, MAX_TRANSPORT_TEXT);
  } catch {
    return { omitted: "unreadable-response" };
  }
}

function readXhrResponse(xhr: XMLHttpRequest): unknown {
  try {
    if (xhr.responseType === "json") return cloneForTransport(xhr.response);
    if (xhr.responseType === "" || xhr.responseType === "text") {
      return xhr.responseText.slice(0, MAX_TRANSPORT_TEXT);
    }
    return { omitted: `unsupported-xhr-response-type:${xhr.responseType}` };
  } catch {
    return { omitted: "unreadable-xhr-response" };
  }
}

function cloneForTransport(value: unknown): unknown {
  if (value === undefined) return undefined;
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > MAX_TRANSPORT_TEXT)
      return {
        omitted: "value-too-large",
        characters: serialized.length,
      };
    return JSON.parse(serialized) as unknown;
  } catch {
    return { omitted: "non-serializable-value" };
  }
}

function requestEndpoint(input: RequestInfo | URL): string | undefined {
  if (typeof input === "string") return safeEndpoint(input);
  if (input instanceof URL) return safeEndpoint(input.toString());
  return safeEndpoint(input.url);
}

function safeEndpoint(value: string): string | undefined {
  try {
    const url = new URL(value, location.href);
    return `${url.origin}${url.pathname}`.slice(0, 2_000);
  } catch {
    return undefined;
  }
}

function cleanDocumentTitle(value: string): string | undefined {
  const title = value.replace(/\s*[|–-]\s*Board Game Arena.*$/i, "").trim();
  return title && !/^board game arena$/i.test(title)
    ? title.slice(0, 200)
    : undefined;
}

function firstString(
  records: Record<string, unknown>[],
  keys: string[],
): string | undefined {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" || typeof value === "number")
        return String(value);
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function shouldReadRaw(): boolean {
  return captureActive || isModRawActive();
}

function shouldReadTransportRaw(endpoint: string | undefined): boolean {
  if (captureActive) return true;
  return Boolean(
    isModRawActive() &&
    identity &&
    isGameObservationEndpoint(endpoint, identity.gameSlug),
  );
}

function isModRawActive(): boolean {
  return Boolean(identity && rawForGameSlugs.has(identity.gameSlug));
}

function isVisible(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true")
    return false;
  const style = getComputedStyle(element);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    element.getClientRects().length > 0
  );
}

function isVisuallyExposed(element: HTMLElement): boolean {
  if (!isVisible(element)) return false;
  const box = element.getBoundingClientRect();
  if (
    box.right <= 0 ||
    box.bottom <= 0 ||
    box.left >= window.innerWidth ||
    box.top >= window.innerHeight
  )
    return false;
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  const width = Math.min(window.innerWidth, box.right) - left;
  const height = Math.min(window.innerHeight, box.bottom) - top;
  const samplePoints = [
    [0.5, 0.5],
    [0.2, 0.2],
    [0.8, 0.2],
    [0.2, 0.8],
    [0.8, 0.8],
  ] as const;
  return samplePoints.some(([xRatio, yRatio]) => {
    const topElement = document.elementFromPoint(
      left + width * xRatio,
      top + height * yRatio,
    );
    return Boolean(
      topElement &&
      (topElement === element ||
        element.contains(topElement) ||
        topElement.contains(element)),
    );
  });
}

function semanticVisualOwner(
  element: HTMLElement,
  root: HTMLElement,
): HTMLElement | undefined {
  let current: HTMLElement | null = element;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const marker = `${current.id} ${current.className}`;
    if (/(?:card|tile|token|piece|quest)/i.test(marker)) return current;
    if (current === root) break;
    current = current.parentElement;
  }
  return undefined;
}

function visualContainerId(
  element: HTMLElement,
  owner: HTMLElement | undefined,
  root: HTMLElement,
): string | undefined {
  let current = (owner ?? element).parentElement;
  for (let depth = 0; current && depth < 10; depth += 1) {
    if (
      current.id &&
      !/(?:(?:yro)?card|tile|token|quest)[-_]?\d+(?:-|$)/i.test(current.id)
    )
      return current.id.slice(0, 200);
    if (current === root) break;
    current = current.parentElement;
  }
  return undefined;
}

function copyVisibleDataset(
  element: HTMLElement,
  root: HTMLElement,
): Record<string, string> {
  const data: Record<string, string> = {};
  let current: HTMLElement | null = element;
  for (let depth = 0; current && depth < 10; depth += 1) {
    for (const [key, value] of Object.entries(current.dataset).slice(0, 20)) {
      if (Object.keys(data).length >= 20) break;
      if (value === undefined || key in data) continue;
      data[key.slice(0, 120)] = value.slice(0, 500);
    }
    if (current === root || Object.keys(data).length >= 20) break;
    current = current.parentElement;
  }
  return data;
}

function cssImageUrl(value: string): string | undefined {
  const match = /url\(["']?([^"')]+)["']?\)/i.exec(value);
  return match?.[1];
}

function safeBgaAssetUrl(value: string): string | undefined {
  try {
    const url = new URL(value, location.href);
    const hostname = url.hostname.toLocaleLowerCase();
    if (
      url.protocol !== "https:" ||
      (hostname !== "boardgamearena.com" &&
        !hostname.endsWith(".boardgamearena.com") &&
        hostname !== "boardgamearena.net" &&
        !hostname.endsWith(".boardgamearena.net"))
    )
      return undefined;
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

function parseSpriteCrop(
  backgroundPosition: string,
  backgroundSize: string,
): VisibleVisualElement["asset"]["sprite"] | undefined {
  const size = /^([\d.]+)%\s+([\d.]+)%$/.exec(backgroundSize.trim());
  const position = /^(-?[\d.]+)%\s+(-?[\d.]+)%$/.exec(
    backgroundPosition.trim(),
  );
  if (!size || !position) return undefined;
  const columns = Math.round(Number(size[1]) / 100);
  const rows = Math.round(Number(size[2]) / 100);
  const column = Math.round(Math.abs(Number(position[1])) / 100);
  const row = Math.round(Math.abs(Number(position[2])) / 100);
  if (
    columns < 1 ||
    rows < 1 ||
    columns > 100 ||
    rows > 100 ||
    column >= columns ||
    row >= rows
  )
    return undefined;
  return { columns, rows, column, row };
}

function visibleLabel(element: HTMLElement, max = 300): string {
  return (
    element.getAttribute("aria-label") ??
    element.getAttribute("title") ??
    element.innerText ??
    element.textContent ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function identityKey(value: GameIdentity): string {
  return `${value.gameSlug}:${value.tableId ?? "-"}:${value.playerId ?? "-"}`;
}

function identityScope(value: GameIdentity): string {
  return `${value.gameSlug}:${value.tableId ?? "-"}`;
}

function conversationStorageKey(value: GameIdentity): string {
  return `bga-ai-coach:conversation:${identityScope(value)}`;
}

function readConversationId(value: GameIdentity): string | undefined {
  try {
    return localStorage.getItem(conversationStorageKey(value)) ?? undefined;
  } catch {
    return undefined;
  }
}

function writeConversationId(value: GameIdentity, id: string): void {
  try {
    localStorage.setItem(conversationStorageKey(value), id);
  } catch {
    // The mounted panel can continue even when browser storage is unavailable.
  }
}

function clearConversationId(value: GameIdentity): void {
  try {
    localStorage.removeItem(conversationStorageKey(value));
  } catch {
    // Ignore unavailable browser storage.
  }
}

function visibleSignature(value: VisiblePageSnapshot): string {
  return JSON.stringify({
    text: value.text,
    actions: value.actions,
    fields: value.fields,
    ruleLinks: value.ruleLinks,
    visuals: value.visuals?.map((visual) => ({
      key: visual.key,
      containerId: visual.containerId,
      data: visual.data,
      url: visual.asset.url,
      sprite: visual.asset.sprite,
    })),
  });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function errorFromBody(body: unknown, status: number): string {
  return isRecord(body) && typeof body.error === "string"
    ? body.error
    : `Local server returned HTTP ${status}.`;
}

function domReady(): Promise<void> {
  if (document.readyState !== "loading") return Promise.resolve();
  return new Promise((resolve) =>
    document.addEventListener("DOMContentLoaded", () => resolve(), {
      once: true,
    }),
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

const coachStyles = `
  :host { all: initial; color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; }
  *, *::before, *::after { box-sizing: border-box; letter-spacing: 0; }
  button, textarea { font: inherit; letter-spacing: 0; }
  .launcher { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; width: 44px; height: 44px; border: 1px solid #123e32; border-radius: 50%; background: #174f3f; color: white; font-size: 22px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 24px rgba(15, 32, 27, .2); transition: background-color .14s ease, transform .14s ease; }
  .launcher:hover { background: #0f3e31; transform: translateY(-1px); }
  .panel { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; display: grid; grid-template-rows: auto auto minmax(240px, 1fr) auto; width: min(390px, calc(100vw - 24px)); height: min(680px, calc(100vh - 32px)); overflow: hidden; border: 1px solid #c8d1cc; border-radius: 8px; background: #f8faf8; color: #17221e; box-shadow: 0 18px 50px rgba(15, 32, 27, .22); animation: coach-in .16s ease-out; }
  .panel[hidden], .launcher[hidden] { display: none; }
  header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-height: 62px; padding: 13px 14px 11px; border-bottom: 1px solid #dce2de; background: #fbfcfb; }
  header strong { display: block; font-size: 15px; line-height: 1.3; }
  .game { display: block; max-width: 260px; margin-top: 3px; color: #68736e; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .header-actions { display: flex; align-items: center; gap: 2px; }
  .icon { display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 5px; background: transparent; color: #4b5752; font-size: 21px; line-height: 1; cursor: pointer; }
  .icon:hover { background: #edf1ee; color: #183e33; }
  .connection { display: flex; align-items: center; gap: 7px; min-height: 33px; margin: 0; border-bottom: 1px solid #e2e6e3; padding: 0 14px; color: #8b4436; font-size: 10px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #b35645; }
  :host([data-connected]) .connection { color: #32644d; }
  :host([data-connected]) .dot { background: #3f8a64; }
  .thread { min-height: 0; overflow-y: auto; padding: 15px 12px 18px; scroll-behavior: smooth; }
  .empty { display: grid; place-content: center; min-height: 270px; color: #78837d; text-align: center; }
  .empty strong, .empty span { display: block; }
  .empty strong { color: #46534d; font-size: 12px; }
  .empty span { margin-top: 4px; font-size: 10px; }
  .message { width: 88%; margin: 0 0 17px; animation: message-in .14s ease-out both; }
  .message.user { width: 76%; margin-left: auto; border: 1px solid #cbded4; border-radius: 6px; background: #edf5f0; padding: 9px 11px; }
  .message.assistant { border-left: 2px solid #91b5a3; padding-left: 11px; }
  .message-meta { margin-bottom: 5px; color: #748079; font-size: 9px; font-weight: 700; text-transform: uppercase; }
  .message-content { color: #2f3d36; font-size: 12px; line-height: 1.58; white-space: pre-wrap; overflow-wrap: anywhere; }
  .citations { display: flex; flex-wrap: wrap; gap: 5px 10px; margin-top: 9px; border-top: 1px solid #dce2de; padding-top: 7px; font-size: 9px; }
  .citations a, .citations span { color: #28644e; }
  .composer { border-top: 1px solid #dce2de; background: #fbfcfb; padding: 10px 12px 12px; }
  .modes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); width: 220px; border: 1px solid #cbd4cf; border-radius: 6px; overflow: hidden; }
  .modes button { min-width: 0; height: 28px; border: 0; border-right: 1px solid #cbd4cf; background: #fff; color: #48534e; font-size: 10px; cursor: pointer; }
  .modes button:last-child { border-right: 0; }
  .modes button[aria-selected="true"] { background: #e2eee7; color: #123e32; font-weight: 650; }
  .compose-row { display: grid; grid-template-columns: minmax(0, 1fr) 40px; align-items: end; gap: 7px; margin-top: 8px; }
  textarea { width: 100%; min-height: 52px; max-height: 140px; resize: vertical; border: 1px solid #bfc9c3; border-radius: 6px; background: white; color: #17221e; padding: 9px 10px; outline: none; line-height: 1.4; }
  textarea:focus { border-color: #3f7f68; box-shadow: 0 0 0 2px rgba(63, 127, 104, .14); }
  .ask { display: grid; place-items: center; width: 40px; height: 40px; border: 1px solid #174f3f; border-radius: 6px; background: #174f3f; color: white; font-size: 19px; font-weight: 650; cursor: pointer; }
  .ask:hover { background: #0f3e31; }
  .ask:disabled { opacity: .55; cursor: wait; }
  .error { margin-top: 8px; border-left: 2px solid #a23e35; background: #f4dfdd; color: #76342e; padding: 7px 9px; font-size: 10px; line-height: 1.4; }
  .error[hidden] { display: none; }
  .typing { display: flex; align-items: center; gap: 4px; height: 18px; }
  .typing span { width: 5px; height: 5px; border-radius: 50%; background: #6f8f80; animation: typing 1s ease-in-out infinite; }
  .typing span:nth-child(2) { animation-delay: .12s; }
  .typing span:nth-child(3) { animation-delay: .24s; }
  @keyframes coach-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes message-in { from { opacity: 0; transform: translateY(3px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes typing { 0%, 100% { opacity: .35; transform: translateY(0); } 50% { opacity: 1; transform: translateY(-2px); } }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: .01ms !important; transition-duration: .01ms !important; } .launcher:hover { transform: none; } }
  @media (max-width: 480px) { .panel { right: 12px; bottom: 12px; width: calc(100vw - 24px); height: min(640px, calc(100vh - 24px)); } .launcher { right: 12px; bottom: 12px; } .message, .message.user { width: 92%; } }
`;
