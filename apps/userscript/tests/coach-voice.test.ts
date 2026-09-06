import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachVoice, speechSegments, speechText } from "../src/coach-voice.js";
import { DEFAULT_PREFERENCES } from "../src/coach-preferences.js";

const callbacks = { status: vi.fn(), changed: vi.fn(), transcript: vi.fn() };
const localVoice = {
  voiceURI: "local-zh",
  name: "Local Chinese",
  lang: "zh-CN",
  localService: true,
};
let synthesis: {
  cancel: ReturnType<typeof vi.fn>;
  speak: ReturnType<typeof vi.fn>;
  getVoices: ReturnType<typeof vi.fn>;
};

class Utterance {
  voice?: unknown;
  text: string;
  onend?: () => void;
  constructor(text: string) {
    this.text = text;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  synthesis = {
    cancel: vi.fn(),
    speak: vi.fn(),
    getVoices: vi.fn(() => [localVoice]),
  };
  vi.stubGlobal("window", { speechSynthesis: synthesis });
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
});
afterEach(() => vi.unstubAllGlobals());

describe("local speech and explicit microphone input", () => {
  it("never falls back to a remote synthesis voice", () => {
    synthesis.getVoices.mockReturnValue([
      { ...localVoice, localService: false },
    ]);
    const voice = new CoachVoice(() => ({ ...DEFAULT_PREFERENCES }), callbacks);
    voice.speak("解释规则");
    expect(synthesis.speak).not.toHaveBeenCalled();
    expect(callbacks.status).toHaveBeenCalledWith(
      expect.stringContaining("本地声音"),
    );
  });

  it("removes spoken citations and invalidates the old utterance queue on interruption", () => {
    expect(speechText("**招募**。[R1] [规则](https://example.com)")).toBe(
      "招募。 规则",
    );
    expect(
      speechSegments("字".repeat(500)).every((part) => part.length <= 180),
    ).toBe(true);
    const voice = new CoachVoice(() => ({ ...DEFAULT_PREFERENCES }), callbacks);
    voice.speak("第一句。第二句。");
    const first = synthesis.speak.mock.calls[0]![0] as Utterance;
    expect(first.voice).toBe(localVoice);
    voice.stopSpeaking();
    first.onend?.();
    expect(synthesis.speak).toHaveBeenCalledTimes(1);
  });

  it("requires explicit online opt-in when local recognition is unsupported", async () => {
    const start = vi.fn();
    class Recognition {
      start = start;
    }
    vi.stubGlobal("window", {
      speechSynthesis: synthesis,
      webkitSpeechRecognition: Recognition,
    });
    const preferences = { ...DEFAULT_PREFERENCES };
    const voice = new CoachVoice(() => preferences, callbacks);
    await voice.listen();
    expect(start).not.toHaveBeenCalled();
    preferences.onlineRecognition = true;
    await voice.listen();
    expect(start).toHaveBeenCalledOnce();
  });

  it("sets device-only recognition and discards cancelled permission checks", async () => {
    let allow: (value: string) => void;
    const start = vi.fn();
    class Recognition {
      static available = vi.fn(
        () =>
          new Promise<string>((resolve) => {
            allow = resolve;
          }),
      );
      processLocally = false;
      start = start;
    }
    vi.stubGlobal("window", {
      speechSynthesis: synthesis,
      SpeechRecognition: Recognition,
    });
    const voice = new CoachVoice(() => ({ ...DEFAULT_PREFERENCES }), callbacks);
    const pending = voice.listen();
    expect(Recognition.available).toHaveBeenCalledWith({
      langs: ["zh-CN"],
      processLocally: true,
    });
    voice.stopListening();
    allow!("available");
    await pending;
    expect(start).not.toHaveBeenCalled();
    expect(voice.listening).toBe(false);
  });
});
