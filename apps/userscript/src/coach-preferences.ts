export interface CoachPreferences {
  auto: boolean;
  detail: "brief" | "normal" | "detailed";
  interval: number;
  readAloud: boolean;
  voice: string;
  rate: number;
  volume: number;
  language: string;
  onlineRecognition: boolean;
}

export const PREFERENCES_KEY = "bga-ai-coach:preferences:v1";
export const DEFAULT_PREFERENCES: CoachPreferences = {
  auto: false,
  detail: "normal",
  interval: 8_000,
  readAloud: false,
  voice: "",
  rate: 1,
  volume: 1,
  language: "zh-CN",
  onlineRecognition: false,
};

export function loadPreferences(): CoachPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "{}");
    return {
      auto: value.auto === true,
      detail: ["brief", "normal", "detailed"].includes(value.detail)
        ? value.detail
        : "normal",
      interval: [4_000, 8_000, 20_000].includes(value.interval)
        ? value.interval
        : 8_000,
      readAloud: value.readAloud === true,
      voice: typeof value.voice === "string" ? value.voice.slice(0, 300) : "",
      rate:
        typeof value.rate === "number" && value.rate >= 0.6 && value.rate <= 2
          ? value.rate
          : 1,
      volume:
        typeof value.volume === "number" &&
        value.volume >= 0 &&
        value.volume <= 1
          ? value.volume
          : 1,
      language: ["zh-CN", "zh-TW", "en-US", "ja-JP"].includes(value.language)
        ? value.language
        : "zh-CN",
      onlineRecognition: value.onlineRecognition === true,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(preferences: CoachPreferences): void {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    /* Keep this tab usable with browser storage disabled. */
  }
}
