import type {
  CoachAskResponse,
  CoachConversation,
  CoachConversationMessage,
  CoachMode,
  CoachNarration,
  GameIdentity,
  GenericGameContext,
  JsonScalar,
  ObservedEventEnvelope,
  VisibleAction,
  VisiblePageSnapshot,
  VisibleVisualElement,
  RulesSource,
  RuleChunk,
} from "@bga-ai-coach/protocol";

import {
  gameSlugFromUrl,
  normalizeGameSlug,
  slugFromPath,
} from "./game-identity.js";
import { isGameObservationEndpoint } from "./observation-policy.js";
import { isLikelyRuleLink, normalizeVisibleRuleUrl } from "./rule-links.js";
import { shouldResyncServer } from "./server-sync.js";
import { AutoCoach, teachingSignature } from "./auto-coach.js";
import {
  coachStyles as panelStyles,
  panelMarkup,
  fillIcons,
  setIcon,
} from "./coach-panel.js";
import { loadPreferences, savePreferences } from "./coach-preferences.js";
import { CoachVoice } from "./coach-voice.js";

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
  shadow: ShadowRoot;
  launcher: HTMLButtonElement;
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
let conversationRevision = 0;
let restoring = false;
let restoreRetry: GameIdentity | undefined;
let pendingNarration: CoachNarration | undefined;
let activeRequest: AbortController | undefined;
let automaticContext: GenericGameContext | undefined;
let providerReady = false;
let currentView = "conversation";
let unreadCount = 0;
let inputHoldUntil = 0;
let voiceDraft = "";
let lastSpokenMessage: string | undefined;
const preferences = loadPreferences();
const autoCoach = new AutoCoach();
const voice = new CoachVoice(() => preferences, {
  status: (message) => {
    const status = ui?.shadow.querySelector<HTMLElement>(".voice-status");
    if (status) status.textContent = message;
    setCoachError(message);
  },
  changed: () => updateControls(),
  transcript: (text) => {
    if (ui)
      ui.question.value =
        `${voiceDraft}${voiceDraft && text ? " " : ""}${text}`.slice(0, 4_000);
  },
});
let rulesRevision = 0;
let rulesScope = "";
let ruleOffset = 0;
let focusedChunk: string | undefined;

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
  if (ui) {
    window.setInterval(() => void tickAutoCoach(), 750);
    document.addEventListener?.("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        if (pendingNarration) interruptCoach();
        else voice.stopSpeaking();
        voice.stopListening();
      }
    });
  }
}

