import type { CoachPreferences } from "./coach-preferences.js";

interface RecognitionResult {
  isFinal: boolean;
  [index: number]: { transcript: string };
}
interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  start(): void;
  abort(): void;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}
interface RecognitionConstructor {
  new (): Recognition;
  available?(options: {
    langs: string[];
    processLocally: boolean;
  }): Promise<string>;
  install?(options: { langs: string[] }): Promise<boolean>;
}

export function speechText(text: string): string {
  return text
    .replace(/\[R\d+\]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*#`>|]/g, "")
    .trim();
}

export function speechSegments(text: string): string[] {
  const result: string[] = [];
  for (const sentence of speechText(text).match(
    /[^。！？.!?\n]+[。！？.!?\n]*/g,
  ) ?? []) {
    for (let offset = 0; offset < sentence.length; offset += 180)
      result.push(sentence.slice(offset, offset + 180));
  }
  return result;
}

export class CoachVoice {
  #recognition?: Recognition;
  #generation = 0;
  #speechGeneration = 0;
  #utterance?: SpeechSynthesisUtterance;
  listening = false;
  speaking = false;

  constructor(
    private readonly preferences: () => CoachPreferences,
    private readonly callbacks: {
      status(message: string): void;
      changed(): void;
      transcript(text: string): void;
    },
  ) {}

  get synthesis(): SpeechSynthesis | undefined {
    return window.speechSynthesis;
  }
  get recognitionType(): RecognitionConstructor | undefined {
    const host = window as unknown as {
      SpeechRecognition?: RecognitionConstructor;
      webkitSpeechRecognition?: RecognitionConstructor;
    };
    return host.SpeechRecognition ?? host.webkitSpeechRecognition;
  }

  localVoices(): SpeechSynthesisVoice[] {
    return (
      this.synthesis?.getVoices().filter((voice) => voice.localService) ?? []
    );
  }

  stopSpeaking(): void {
    this.#speechGeneration += 1;
    this.synthesis?.cancel();
    this.#utterance = undefined;
    this.speaking = false;
    this.callbacks.changed();
  }

  speak(text: string): void {
    this.stopSpeaking();
    if (this.listening) return;
    const preferences = this.preferences();
    const voices = this.localVoices();
    const voice =
      voices.find((item) => item.voiceURI === preferences.voice) ??
      voices.find((item) =>
        item.lang
          .toLowerCase()
          .startsWith(preferences.language.split("-")[0]!.toLowerCase()),
      );
    if (!this.synthesis || !voice) {
      this.callbacks.status(
        "没有可用的本地声音，请在系统语音设置中安装对应语言。",
      );
      return;
    }
    const segments = speechSegments(text);
    const generation = this.#speechGeneration;
    const next = () => {
      if (generation !== this.#speechGeneration) return;
      const segment = segments.shift();
      if (!segment) {
        this.speaking = false;
        this.callbacks.changed();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(segment);
      this.#utterance = utterance;
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = preferences.rate;
      utterance.volume = preferences.volume;
      utterance.onend = next;
      utterance.onerror = (event) => {
        if (generation !== this.#speechGeneration) return;
        this.stopSpeaking();
        if (event.error !== "interrupted" && event.error !== "canceled")
          this.callbacks.status("朗读未能启动，请点回复旁的朗读按钮重试。");
      };
      this.speaking = true;
      this.callbacks.changed();
      this.synthesis!.speak(utterance);
    };
    next();
  }

  stopListening(): void {
    this.#generation += 1;
    this.#recognition?.abort();
    this.#recognition = undefined;
    this.listening = false;
    this.callbacks.changed();
  }

  async listen(): Promise<void> {
    this.stopSpeaking();
    this.stopListening();
    const Type = this.recognitionType;
    if (!Type) {
      this.callbacks.status("此浏览器不支持语音输入，可使用系统听写。");
      return;
    }
    const preferences = this.preferences();
    const recognition = new Type();
    if (!preferences.onlineRecognition && !("processLocally" in recognition)) {
      this.callbacks.status(
        "此浏览器不支持本地识别。可在设置中允许在线识别，或使用系统听写。",
      );
      return;
    }
    const generation = this.#generation;
    this.listening = true;
    this.callbacks.changed();
    let finalText = "";
    try {
      if (!preferences.onlineRecognition) {
        recognition.processLocally = true;
        if (
          Type.available &&
          (await Type.available({
            langs: [preferences.language],
            processLocally: true,
          })) !== "available"
        ) {
          if (generation !== this.#generation) return;
          this.stopListening();
          this.callbacks.status(
            "本地识别语言包尚未就绪，可在设置中下载语言包。",
          );
          return;
        }
      }
      if (generation !== this.#generation) return;
      recognition.lang = preferences.language;
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        if (generation !== this.#generation) return;
        const results = Array.from(event.results);
        finalText = results
          .filter((result) => result.isFinal)
          .map((result) => result[0]?.transcript ?? "")
          .join("");
        this.callbacks.transcript(
          results.map((result) => result[0]?.transcript ?? "").join(""),
        );
      };
      recognition.onerror = (event) => {
        if (generation !== this.#generation || event.error === "aborted")
          return;
        const errors: Record<string, string> = {
          "not-allowed": "麦克风权限未开启。",
          "audio-capture": "未找到可用的麦克风。",
          "no-speech": "未检测到语音。",
          network: "在线语音识别连接失败。",
          "language-not-supported": "当前语言的本地识别不可用。",
          "service-not-allowed": "浏览器禁止了语音识别服务。",
        };
        this.callbacks.status(
          errors[event.error] ?? `语音识别失败：${event.error}`,
        );
      };
      recognition.onend = () => {
        if (generation !== this.#generation) return;
        this.callbacks.transcript(finalText);
        this.#recognition = undefined;
        this.listening = false;
        this.callbacks.changed();
      };
      this.#recognition = recognition;
      recognition.start();
    } catch {
      if (generation !== this.#generation) return;
      this.stopListening();
      this.callbacks.status("语音识别未能启动，请检查浏览器权限和语言包。");
    }
  }

  async installLanguage(): Promise<void> {
    const Type = this.recognitionType;
    if (!Type?.install) {
      this.callbacks.status("此浏览器不支持下载本地识别语言包。");
      return;
    }
    this.callbacks.status("正在下载本地识别语言包…");
    try {
      const installed = await Type.install({
        langs: [this.preferences().language],
      });
      this.callbacks.status(
        installed ? "本地识别语言包已就绪。" : "当前语言包不可用。",
      );
    } catch {
      this.callbacks.status("语言包下载失败，请检查浏览器权限与网络。");
    }
  }
}
