import {
  ArrowUp,
  BookOpen,
  Download,
  ExternalLink,
  MessageCircle,
  Mic,
  Plus,
  RefreshCw,
  Settings,
  Square,
  Volume2,
  X,
  createElement,
  type IconNode,
} from "lucide";

const icons: Record<string, IconNode> = {
  send: ArrowUp,
  book: BookOpen,
  download: Download,
  external: ExternalLink,
  chat: MessageCircle,
  mic: Mic,
  plus: Plus,
  refresh: RefreshCw,
  settings: Settings,
  stop: Square,
  voice: Volume2,
  close: X,
};
export function setIcon(element: Element, name: string): void {
  element.replaceChildren(
    createElement(icons[name]!, {
      width: 17,
      height: 17,
      "aria-hidden": "true",
      "stroke-width": 1.8,
    }),
  );
}
export function fillIcons(root: ShadowRoot): void {
  for (const element of root.querySelectorAll<HTMLElement>("[data-icon]"))
    setIcon(element, element.dataset.icon!);
}

export const panelMarkup = `
  <button class="launcher" type="button" aria-label="打开 BGA AI 教练" title="BGA AI Coach"><span data-icon="chat"></span><span class="unread" hidden></span></button>
  <section class="panel" aria-label="BGA AI Coach" hidden>
    <header><div class="identity"><strong>BGA AI Coach</strong><span class="game">等待游戏</span></div>
      <div class="header-actions">
        <button class="export icon" type="button" title="导出对话" aria-label="导出对话" data-icon="download"></button>
        <button class="new-conversation icon" type="button" title="新对话" aria-label="新对话" data-icon="plus"></button>
        <button class="close icon" type="button" title="收起" aria-label="收起" data-icon="close"></button>
      </div>
    </header>
    <div class="connection"><span class="dot"></span><span class="status">本地服务离线</span><a href="http://127.0.0.1:43128" target="_blank" rel="noopener noreferrer" title="本地控制台">控制台</a></div>
    <div class="auto-bar"><label class="toggle-label"><input class="auto-toggle" type="checkbox" role="switch">自动陪玩</label><span class="auto-status" role="status">已暂停</span><button class="stop icon" type="button" title="停止讲解与朗读" aria-label="停止讲解与朗读" data-icon="stop" disabled></button></div>
    <nav class="views" aria-label="教练视图">
      <button type="button" data-view="conversation" aria-pressed="true"><span data-icon="chat"></span>对话</button>
      <button type="button" data-view="rules" aria-pressed="false"><span data-icon="book"></span>规则</button>
      <button type="button" data-view="settings" aria-pressed="false"><span data-icon="settings"></span>设置</button>
    </nav>
    <div class="workspace">
      <section class="conversation-view view">
        <div class="thread" role="log" aria-live="polite" aria-relevant="additions"></div>
        <button class="new-messages" type="button" hidden>新消息 ↓</button>
        <div class="composer">
          <div class="quick-actions"><button type="button" data-question="请简要介绍这个游戏的背景、目标、回合流程，并讲解当前可选操作。">开局介绍</button><button type="button" data-question="刚才发生了什么？请解释相关规则。">刚才发生了什么</button><button type="button" data-question="请解释当前可选操作的条件、费用和效果。">当前选项</button></div>
          <div class="modes" role="group" aria-label="提问模式"><button type="button" data-mode="rules" aria-pressed="true">问规则</button><button type="button" data-mode="explain" aria-pressed="false">讲局面</button><button type="button" data-mode="hint" aria-pressed="false">新手提醒</button></div>
          <div class="compose-row"><textarea id="coach-question" rows="2" maxlength="4000" placeholder="向教练提问…" aria-label="向教练提问"></textarea><div class="compose-actions"><button class="microphone icon" type="button" title="语音输入" aria-label="语音输入" aria-pressed="false" data-icon="mic"></button><button class="ask" type="button" title="发送" aria-label="发送" data-icon="send"></button></div></div>
        </div>
      </section>
      <section class="rules-view view scroll-view" hidden>
        <div class="section-heading"><h2>本局规则库</h2><button class="discover icon" type="button" title="重新发现规则" aria-label="重新发现规则" data-icon="refresh"></button></div>
        <p class="rules-status" role="status">尚未加载</p>
        <div class="rule-sources"></div>
        <form class="rule-search"><input type="search" class="rule-query" maxlength="200" placeholder="搜索规则原文" aria-label="搜索规则原文"><button type="submit">搜索</button></form>
        <label class="field">来源<select class="rule-source-filter" aria-label="规则来源"><option value="">全部来源</option></select></label>
        <div class="rule-chunks"></div>
        <button class="more-rules" type="button" hidden>加载更多</button>
      </section>
      <section class="settings-view view scroll-view" hidden>
        <h2>陪玩偏好</h2>
        <label class="field">讲解详略<select class="detail"><option value="brief">简短</option><option value="normal">适中</option><option value="detailed">详细</option></select></label>
        <label class="field">讲解间隔<select class="interval"><option value="4000">紧凑 · 4 秒</option><option value="8000">适中 · 8 秒</option><option value="20000">从容 · 20 秒</option></select></label>
        <label class="field">教练与语音语言<select class="language"><option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option><option value="en-US">English</option><option value="ja-JP">日本語</option></select></label>
        <h2>本地朗读</h2>
        <label class="toggle-label setting-toggle"><input class="read-aloud" type="checkbox" role="switch">自动朗读回复</label>
        <label class="field">系统本地声音<select class="voice-choice"><option value="">匹配教练语言</option></select></label>
        <label class="field">语速 <output class="rate-value">1.0×</output><input class="voice-rate" type="range" min="0.6" max="2" step="0.1" value="1" aria-label="语速"></label>
        <label class="field">朗读音量 <output class="volume-value">100%</output><input class="voice-volume" type="range" min="0" max="1" step="0.05" value="1" aria-label="朗读音量"></label>
        <button class="test-voice" type="button"><span data-icon="voice"></span>试听</button>
        <h2>语音输入</h2>
        <p class="voice-capability"></p>
        <label class="toggle-label setting-toggle"><input class="online-recognition" type="checkbox">允许浏览器在线识别（音频可能上传）</label>
        <button class="install-language" type="button">下载本地识别语言包</button>
        <p class="voice-status" role="status"></p>
      </section>
    </div>
    <div class="error" role="alert" hidden></div>
  </section>`;