function refreshIdentity(): void {
  const next = detectIdentity();
  if (!next) {
    if (identity) {
      identity = undefined;
      automaticContext = undefined;
      autoCoach.reset("");
      resetConversationView();
      rulesRevision += 1;
      rulesScope = "";
      focusedChunk = undefined;
      if (ui) {
        element(".rule-sources").replaceChildren();
        element(".rule-chunks").replaceChildren();
        element(".rules-status").textContent = "等待进入游戏";
      }
      if (ui) ui.game.textContent = "等待游戏";
    }
    return;
  }
  const changed = !identity || identityKey(identity) !== identityKey(next);
  const scopeChanged =
    !identity || identityScope(identity) !== identityScope(next);
  identity = next;
  if (scopeChanged) {
    automaticContext = undefined;
    autoCoach.reset(identityScope(next));
    lastVisible = undefined;
    rulesRevision += 1;
    rulesScope = "";
    focusedChunk = undefined;
    if (ui && currentView === "rules") void loadRules();
  }
  if (ui) ui.game.textContent = next.displayName ?? next.gameSlug;
  if (scopeChanged && ui) void restoreConversation(next);
  if (changed) {
    lastVisible = captureVisiblePage();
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
  const actionRoots = [
    root,
    ...document.querySelectorAll<HTMLElement>(
      "#generalactions, #gameaction_status_wrap",
    ),
  ];
  const actionElements = new Set(
    actionRoots.flatMap((actionRoot) => [
      ...actionRoot.querySelectorAll<HTMLElement>(
        'button,[role="button"],[role="menuitem"],a[href],.bgabutton',
      ),
    ]),
  );
  for (const element of actionElements) {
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
          : element instanceof HTMLAnchorElement &&
              !element.classList.contains("bgabutton")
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
  const fieldElements = new Set([
    ...root.querySelectorAll<HTMLElement>(fieldSelector),
    ...document.querySelectorAll<HTMLElement>(
      "#pagemaintitletext, #gameaction_status, #player_boards [id*='score'], #player_boards [id*='counter']",
    ),
  ]);
  for (const element of fieldElements) {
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
  const logs = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-coach-log], #logs .log, #gamelogs .log",
    ),
  ]
    .filter((element) => isVisible(element) && !element.closest(`#${HOST_ID}`))
    .slice(-40)
    .map((element) => ({
      id: (
        element.id ||
        element.dataset.coachLog ||
        visibleLabel(element, 200)
      ).slice(0, 200),
      text: visibleLabel(element, 1_000),
    }))
    .filter((log) => log.id && log.text);

  return {
    title: document.title.slice(0, 500),
    text: (root.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 12_000),
    ...(actions.length ? { actions } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(ruleLinks.length ? { ruleLinks } : {}),
    ...(visuals.length ? { visuals } : {}),
    ...(logs.length ? { logs } : {}),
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
  const requestIdentity = identity;
  try {
    const response = await localJson<{ context?: GenericGameContext }>(
      "/api/events",
      {
        method: "POST",
        body: { ...partial, identity: requestIdentity },
      },
    );
    setConnection(true);
    if (
      ui &&
      response.context &&
      identity &&
      identityScope(identity) === identityScope(requestIdentity)
    )
      observeForCoach(response.context);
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
        ai?: { baseUrl?: string; model?: string };
      }>("/api/status");
      captureActive = Boolean(status.capture?.active);
      providerReady = Boolean(status.ai?.baseUrl && status.ai?.model);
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
      if (
        restoreRetry &&
        identity &&
        identityScope(identity) === identityScope(restoreRetry)
      )
        await restoreConversation(restoreRetry);
      if (ui && preferences.auto && identity?.tableId) {
        const requestIdentity = identity;
        const params = new URLSearchParams({
          gameSlug: identity.gameSlug,
          tableId: identity.tableId,
        });
        if (identity.playerId) params.set("playerId", identity.playerId);
        const result = await localJson<{ context: GenericGameContext | null }>(
          `/api/context/table?${params}`,
        );
        if (
          result.context &&
          identity &&
          identityScope(identity) === identityScope(requestIdentity)
        )
          observeForCoach(result.context);
      }
      updateControls();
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
  shadow.innerHTML = `<style>${panelStyles}</style>${panelMarkup}`;
  fillIcons(shadow);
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
    unreadCount = 0;
    updateControls();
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
        candidate.setAttribute("aria-pressed", String(candidate === mode));
      }
      question.placeholder =
        selectedMode === "rules"
          ? "询问规则…"
          : selectedMode === "explain"
            ? "询问当前局面…"
            : "需要注意什么…";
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
    shadow,
    launcher,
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
  bindCompanionControls();
  renderConversation();
  return elements;
}

async function askCoach(): Promise<void> {
  if (!ui) return;
  refreshIdentity();
  if (!identity || restoring || (activeRequest && !pendingNarration)) return;
  const question = ui.question.value.trim();
  if (!question) return;
  interruptCoach();
  voice.stopListening();
  await requestCoach(question);
}

async function requestCoach(
  question: string,
  narration?: CoachNarration,
): Promise<void> {
  if (!ui || !identity) return;
  const requestIdentity = identity;
  const revision = conversationRevision;
  const controller = new AbortController();
  activeRequest = controller;
  pendingNarration = narration;
  if (narration?.kind === "introduction") {
    ui.panel.hidden = false;
    ui.launcher.hidden = true;
  }
  if (!narration) ui.question.value = "";
  pendingQuestion = question;
  updateControls();
  setCoachError();
  renderConversation();
  try {
    const response = await localJson<CoachAskResponse>("/api/coach/ask", {
      method: "POST",
      signal: controller.signal,
      body: {
        mode: narration ? "explain" : selectedMode,
        identity: { ...requestIdentity, locale: preferences.language },
        question,
        ...(narration ? { narration } : {}),
        ...(conversation &&
        identityScope(conversation.identity) === identityScope(requestIdentity)
          ? { conversationId: conversation.id }
          : {}),
      },
    });
    if (revision !== conversationRevision) return;
    conversation = response.conversation;
    writeConversationId(requestIdentity, conversation.id);
    if (narration) autoCoach.finish(narration, Date.now());
    if (
      ui.panel.hidden ||
      currentView !== "conversation" ||
      document.visibilityState === "hidden"
    )
      unreadCount += 1;
    const answer = conversation.messages
      .filter((message) => message.role === "assistant")
      .at(-1);
    if (
      answer &&
      preferences.readAloud &&
      !ui.question.value.trim() &&
      document.visibilityState !== "hidden" &&
      answer.id !== lastSpokenMessage
    ) {
      lastSpokenMessage = answer.id;
      voice.speak(answer.content);
    }
  } catch (error) {
    if (revision !== conversationRevision) return;
    if (narration) autoCoach.retry(narration, Date.now(), true);
    else if (!ui.question.value) ui.question.value = question;
    setCoachError(
      error instanceof Error ? error.message : "Coach request failed.",
    );
  } finally {
    if (revision === conversationRevision) {
      pendingQuestion = undefined;
      pendingNarration = undefined;
      activeRequest = undefined;
      if (!narration) inputHoldUntil = Date.now() + 8_000;
      updateControls();
      renderConversation();
      if (!narration) ui.question.focus();
    }
  }
}

function startNewConversation(): void {
  if (identity) clearConversationId(identity);
  resetConversationView();
  if (identity) {
    autoCoach.reset(identityScope(identity));
    if (automaticContext) autoCoach.observe(automaticContext, Date.now());
  }
  ui?.question.focus();
}

function resetConversationView(): void {
  // Invalidate pending restores and answers when the active conversation changes.
  conversationRevision += 1;
  activeRequest?.abort();
  activeRequest = undefined;
  pendingNarration = undefined;
  restoring = false;
  restoreRetry = undefined;
  voice.stopSpeaking();
  voice.stopListening();
  unreadCount = 0;
  conversation = undefined;
  pendingQuestion = undefined;
  if (ui) {
    ui.ask.disabled = false;
    ui.question.disabled = false;
  }
  setCoachError();
  renderConversation();
}

async function restoreConversation(nextIdentity: GameIdentity): Promise<void> {
  const scope = identityScope(nextIdentity);
  resetConversationView();
  const revision = conversationRevision;
  const id = readConversationId(nextIdentity);
  if (!id) return;
  restoring = true;
  updateControls();
  try {
    const restored = await localJson<CoachConversation>(
      `/api/coach/conversations/${encodeURIComponent(id)}`,
    );
    if (revision !== conversationRevision) return;
    if (identityScope(restored.identity) !== scope) {
      clearConversationId(nextIdentity);
      return;
    }
    conversation = restored;
    autoCoach.restoreIntroduction(
      restored.messages.some(
        (message) => message.narration?.kind === "introduction",
      ),
    );
    renderConversation();
  } catch (error) {
    if (revision !== conversationRevision) return;
    if (error instanceof Error && error.message === "Conversation not found.")
      clearConversationId(nextIdentity);
    else {
      restoreRetry = nextIdentity;
      setCoachError("本局对话暂时无法恢复，正在重试。也可以手动新建对话。");
    }
  } finally {
    if (revision === conversationRevision) {
      restoring = Boolean(restoreRetry);
      updateControls();
    }
  }
}

function renderConversation(): void {
  if (!ui) return;
  const nearBottom =
    ui.thread.scrollHeight - ui.thread.scrollTop - ui.thread.clientHeight < 80;
  const oldScroll = ui.thread.scrollTop;
  ui.thread.replaceChildren();
  for (const message of conversation?.messages ?? []) {
    if (message.narration && message.role === "user") continue;
    ui.thread.append(createMessageElement(message));
  }
  if (pendingQuestion) {
    if (!pendingNarration)
      ui.thread.append(
        createMessageElement({
          id: "pending-user",
          role: "user",
          content: pendingQuestion,
          mode: selectedMode,
          createdAt: Date.now(),
        }),
      );
    ui.thread.append(createPendingMessage());
  }
  if (!ui.thread.childElementCount) {
    const empty = document.createElement("div");
    empty.className = "empty";
    const title = document.createElement("strong");
    title.textContent = "本局还没有讲解";
    const detail = document.createElement("span");
    detail.textContent = "";
    empty.append(title, detail);
    ui.thread.append(empty);
  }
  requestAnimationFrame(() => {
    if (!ui) return;
    ui.thread.scrollTop = nearBottom ? ui.thread.scrollHeight : oldScroll;
    const more = ui.shadow.querySelector<HTMLButtonElement>(".new-messages");
    if (more) more.hidden = nearBottom || !conversation?.messages.length;
  });
}

function createMessageElement(message: CoachConversationMessage): HTMLElement {
  const article = document.createElement("article");
  article.className = `message ${message.role}${message.narration ? " narration" : ""}`;
  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.textContent =
    message.role === "assistant"
      ? message.narration?.kind === "introduction"
        ? "教练 · 开局介绍"
        : message.narration
          ? "教练 · 行动讲解"
          : "教练"
      : "你";
  if (message.role === "assistant") {
    const speak = document.createElement("button");
    speak.className = "icon";
    speak.type = "button";
    speak.title = "本地朗读这条回复";
    speak.setAttribute("aria-label", speak.title);
    setIcon(speak, "voice");
    speak.addEventListener("click", () => voice.speak(message.content));
    meta.append(speak);
  }
  const content = document.createElement("div");
  content.className = "message-content";
  content.textContent = message.content;
  article.append(meta, content);
  if (message.citations?.length) {
    const citations = document.createElement("div");
    citations.className = "citations";
    for (const citation of message.citations) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "citation";
      item.textContent = `${citation.label ? `[${citation.label}] ` : ""}${citation.title}`;
      item.title = "查看引用原文";
      item.addEventListener("click", () => {
        focusedChunk = citation.chunkId;
        showView("rules");
      });
      citations.append(item);
      if (citation.sourceUrl) {
        const link = sourceLink(citation.sourceUrl, "来源");
        if (link) citations.append(link);
      }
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
  meta.textContent = pendingNarration
    ? "教练 · 正在整理讲解"
    : "教练 · 正在回答";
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

function element<T extends HTMLElement>(selector: string): T {
  return ui!.shadow.querySelector<T>(selector)!;
}

function bindCompanionControls(): void {
  if (!ui) return;
  element<HTMLInputElement>(".auto-toggle").checked = preferences.auto;
  element<HTMLInputElement>(".auto-toggle").addEventListener(
    "change",
    (event) => {
      preferences.auto = (event.target as HTMLInputElement).checked;
      savePreferences(preferences);
      if (!preferences.auto) interruptCoach();
      updateControls();
    },
  );
  element(".stop").addEventListener("click", () => {
    preferences.auto = false;
    savePreferences(preferences);
    element<HTMLInputElement>(".auto-toggle").checked = false;
    interruptCoach();
    voice.stopListening();
  });
  ui.question.addEventListener("input", () => {
    if (pendingNarration || voice.speaking) interruptCoach();
    inputHoldUntil = Date.now() + 8_000;
    updateControls();
  });
  element(".microphone").addEventListener("click", () => {
    if (voice.listening) {
      voice.stopListening();
      return;
    }
    interruptCoach();
    voiceDraft = ui!.question.value;
    inputHoldUntil = Date.now() + 8_000;
    void voice.listen();
  });
  for (const tab of ui.shadow.querySelectorAll<HTMLButtonElement>(
    "[data-view]",
  ))
    tab.addEventListener("click", () => showView(tab.dataset.view!));
  for (const button of ui.shadow.querySelectorAll<HTMLButtonElement>(
    "[data-question]",
  ))
    button.addEventListener("click", () => {
      if (activeRequest && !pendingNarration) interruptCoach();
      ui!.question.value = button.dataset.question!;
      void askCoach();
    });
  element(".new-messages").addEventListener("click", () => {
    ui!.thread.scrollTop = ui!.thread.scrollHeight;
    element(".new-messages").hidden = true;
  });
  ui.thread.addEventListener("scroll", () => {
    if (
      ui!.thread.scrollHeight - ui!.thread.scrollTop - ui!.thread.clientHeight <
      80
    )
      element(".new-messages").hidden = true;
  });
  element(".export").addEventListener("click", exportConversation);
  element(".discover").addEventListener("click", () => void discoverRules());
  element(".rule-search").addEventListener("submit", (event) => {
    event.preventDefault();
    focusedChunk = undefined;
    void loadRuleChunks();
  });
  element(".rule-source-filter").addEventListener("change", () => {
    focusedChunk = undefined;
    void loadRuleChunks();
  });
  element(".more-rules").addEventListener(
    "click",
    () => void loadRuleChunks(true),
  );

  const preferenceControls = [
    [".detail", "detail"],
    [".interval", "interval"],
    [".language", "language"],
    [".voice-choice", "voice"],
    [".voice-rate", "rate"],
    [".voice-volume", "volume"],
  ] as const;
  for (const [selector, key] of preferenceControls) {
    const control = element<HTMLInputElement>(selector);
    control.value = String(preferences[key]);
    control.addEventListener("change", () => {
      Object.assign(preferences, {
        [key]:
          key === "interval" || key === "rate" || key === "volume"
            ? Number(control.value)
            : control.value,
      });
      savePreferences(preferences);
      voice.stopSpeaking();
      if (key === "language") {
        voice.stopListening();
        refreshVoices();
      }
      element(".rate-value").textContent = `${preferences.rate.toFixed(1)}×`;
      element(".volume-value").textContent =
        `${Math.round(preferences.volume * 100)}%`;
    });
  }
  element<HTMLInputElement>(".voice-rate").addEventListener(
    "input",
    (event) => {
      element(".rate-value").textContent =
        `${Number((event.currentTarget as HTMLInputElement).value).toFixed(1)}×`;
    },
  );
  element<HTMLInputElement>(".voice-volume").addEventListener(
    "input",
    (event) => {
      element(".volume-value").textContent =
        `${Math.round(Number((event.currentTarget as HTMLInputElement).value) * 100)}%`;
    },
  );
  for (const [selector, key] of [
    [".read-aloud", "readAloud"],
    [".online-recognition", "onlineRecognition"],
  ] as const) {
    const control = element<HTMLInputElement>(selector);
    control.checked = preferences[key];
    control.addEventListener("change", () => {
      preferences[key] = control.checked;
      savePreferences(preferences);
      if (key === "readAloud" && !control.checked) voice.stopSpeaking();
      if (key === "onlineRecognition") voice.stopListening();
    });
  }
  element(".rate-value").textContent = `${preferences.rate.toFixed(1)}×`;
  element(".volume-value").textContent =
    `${Math.round(preferences.volume * 100)}%`;
  element(".test-voice").addEventListener("click", () =>
    voice.speak(
      preferences.language.startsWith("zh")
        ? "你好，我们慢慢来。先看看这一回合可以做什么。"
        : preferences.language === "ja-JP"
          ? "こんにちは。今の手番を一緒に確認しましょう。"
          : "Hello. Let's look at what happens during this turn.",
    ),
  );
  element(".install-language").addEventListener("click", async () => {
    element<HTMLButtonElement>(".install-language").disabled = true;
    await voice.installLanguage();
    element<HTMLButtonElement>(".install-language").disabled =
      !voice.recognitionType?.install;
  });
  voice.synthesis?.addEventListener("voiceschanged", refreshVoices);
  refreshVoices();
  updateControls();
}

function refreshVoices(): void {
  if (!ui) return;
  const select = element<HTMLSelectElement>(".voice-choice");
  select.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "";
  automatic.textContent = "匹配教练语言";
  select.append(automatic);
  for (const voiceOption of voice.localVoices()) {
    const option = document.createElement("option");
    option.value = voiceOption.voiceURI;
    option.textContent = `${voiceOption.name} · ${voiceOption.lang}`;
    select.append(option);
  }
  select.value = preferences.voice;
  element<HTMLButtonElement>(".test-voice").disabled = !voice.synthesis;
  element<HTMLInputElement>(".read-aloud").disabled = !voice.synthesis;
  element<HTMLButtonElement>(".microphone").disabled = !voice.recognitionType;
  element<HTMLButtonElement>(".install-language").disabled =
    !voice.recognitionType?.install;
  element(".voice-capability").textContent = voice.recognitionType
    ? "语音识别结果待发送"
    : "此浏览器不支持语音识别";
}

function showView(view: string): void {
  if (!ui) return;
  currentView = view;
  for (const name of ["conversation", "rules", "settings"])
    element(`.${name}-view`).hidden = view !== name;
  for (const tab of ui.shadow.querySelectorAll<HTMLButtonElement>(
    "[data-view]",
  ))
    tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
  if (view === "rules") void loadRules();
  if (view === "conversation") unreadCount = 0;
  updateControls();
}

function interruptCoach(): void {
  if (activeRequest) {
    if (pendingNarration) autoCoach.retry(pendingNarration, Date.now());
    conversationRevision += 1;
    activeRequest.abort();
    activeRequest = undefined;
    pendingQuestion = undefined;
    pendingNarration = undefined;
    renderConversation();
  }
  inputHoldUntil = Date.now() + 8_000;
  voice.stopSpeaking();
  updateControls();
}

function observeForCoach(context: GenericGameContext): void {
  if (!identity || identityScope(identity) !== identityScope(context.identity))
    return;
  const previousTime = automaticContext?.recentEvents.at(-1)?.timestamp ?? 0;
  if ((context.recentEvents.at(-1)?.timestamp ?? 0) < previousTime) return;
  automaticContext = context;
  autoCoach.observe(context, Date.now());
}

let autoStarting = false;
async function tickAutoCoach(): Promise<void> {
  updateControls();
  if (
    !ui ||
    !identity?.tableId ||
    !preferences.auto ||
    !connected ||
    !providerReady ||
    restoring ||
    activeRequest ||
    autoStarting ||
    voice.listening ||
    voice.speaking ||
    ui.question.value.trim() ||
    document.visibilityState === "hidden" ||
    Date.now() < inputHoldUntil
  )
    return;
  const narration = autoCoach.take(
    Date.now(),
    preferences.interval,
    preferences.detail,
  );
  if (!narration) return;
  autoStarting = true;
  const scope = identityScope(identity);
  const revision = conversationRevision;
  const run = async () => {
    if (
      !identity ||
      identityScope(identity) !== scope ||
      revision !== conversationRevision ||
      !preferences.auto
    )
      return;
    if (
      activeRequest ||
      restoring ||
      voice.listening ||
      ui?.question.value.trim() ||
      document.visibilityState === "hidden"
    ) {
      autoCoach.retry(narration, Date.now());
      return;
    }
    const question =
      narration.kind === "introduction"
        ? "请为本局做开场介绍，并讲解当前可选操作。"
        : "请讲解刚才的行动和当前需要理解的规则。";
    await requestCoach(question, narration);
  };
  try {
    if (navigator.locks) {
      await navigator.locks.request(
        `bga-ai-coach:${scope}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            autoCoach.retry(narration, Date.now());
            return;
          }
          const snapshot = JSON.stringify([
            teachingSignature(automaticContext?.visiblePage ?? {}),
            automaticContext?.visiblePage.logs?.at(-1),
          ]);
          const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(snapshot),
          );
          const signature = Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
          const key = `bga-ai-coach:auto-cursor:${scope}`;
          try {
            if (localStorage.getItem(key) === signature) {
              autoCoach.finish(narration, Date.now());
              return;
            }
          } catch {
            /* Locks still serialize tabs if storage is unavailable. */
          }
          const previousConversation = conversation;
          await run();
          if (
            conversation !== previousConversation &&
            conversation?.messages.at(-1)?.narration &&
            revision === conversationRevision
          ) {
            try {
              localStorage.setItem(key, signature);
            } catch {
              /* Continue without cross-tab deduplication. */
            }
          }
        },
      );
    } else await run();
  } finally {
    autoStarting = false;
  }
}

function updateControls(): void {
  if (!ui) return;
  ui.ask.disabled = restoring || Boolean(activeRequest && !pendingNarration);
  ui.question.disabled = false;
  ui.question.readOnly = voice.listening;
  const status = ui.shadow.querySelector<HTMLElement>(".auto-status");
  if (status)
    status.textContent = !preferences.auto
      ? "已暂停"
      : !identity?.tableId
        ? "等待进入对局"
        : !connected
          ? "等待本地服务"
          : !providerReady
            ? "请先配置模型"
            : restoring
              ? "恢复本局对话"
              : voice.listening
                ? "正在聆听"
                : activeRequest
                  ? pendingNarration
                    ? "正在讲解"
                    : "优先回答你的问题"
                  : voice.speaking
                    ? "正在朗读"
                    : ui.question.value.trim()
                      ? "等待你的问题"
                      : document.visibilityState === "hidden"
                        ? "后台暂停"
                        : autoCoach.pendingCount
                          ? "正在汇总行动"
                          : "关注本局中";
  const stop = ui.shadow.querySelector<HTMLButtonElement>(".stop");
  if (stop)
    stop.disabled =
      !activeRequest &&
      !voice.speaking &&
      !voice.listening &&
      !preferences.auto;
  ui.shadow
    .querySelector(".microphone")
    ?.setAttribute("aria-pressed", String(voice.listening));
  const unread = ui.shadow.querySelector<HTMLElement>(".unread");
  if (unread) {
    unread.hidden = unreadCount === 0;
    unread.textContent = String(Math.min(99, unreadCount));
  }
}

function sourceLink(url: string, title: string): HTMLAnchorElement | undefined {
  try {
    const parsed = new URL(url);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    )
      return;
    const link = document.createElement("a");
    link.href = parsed.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = title;
    link.className = "source-link";
    return link;
  } catch {
    return;
  }
}

async function loadRules(): Promise<void> {
  if (!ui || !identity) return;
  const slug = identity.gameSlug;
  const revision = ++rulesRevision;
  if (rulesScope !== slug) {
    element(".rule-sources").replaceChildren();
    element(".rule-chunks").replaceChildren();
    element<HTMLInputElement>(".rule-query").value = "";
  }
  rulesScope = slug;
  element(".rules-status").textContent = "正在读取规则库…";
  try {
    const result = await localJson<{
      sources: RulesSource[];
      sourceCount: number;
      chunkCount: number;
    }>(`/api/games/${slug}/rules`);
    if (revision !== rulesRevision) return;
    element(".rules-status").textContent = result.chunkCount
      ? `${result.sourceCount} 个来源 · ${result.chunkCount} 个规则段落`
      : "暂无已索引规则";
    const sources = element(".rule-sources");
    sources.replaceChildren();
    const filter = element<HTMLSelectElement>(".rule-source-filter");
    const selection = filter.value;
    filter.replaceChildren();
    const all = document.createElement("option");
    all.value = "";
    all.textContent = "全部来源";
    filter.append(all);
    for (const source of result.sources) {
      const row = document.createElement("div");
      row.className = "rule-source";
      const title = document.createElement("strong");
      title.className = "source-title";
      title.textContent = source.title ?? source.id;
      const sourceTypes: Record<RulesSource["type"], string> = {
        manual: "手动导入",
        "official-pdf": "PDF 规则",
        "official-html": "网页规则",
        "bga-gamehelp": "BGA 帮助",
        "bga-wiki": "BGA 维基",
      };
      const meta = document.createElement("div");
      meta.className = "source-meta";
      meta.textContent = `${sourceTypes[source.type]} · ${source.language ?? "语言未标注"}`;
      row.append(title, meta);
      if (source.url) {
        const link = sourceLink(source.url, "打开来源原文 ↗");
        if (link) row.append(link);
      }
      sources.append(row);
      const option = document.createElement("option");
      option.value = source.id;
      option.textContent = source.title ?? source.id;
      filter.append(option);
    }
    filter.value = result.sources.some((source) => source.id === selection)
      ? selection
      : "";
    await loadRuleChunks();
  } catch (error) {
    if (revision === rulesRevision)
      element(".rules-status").textContent =
        error instanceof Error ? error.message : "规则读取失败";
  }
}

let chunkRevision = 0;
async function loadRuleChunks(append = false): Promise<void> {
  if (!identity || !ui) return;
  const slug = identity.gameSlug;
  const revision = ++chunkRevision;
  const libraryRevision = rulesRevision;
  if (!append) ruleOffset = 0;
  const query = new URLSearchParams({
    offset: String(ruleOffset),
    limit: "40",
  });
  const sourceId = element<HTMLSelectElement>(".rule-source-filter").value;
  const q = element<HTMLInputElement>(".rule-query").value.trim();
  if (focusedChunk) query.set("chunkId", focusedChunk);
  else {
    if (sourceId) query.set("sourceId", sourceId);
    if (q) query.set("q", q);
  }
  element<HTMLButtonElement>(".more-rules").disabled = true;
  try {
    const result = await localJson<{ chunks: RuleChunk[]; total: number }>(
      `/api/games/${slug}/rules/chunks?${query}`,
    );
    if (revision !== chunkRevision || libraryRevision !== rulesRevision) return;
    const container = element(".rule-chunks");
    if (!append) container.replaceChildren();
    if (!result.total)
      container.textContent = focusedChunk
        ? "该引用段落已更新，请搜索最新规则或打开来源原文。"
        : "没有匹配的规则段落";
    for (const chunk of result.chunks) {
      const details = document.createElement("details");
      details.className = "rule-chunk";
      details.open = Boolean(focusedChunk) || Boolean(q);
      const title = document.createElement("summary");
      title.textContent = [
        ...new Set([...chunk.headingPath, chunk.title]),
      ].join(" › ");
      const text = document.createElement("div");
      text.className = "rule-text";
      text.textContent = chunk.text;
      details.append(title, text);
      if (chunk.sourceUrl) {
        const link = sourceLink(chunk.sourceUrl, "打开来源原文 ↗");
        if (link) details.append(link);
      }
      container.append(details);
    }
    ruleOffset += result.chunks.length;
    element(".more-rules").hidden = ruleOffset >= result.total;
  } catch (error) {
    if (revision === chunkRevision && libraryRevision === rulesRevision)
      setCoachError(
        error instanceof Error ? error.message : "规则原文读取失败",
      );
  } finally {
    if (revision === chunkRevision)
      element<HTMLButtonElement>(".more-rules").disabled = false;
  }
}

async function discoverRules(): Promise<void> {
  if (!identity || !ui) return;
  const scope = identityScope(identity);
  element<HTMLButtonElement>(".discover").disabled = true;
  element(".rules-status").textContent = "正在查找规则来源…";
  try {
    await localJson("/api/rules/discover", {
      method: "POST",
      body: {
        identity,
        visiblePage: automaticContext?.visiblePage ?? lastVisible,
      },
    });
    if (identity && identityScope(identity) === scope) {
      focusedChunk = undefined;
      await loadRules();
    }
  } catch (error) {
    if (identity && identityScope(identity) === scope)
      element(".rules-status").textContent =
        error instanceof Error ? error.message : "规则发现失败";
  } finally {
    element<HTMLButtonElement>(".discover").disabled = false;
  }
}

function exportConversation(): void {
  if (!conversation) return;
  const text = [
    `# ${conversation.identity.displayName ?? conversation.identity.gameSlug}`,
    `Table: ${conversation.identity.tableId ?? "-"}`,
    "",
    ...conversation.messages
      .filter((message) => !(message.narration && message.role === "user"))
      .map(
        (message) =>
          `## ${message.role === "assistant" ? "Coach" : "You"}${message.narration ? ` (${message.narration.kind})` : ""}\n\n${message.content}\n\n${message.citations?.map((citation) => `${citation.label ?? "Rule"}: ${citation.title}${citation.sourceUrl ? ` (${citation.sourceUrl})` : ""}`).join("\n") ?? ""}`,
      ),
  ].join("\n\n");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/markdown;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `coach-${conversation.identity.gameSlug}-${conversation.identity.tableId ?? "notes"}.md`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function setConnection(value: boolean): void {
  connected = value;
  if (!ui) return;
  ui.host.toggleAttribute("data-connected", connected);
  ui.status.textContent = connected
    ? captureActive
      ? "本地已连接 · 采集中"
      : "本地已连接"
    : "本地服务离线";
}

async function localJson<T = unknown>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PUT";
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const data =
    options.body === undefined ? undefined : JSON.stringify(options.body);
  if (typeof GM !== "undefined" && GM?.xmlHttpRequest) {
    return await new Promise<T>((resolve, reject) => {
      options.signal?.throwIfAborted();
      const cleanup = () =>
        options.signal?.removeEventListener("abort", aborted);
      const aborted = () => {
        handle?.abort();
        cleanup();
        reject(new DOMException("Cancelled", "AbortError"));
      };
      const handle = GM.xmlHttpRequest({
        method,
        url: `${API_BASE}${path}`,
        headers: { "content-type": "application/json" },
        ...(data ? { data } : {}),
        timeout: 180_000,
        onload(response) {
          cleanup();
          const body = parseJson(response.responseText);
          if (response.status >= 200 && response.status < 300)
            resolve(body as T);
          else reject(new Error(errorFromBody(body, response.status)));
        },
        onerror: () => {
          cleanup();
          reject(new Error("Cannot reach the local Coach server."));
        },
        ontimeout: () => {
          cleanup();
          reject(new Error("Local Coach server timed out."));
        },
      });
      options.signal?.addEventListener("abort", aborted, { once: true });
    });
  }

  const response = await originalFetch(`${API_BASE}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(data ? { body: data } : {}),
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(180_000)])
      : AbortSignal.timeout(180_000),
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
    logs: value.logs,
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
