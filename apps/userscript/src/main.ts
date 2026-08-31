import type {
  CoachAskResponse,
  CoachMode,
  GameIdentity,
  JsonScalar,
  ObservedEventEnvelope,
  VisibleAction,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

const API_BASE = "http://127.0.0.1:43127";
const HOST_ID = "bga-ai-coach-host";
const MAX_TRANSPORT_TEXT = 500_000;
const pageWindow = typeof unsafeWindow === "undefined" ? window : unsafeWindow;
const originalFetch = pageWindow.fetch.bind(pageWindow);

let identity: GameIdentity | undefined;
let captureActive = false;
let connected = false;
let lastVisible: VisiblePageSnapshot | undefined;
let mutationTimer: number | undefined;
let mutationCount = 0;

interface CoachElements {
  host: HTMLElement;
  panel: HTMLElement;
  status: HTMLElement;
  game: HTMLElement;
  output: HTMLElement;
  question: HTMLTextAreaElement;
  ask: HTMLButtonElement;
  modes: HTMLButtonElement[];
}

let ui: CoachElements | undefined;
let selectedMode: CoachMode = "rules";

void bootstrap();

async function bootstrap(): Promise<void> {
  installReadOnlyFetchObserver();
  installReadOnlyXhrObserver();
  await domReady();
  ui = mountCoachUi();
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
  if (changed && lastVisible) {
    void postObservation({
      timestamp: Date.now(),
      source: "initial",
      eventName: "identity-detected",
      visibleAfter: lastVisible,
      ...(captureActive ? { raw: captureInitialPageState() } : {}),
    });
  }
}

function detectIdentity(): GameIdentity | undefined {
  const globals = [pageWindow.g_gamedatas, pageWindow.gameui].filter(isRecord);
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
    fromGlobals ?? fromQuery ?? fromBody ?? slugFromPath(location.pathname);
  const gameSlug = normalizeGameSlug(rawSlug);
  if (!gameSlug) return undefined;

  const tableId =
    query.get("table") ??
    query.get("tableid") ??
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

function captureVisiblePage(): VisiblePageSnapshot {
  const root =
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

  const ruleLinks = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .filter((link) => {
      if (!isVisible(link)) return false;
      const haystack =
        `${link.textContent ?? ""} ${link.href}`.toLocaleLowerCase();
      return /(gamehelp|wiki|rules|help|规则|玩法)/u.test(haystack);
    })
    .slice(0, 20)
    .map((link) => ({
      title: visibleLabel(link, 300) || "Rules",
      url: link.href,
    }));

  return {
    title: document.title.slice(0, 500),
    text: (root.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 12_000),
    ...(actions.length ? { actions } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(ruleLinks.length ? { ruleLinks } : {}),
  };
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
  const raw = captureActive ? await readResponseClone(response) : undefined;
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
        void postObservation({
          timestamp: Date.now(),
          source: "xhr",
          ...(observed?.endpoint ? { endpoint: observed.endpoint } : {}),
          ...(captureActive ? { raw: readXhrResponse(this) } : {}),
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
  while (true) {
    try {
      const status = await localJson<{
        capture?: { active?: boolean };
        connection?: string;
      }>("/api/status");
      captureActive = Boolean(status.capture?.active);
      setConnection(true);
      if (captureActive && !previousCapture) {
        const visible = captureVisiblePage();
        await postObservation({
          timestamp: Date.now(),
          source: "initial",
          eventName: "developer-capture-started",
          raw: captureInitialPageState(),
          visibleBefore: lastVisible,
          visibleAfter: visible,
        });
        lastVisible = visible;
      }
      previousCapture = captureActive;
    } catch {
      setConnection(false);
    }
    await delay(2_500);
  }
}

function captureInitialPageState(): Record<string, unknown> {
  return {
    location: `${location.origin}${location.pathname}`,
    g_gamedatas: cloneForTransport(pageWindow.g_gamedatas),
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
        <button class="close icon" type="button" aria-label="Close" title="Close">×</button>
      </header>
      <div class="connection"><span class="dot"></span><span class="status">Local server offline</span></div>
      <div class="modes" role="tablist" aria-label="Coach mode">
        <button type="button" data-mode="rules" aria-selected="true">Rules</button>
        <button type="button" data-mode="explain" aria-selected="false">Explain</button>
        <button type="button" data-mode="hint" aria-selected="false">Hint</button>
      </div>
      <label for="coach-question">Question</label>
      <textarea id="coach-question" rows="3" placeholder="What does this action mean?"></textarea>
      <button class="ask" type="button">Ask <span aria-hidden="true">→</span></button>
      <div class="output" aria-live="polite">Connect the local server to begin.</div>
    </section>`;
  document.documentElement.append(host);

  const launcher = shadow.querySelector<HTMLButtonElement>(".launcher")!;
  const panel = shadow.querySelector<HTMLElement>(".panel")!;
  const close = shadow.querySelector<HTMLButtonElement>(".close")!;
  const status = shadow.querySelector<HTMLElement>(".status")!;
  const game = shadow.querySelector<HTMLElement>(".game")!;
  const output = shadow.querySelector<HTMLElement>(".output")!;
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
  for (const mode of modes) {
    mode.addEventListener("click", () => {
      selectedMode = mode.dataset.mode as CoachMode;
      for (const candidate of modes) {
        candidate.setAttribute("aria-selected", String(candidate === mode));
      }
      question.placeholder =
        selectedMode === "rules"
          ? "What does this action mean?"
          : selectedMode === "explain"
            ? "Optional focus for the state explanation"
            : "Optional area to keep in mind";
    });
  }
  ask.addEventListener("click", () => void askCoach());
  question.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter")
      void askCoach();
  });

  return { host, panel, status, game, output, question, ask, modes };
}

async function askCoach(): Promise<void> {
  if (!ui || !identity) return;
  const question = ui.question.value.trim();
  if (selectedMode === "rules" && !question) {
    ui.output.textContent = "Enter a rules question.";
    return;
  }
  ui.ask.disabled = true;
  ui.output.textContent = "Checking local rules and safe context…";
  try {
    const response = await localJson<CoachAskResponse>("/api/coach/ask", {
      method: "POST",
      body: {
        mode: selectedMode,
        identity,
        ...(question ? { question } : {}),
      },
    });
    ui.output.textContent = response.answer;
  } catch (error) {
    ui.output.textContent =
      error instanceof Error ? error.message : "Coach request failed.";
  } finally {
    ui.ask.disabled = false;
  }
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
        timeout: 10_000,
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
    return JSON.parse(JSON.stringify(value)) as unknown;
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

function slugFromPath(pathname: string): string | undefined {
  const ignored = new Set([
    "table",
    "gamepanel",
    "account",
    "lobby",
    "welcome",
    "premium",
    "replay",
  ]);
  const segments = pathname.split("/").filter(Boolean);
  return segments.find(
    (segment) =>
      /^[a-z][a-z0-9-]{1,79}$/i.test(segment) && !ignored.has(segment),
  );
}

function normalizeGameSlug(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const normalized = value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) return undefined;
  const aliases: Record<string, string> = {
    lostruinsofarnak: "arnak",
    "lost-ruins-of-arnak": "arnak",
  };
  return aliases[normalized] ?? normalized;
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

function visibleSignature(value: VisiblePageSnapshot): string {
  return JSON.stringify({
    text: value.text,
    actions: value.actions,
    fields: value.fields,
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
  button, textarea { font: inherit; letter-spacing: 0; }
  .launcher { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; width: 44px; height: 44px; border: 1px solid #123e32; border-radius: 50%; background: #174f3f; color: white; font-size: 22px; font-weight: 700; cursor: pointer; box-shadow: 0 8px 24px rgba(15, 32, 27, .2); }
  .launcher:hover { background: #0f3e31; transform: translateY(-1px); }
  .panel { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; width: min(360px, calc(100vw - 24px)); max-height: min(620px, calc(100vh - 32px)); overflow: auto; box-sizing: border-box; border: 1px solid #c8d1cc; border-radius: 8px; background: #f7f9f7; color: #17221e; box-shadow: 0 18px 50px rgba(15, 32, 27, .22); padding: 16px; animation: coach-in .16s ease-out; }
  .panel[hidden], .launcher[hidden] { display: none; }
  header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid #dce2de; }
  header strong { display: block; font-size: 15px; line-height: 1.3; }
  .game { display: block; max-width: 260px; margin-top: 3px; color: #68736e; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .icon { width: 30px; height: 30px; border: 0; background: transparent; color: #4b5752; font-size: 24px; cursor: pointer; }
  .connection { display: flex; align-items: center; gap: 7px; margin: 12px 0; color: #8b4436; font-size: 12px; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #b35645; }
  :host([data-connected]) .connection { color: #32644d; }
  :host([data-connected]) .dot { background: #3f8a64; }
  .modes { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #cbd4cf; border-radius: 6px; overflow: hidden; }
  .modes button { min-width: 0; height: 34px; border: 0; border-right: 1px solid #cbd4cf; background: #fff; color: #48534e; cursor: pointer; }
  .modes button:last-child { border-right: 0; }
  .modes button[aria-selected="true"] { background: #e2eee7; color: #123e32; font-weight: 650; }
  label { display: block; margin: 14px 0 6px; color: #4b5752; font-size: 12px; font-weight: 650; }
  textarea { width: 100%; min-height: 78px; resize: vertical; box-sizing: border-box; border: 1px solid #bfc9c3; border-radius: 6px; background: white; color: #17221e; padding: 10px; outline: none; }
  textarea:focus { border-color: #3f7f68; box-shadow: 0 0 0 2px rgba(63, 127, 104, .14); }
  .ask { display: flex; align-items: center; justify-content: center; gap: 8px; width: 100%; height: 38px; margin-top: 10px; border: 1px solid #174f3f; border-radius: 6px; background: #174f3f; color: white; font-weight: 650; cursor: pointer; }
  .ask:hover { background: #0f3e31; }
  .ask:disabled { opacity: .55; cursor: wait; }
  .output { margin-top: 14px; border-top: 1px solid #dce2de; padding-top: 14px; color: #34413b; font-size: 13px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }
  @keyframes coach-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  @media (prefers-reduced-motion: reduce) { .panel { animation: none; } .launcher:hover { transform: none; } }
  @media (max-width: 480px) { .panel { right: 12px; bottom: 12px; width: calc(100vw - 24px); } .launcher { right: 12px; bottom: 12px; } }
`;