export const coachStyles = `
  :host { all: initial; color-scheme: light; font-family: Inter, "Segoe UI", "Microsoft YaHei", sans-serif; font-size: 13px; }
  *, *::before, *::after { box-sizing: border-box; letter-spacing: 0; }
  [hidden] { display: none !important; }
  button, textarea, input, select { font: inherit; letter-spacing: 0; }
  button { cursor: pointer; border: 1px solid #d2d6d4; border-radius: 5px; color: #37453e; background: #fff; min-height: 30px; }
  button:hover { background: #edf2ee; }
  button:disabled { opacity: .45; cursor: default; }
  button:focus-visible, a:focus-visible, summary:focus-visible { outline: 2px solid #28785a; outline-offset: 2px; }
  a { color: #236a54; overflow-wrap: anywhere; }
  svg { flex-shrink: 0; display: block; }
  h2 { font-size: 14px; margin: 0 0 12px; }
  .launcher { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; display: grid; place-items: center; width: 46px; height: 46px; border: 1px solid #174f3f; border-radius: 50%; background: #174f3f; color: white; box-shadow: 0 5px 20px #19362b30; transition: transform .15s; }
  .launcher:hover { background: #236a54; transform: translateY(-2px); }
  .unread { position: absolute; top: -4px; right: -4px; min-width: 19px; height: 19px; padding: 0 4px; border-radius: 10px; background: #ac423b; color: #fff; font-size: 10px; line-height: 19px; }
  .panel { position: fixed; z-index: 2147483645; right: 18px; bottom: 20px; display: grid; grid-template-rows: auto auto auto auto minmax(0,1fr) auto; width: min(430px, calc(100vw - 24px)); height: min(780px, calc(100dvh - 32px)); overflow: hidden; border: 1px solid #c6ceca; border-radius: 8px; background: #fff; color: #25352d; box-shadow: 0 12px 46px #1a302b30; animation: coach-in .16s ease-out; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 65px; padding: 12px 14px; border-bottom: 1px solid #e0e4e1; }
  .identity { min-width: 0; }
  header strong { display: block; font-size: 16px; line-height: 1.4; }
  .game { display: block; margin-top: 2px; color: #768179; font-size: 11px; overflow-wrap: anywhere; max-height: 32px; overflow: hidden; }
  .header-actions { display: flex; gap: 2px; flex-shrink: 0; }
  .icon { display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; background: transparent; color: #57675e; }
  .connection { display: flex; align-items: center; gap: 7px; min-height: 30px; padding: 5px 14px; border-bottom: 1px solid #e6e9e7; color: #915048; font-size: 10px; }
  .connection a { margin-left: auto; flex-shrink: 0; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: #a34a42; flex-shrink: 0; }
  :host([data-connected]) .connection { color: #50665b; }
  :host([data-connected]) .dot { background: #458a64; }
  .auto-bar { min-height: 45px; display: flex; align-items: center; gap: 10px; padding: 5px 12px 5px 14px; background: #f4f7f5; border-bottom: 1px solid #e0e5e1; }
  .toggle-label { display: flex; align-items: center; gap: 7px; font-size: 12px; line-height: 1.5; cursor: pointer; }
  input[type=checkbox] { width: 15px; height: 15px; flex-shrink: 0; accent-color: #216348; margin: 0; }
  .auto-status { flex: 1; min-width: 0; color: #728078; font-size: 10px; text-align: right; overflow-wrap: anywhere; }
  .views { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); border-bottom: 1px solid #dce3dd; }
  .views button { display: flex; align-items: center; justify-content: center; gap: 6px; height: 39px; border: 0; border-radius: 0; font-size: 12px; background: #fff; }
  .views button[aria-pressed=true] { color: #195d44; box-shadow: inset 0 -2px #287356; background: #f9fbfa; }
  .workspace, .view { min-height: 0; }
  .workspace { position: relative; overflow: hidden; }
  .view { height: 100%; }
  .conversation-view { display: flex; flex-direction: column; }
  .thread { min-height: 0; flex: 1; overflow: auto; padding: 18px 15px 8px; overscroll-behavior: contain; }
  .empty { display: grid; place-content: center; height: 100%; min-height: 80px; text-align: center; color: #7b867f; font-size: 12px; }
  .message { width: 100%; margin: 0 0 20px; }
  .message.user { width: fit-content; max-width: 88%; margin-left: auto; background: #f0f4f1; border-radius: 6px; padding: 9px 11px; }
  .message-meta { display: flex; align-items: center; gap: 5px; min-height: 22px; margin-bottom: 5px; color: #718076; font-size: 10px; }
  .message-meta .icon { width: 24px; height: 24px; min-height: 24px; margin-left: auto; }
  .message-content { color: #344239; font-size: 13px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
  .message.assistant .message-content { border-left: 2px solid #9ebba9; padding-left: 10px; }
  .message.narration .message-meta { color: #356c55; }
  .citations { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 9px; padding-left: 10px; font-size: 10px; }
  .citation { border: 0; padding: 0; min-height: 20px; font-size: 10px; text-align: left; color: #2b6f55; text-decoration: underline; overflow-wrap: anywhere; }
  .composer { border-top: 1px solid #dce3dd; padding: 9px 12px 12px; background: #fafbfa; }
  .quick-actions { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-bottom: 8px; }
  .quick-actions button { border: 0; padding: 0; min-height: 24px; background: transparent; font-size: 10px; color: #416450; }
  .modes { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); max-width: 248px; border: 1px solid #ced8d1; border-radius: 5px; overflow: hidden; }
  .modes button { min-width: 0; height: 28px; min-height: 28px; border: 0; border-radius: 0; font-size: 11px; }
  .modes button[aria-pressed=true] { background: #e4eee7; color: #195c43; }
  .compose-row { display: grid; grid-template-columns: minmax(0,1fr) 32px; gap: 7px; margin-top: 8px; align-items: end; }
  textarea, input[type=search], select { width: 100%; min-width: 0; border: 1px solid #c5cec8; border-radius: 5px; background: #fff; color: #253b2f; padding: 8px; }
  textarea { height: 72px; min-height: 52px; max-height: 150px; resize: vertical; line-height: 1.5; font-size: 13px; }
  textarea:focus, input:focus, select:focus { outline: 2px solid #b8d5c5; outline-offset: 0; border-color: #52836a; }
  .compose-actions { display: grid; gap: 4px; }
  .ask { display: grid; place-items: center; width: 32px; height: 34px; padding: 0; border: 0; background: #216348; color: #fff; }
  .ask:hover { background: #184e38; }
  .microphone[aria-pressed=true] { background: #f8e9e7; color: #aa3d37; }
  .scroll-view { overflow: auto; padding: 17px 15px; overscroll-behavior: contain; }
  .scroll-view h2:not(:first-child) { margin-top: 26px; padding-top: 16px; border-top: 1px solid #e2e7e3; }
  .section-heading { display: flex; justify-content: space-between; align-items: center; }
  .section-heading h2 { margin: 0; }
  .rules-status, .voice-status, .voice-capability { color: #718076; font-size: 11px; line-height: 1.6; margin: 8px 0 14px; overflow-wrap: anywhere; }
  .field { display: grid; gap: 7px; margin: 14px 0; font-size: 12px; color: #53675b; }
  .field select { height: 36px; }
  .setting-toggle { margin: 16px 0; }
  .voice-rate, .voice-volume { width: 100%; accent-color: #216348; }
  .rate-value, .volume-value { color: #344a3c; }
  .test-voice { display: flex; gap: 6px; align-items: center; padding: 6px 12px; }
  .install-language { padding: 5px 10px; font-size: 12px; }
  .rule-source { border-bottom: 1px solid #e1e7e2; padding: 11px 0; }
  .source-title { display: block; font-size: 12px; line-height: 1.5; }
  .source-meta { font-size: 10px; color: #7b827c; margin-top: 4px; }
  .source-link { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; margin-top: 7px; }
  .rule-search { display: flex; gap: 6px; margin: 18px 0 8px; }
  .rule-search button { width: 52px; flex-shrink: 0; font-size: 12px; }
  .rule-chunk { border-top: 1px solid #e0e5e1; padding: 11px 0; }
  .rule-chunk summary { cursor: pointer; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  .rule-text { margin: 10px 0; color: #53665a; font-size: 12px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
  .more-rules { display: block; margin: 15px auto 0; padding: 5px 14px; }
  .error { border-top: 1px solid #e8cbc7; background: #f9eeec; color: #9c443a; padding: 8px 13px; font-size: 11px; line-height: 1.45; max-height: 80px; overflow: auto; overflow-wrap: anywhere; }
  .new-messages { position: absolute; right: 15px; bottom: 177px; background: #e4eee7; color: #235b43; padding: 4px 10px; font-size: 11px; }
  .typing { display: flex; gap: 4px; height: 18px; align-items: center; }
  .typing span { width: 5px; height: 5px; border-radius: 50%; background: #8caa97; animation: typing 1s infinite; }
  .typing span:nth-child(2) { animation-delay: .14s; } .typing span:nth-child(3) { animation-delay: .28s; }
  @keyframes coach-in { from { opacity: 0; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes typing { 50% { opacity: .35; } }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  @media (max-width: 480px) { .panel { right: 8px; bottom: 8px; width: calc(100vw - 16px); height: min(760px,calc(100dvh - 16px)); } .launcher { right: 12px; bottom: 12px; } .thread { padding: 13px 12px 5px; } }
  @media (max-height: 560px) { .quick-actions { display: none; } header { min-height: 48px; padding-block: 7px; } textarea { height: 52px; } .panel { bottom: 8px; height: calc(100dvh - 16px); } }
`;
