import type { MicVAD } from "@ricky0123/vad-web";
import { loadUiLanguage, translateUi, UI_LANGUAGES, type UiLanguage } from "./i18n";
import {
  FormEvent,
  ReactNode,
  SVGProps,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type LanguageCode = "vi" | "en" | "ja" | "zh" | "id";
type SessionMode = "one-way" | "two-way";
type SessionStatus = "idle" | "running" | "paused";
type EntryStatus = "translating" | "done" | "error";
type TextSize = "normal" | "large" | "extra-large" | "presentation";
type RealtimePartial = { segmentId: string; text: string; language: LanguageCode };
type RealtimeCompleted = { transcript: string; languages: string[] };

type ConversationEntry = {
  id: string;
  source: LanguageCode;
  target: LanguageCode;
  sourceText: string;
  translation: string;
  status: EntryStatus;
  createdAt: number;
  sessionSecond: number;
};

type PlaybackOverlap = { entry: ConversationEntry; duringPlayback: boolean };

const LANGUAGES: Record<LanguageCode, { name: string; short: string; speechCode: string }> = {
  vi: { name: "Vietnamese", short: "VI", speechCode: "vi-VN" },
  en: { name: "English", short: "EN", speechCode: "en-US" },
  ja: { name: "Japanese", short: "JA", speechCode: "ja-JP" },
  zh: { name: "Chinese (Simplified)", short: "ZH", speechCode: "zh-CN" },
  id: { name: "Indonesian", short: "ID", speechCode: "id-ID" },
};

const STORAGE_KEY = "relay-translation-session-v2";
const TEXT_SIZE_STORAGE_KEY = "relay-transcript-text-size-v1";
const MOBILE_MERGED_VIEW_STORAGE_KEY = "relay-mobile-merged-view-v1";
const PLAYBACK_ECHO_TAIL_MS = 900;
const SILENCE_COMMIT_MS = 1_200;
const MIN_TRANSLATION_INTERVAL_MS = 700;
const PCM_SAMPLE_RATE = 24_000;
const PCM_PRE_ROLL_CHUNKS = 16; // About half a second of 32 ms audio frames.
const WEBM_MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "video/webm;codecs=opus",
  "video/webm",
] as const;
const TEXT_SIZES: TextSize[] = ["normal", "large", "extra-large", "presentation"];
const TEXT_SIZE_LABELS: Record<TextSize, string> = {
  normal: "100%",
  large: "125%",
  "extra-large": "160%",
  presentation: "200%",
};

const icons: Record<string, ReactNode> = {
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6" />
    </>
  ),
  pause: <><path d="M9 5v14M15 5v14" /></>,
  play: <path d="m8 5 11 7-11 7Z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  swap: <><path d="M7 7h11l-3-3M17 17H6l3 3" /><path d="m18 7-3 3M6 17l3-3" /></>,
  volume: <><path d="M11 5 6 9H3v6h3l5 4Z" /><path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" /></>,
  volumeOff: <><path d="M11 5 6 9H3v6h3l5 4Z" /><path d="m17 10 4 4m0-4-4 4" /></>,
  download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M5 19h14" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
  notes: <><path d="M6 3h12v18H6zM9 7h6M9 11h6M9 15h4" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" /></>,
  send: <><path d="m21 3-7 18-3-8-8-3Z" /><path d="m21 3-10 10" /></>,
  keyboard: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M10.5 10h.01M14 10h.01M17.5 10h.01M7 13h.01M10.5 13h.01M14 13h.01M17.5 13h.01M8 16h8" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  spark: <><path d="m12 3 1.2 3.8L17 8l-3.8 1.2L12 13l-1.2-3.8L7 8l3.8-1.2Z" /><path d="m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" /></>,
  chevron: <path d="m9 18 6-6-6-6" />,
};

function Icon({ name, ...props }: { name: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {icons[name]}
    </svg>
  );
}

function formatTime(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

function formatEntryTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeDetectedLanguage(value: string): LanguageCode | null {
  const normalized = value.trim().toLowerCase().replaceAll("_", "-");
  const base = normalized.split("-", 1)[0];
  if (["vi", "vie", "vietnamese"].includes(base)) return "vi";
  if (["en", "eng", "english"].includes(base)) return "en";
  if (["ja", "jp", "jpn", "japanese"].includes(base)) return "ja";
  if (["zh", "zho", "chi", "chinese", "cmn", "mandarin"].includes(base)) return "zh";
  if (["id", "ind", "indonesian"].includes(base)) return "id";
  return null;
}

function realtimeWebSocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/transcribe/realtime`;
}

function cleanRealtimeTranscript(value: string) {
  return value.replace(/<end>/gi, "").trim();
}

// Compare spoken text independently of punctuation, spacing and Japanese kana width/script.
function speechCharacters(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, (kana) =>
    String.fromCharCode(kana.charCodeAt(0) - 0x60)).replace(/[^\p{L}\p{N}]/gu, "");
}

function removePlaybackEcho(text: string, overlap?: PlaybackOverlap) {
  const clean = cleanRealtimeTranscript(text);
  if (!overlap || !clean) return clean;
  const spoken = speechCharacters(overlap.entry.translation);
  const heard = speechCharacters(clean);
  if (!heard || spoken.includes(heard)) return "";

  // The same recording can contain the tail of the speaker output followed by a real reply.
  let prefix = "";
  let end = 0;
  for (const character of clean) {
    const next = prefix + speechCharacters(character);
    if (!spoken.includes(next)) break;
    prefix = next;
    end += character.length;
  }
  if (prefix.length >= 3 && (prefix === spoken || spoken.endsWith(prefix))) {
    return clean.slice(end).trim();
  }
  // STT can spell a word differently. Check how much of the heard phrase occurs in the playback.
  if (heard.length >= 5) {
    let matches = 0;
    for (let i = 1; i < heard.length; i++) {
      if (spoken.includes(heard.slice(i - 1, i + 1))) matches++;
    }
    if (matches / (heard.length - 1) >= 0.85) return "";
  }
  return clean;
}

function supportedWebmMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return null;
  return WEBM_MIME_TYPES.find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) || null;
}

function encodePcm16Base64(samples: Float32Array, inputSampleRate: number) {
  const outputLength = Math.max(1, Math.round(samples.length * PCM_SAMPLE_RATE / inputSampleRate));
  const bytes = new Uint8Array(outputLength * 2);
  for (let index = 0; index < outputLength; index += 1) {
    const sourcePosition = index * inputSampleRate / PCM_SAMPLE_RATE;
    const leftIndex = Math.min(samples.length - 1, Math.floor(sourcePosition));
    const rightIndex = Math.min(samples.length - 1, leftIndex + 1);
    const fraction = sourcePosition - leftIndex;
    const sample = Math.max(-1, Math.min(1, samples[leftIndex] * (1 - fraction) + samples[rightIndex] * fraction));
    const pcm = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    bytes[index * 2] = pcm & 0xff;
    bytes[index * 2 + 1] = (pcm >> 8) & 0xff;
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function loadHistory(): ConversationEntry[] {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (!value) return [];
    const parsed = JSON.parse(value) as ConversationEntry[];
    return Array.isArray(parsed) ? parsed.slice(-100) : [];
  } catch {
    return [];
  }
}

function loadTextSize(): TextSize {
  const saved = localStorage.getItem(TEXT_SIZE_STORAGE_KEY);
  return TEXT_SIZES.includes(saved as TextSize) ? saved as TextSize : "normal";
}

function loadMobileMergedView() {
  return localStorage.getItem(MOBILE_MERGED_VIEW_STORAGE_KEY) !== "false";
}

export default function App() {
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>(loadUiLanguage);
  const t = (text: string) => translateUi(uiLanguage, text);
  useEffect(() => {
    document.documentElement.lang = uiLanguage;
    try { localStorage.setItem("relay-ui-language", uiLanguage); } catch { /* Storage may be unavailable. */ }
  }, [uiLanguage]);
  const [source, setSource] = useState<LanguageCode>("vi");
  const [target, setTarget] = useState<LanguageCode>("en");
  const [activeLanguage, setActiveLanguage] = useState<LanguageCode>("vi");
  const [mode, setMode] = useState<SessionMode>("two-way");
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [entries, setEntries] = useState<ConversationEntry[]>(loadHistory);
  const [manualText, setManualText] = useState<Record<LanguageCode, string>>({ vi: "", en: "", ja: "", zh: "", id: "" });
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [transcriptionCount, setTranscriptionCount] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [textSize, setTextSize] = useState<TextSize>(loadTextSize);
  const [mobileHeaderCollapsed, setMobileHeaderCollapsed] = useState(false);
  const [mobileMergedView, setMobileMergedView] = useState(loadMobileMergedView);
  const [mobileTextInputVisible, setMobileTextInputVisible] = useState(false);
  const [context, setContext] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [summary, setSummary] = useState("");
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [apiConfigured, setApiConfigured] = useState<boolean | null>(null);
  const [transcriptionModel, setTranscriptionModel] = useState("whisper-1");
  const [realtimePartial, setRealtimePartial] = useState<RealtimePartial | null>(null);

  const voiceEnabledRef = useRef(voiceEnabled);
  const playbackQueueRef = useRef<ConversationEntry[]>([]);
  const playingRef = useRef<ConversationEntry | null>(null);
  const recentPlaybackRef = useRef<{ entry: ConversationEntry; until: number } | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const pcmPreRollRef = useRef<string[]>([]);
  const pcmSegmentSenderRef = useRef<((audio: string) => void) | null>(null);
  const finishPcmSegmentRef = useRef<(transcribe: boolean) => void>(() => undefined);
  const vadRef = useRef<MicVAD | null>(null);
  const captureActiveRef = useRef(false);
  const chunksRef = useRef<Blob[]>([]);
  const segmentStartedAtRef = useRef(0);
  const segmentSecondRef = useRef(0);
  const segmentLanguageRef = useRef<LanguageCode>("vi");
  const speechDetectedRef = useRef(false);
  const speechStartedAtRef = useRef(0);
  const lastVoiceAtRef = useRef(0);
  const shouldTranscribeRef = useRef(false);
  const activeLanguageRef = useRef<LanguageCode>("vi");
  const elapsedRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const elapsedBeforePauseRef = useRef(0);
  const controllersRef = useRef(new Map<string, AbortController>());
  const conversationEpochRef = useRef(0);
  const translationQueueRef = useRef(Promise.resolve());
  const lastTranslationStartedAtRef = useRef(0);
  const realtimeSocketsRef = useRef(new Set<WebSocket>());
  const activeRealtimeSegmentRef = useRef("");
  const beginRealtimeRef = useRef<(overlap?: PlaybackOverlap) => void>(() => undefined);
  const transcribeAudioRef = useRef<(audio: Blob, durationMs: number, language: LanguageCode, sessionSecond: number, overlap?: PlaybackOverlap) => void>(() => undefined);
  const startSegmentRef = useRef<() => void>(() => undefined);
  const panelScrollsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const mergedInputRef = useRef<HTMLInputElement | null>(null);

  const recordingSupported = Boolean(
    typeof navigator.mediaDevices !== "undefined"
    && (supportedWebmMimeType() || typeof AudioContext !== "undefined"),
  );
  const forwardEntries = useMemo(() => entries.filter((entry) => entry.source === source), [entries, source]);
  const reverseEntries = useMemo(() => entries.filter((entry) => entry.source === target), [entries, target]);
  const textSizeIndex = TEXT_SIZES.indexOf(textSize);
  const transcriptionProvider = "STT";

  useEffect(() => {
    const viewport = window.visualViewport;
    let animationFrame = 0;

    const syncViewportHeight = () => {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(() => {
        const visibleHeight = viewport?.height || window.innerHeight;
        const visibleOffsetTop = viewport?.offsetTop || 0;
        document.documentElement.style.setProperty(
          "--app-viewport-height",
          `${Math.round(visibleHeight)}px`,
        );
        document.documentElement.style.setProperty(
          "--app-viewport-offset-top",
          `${Math.round(visibleOffsetTop)}px`,
        );
      });
    };

    syncViewportHeight();
    viewport?.addEventListener("resize", syncViewportHeight);
    viewport?.addEventListener("scroll", syncViewportHeight);
    window.addEventListener("resize", syncViewportHeight);
    window.addEventListener("orientationchange", syncViewportHeight);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      viewport?.removeEventListener("resize", syncViewportHeight);
      viewport?.removeEventListener("scroll", syncViewportHeight);
      window.removeEventListener("resize", syncViewportHeight);
      window.removeEventListener("orientationchange", syncViewportHeight);
      document.documentElement.style.removeProperty("--app-viewport-height");
      document.documentElement.style.removeProperty("--app-viewport-offset-top");
    };
  }, []);

  useEffect(() => {
    fetch("/api/health")
      .then((response) => response.json())
      .then((data: { configured?: boolean; transcriptionModel?: string }) => {
        setApiConfigured(Boolean(data.configured));
        if (data.transcriptionModel) setTranscriptionModel(data.transcriptionModel);
      })
      .catch(() => setApiConfigured(false));
  }, []);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-100)));
    Object.values(panelScrollsRef.current).forEach((panel) => {
      panel?.scrollTo({ top: panel.scrollHeight, behavior: "smooth" });
    });
  }, [entries]);

  useEffect(() => {
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, textSize);
  }, [textSize]);

  useEffect(() => {
    localStorage.setItem(MOBILE_MERGED_VIEW_STORAGE_KEY, String(mobileMergedView));
  }, [mobileMergedView]);

  useEffect(() => {
    if (!mobileTextInputVisible) return;
    const animationFrame = window.requestAnimationFrame(() => mergedInputRef.current?.focus());
    return () => window.cancelAnimationFrame(animationFrame);
  }, [mobileTextInputVisible]);

  const adjustTextSize = (direction: -1 | 1) => {
    const nextIndex = Math.min(TEXT_SIZES.length - 1, Math.max(0, textSizeIndex + direction));
    setTextSize(TEXT_SIZES[nextIndex]);
  };

  useEffect(() => {
    if (sessionStatus !== "running") return;
    const timer = window.setInterval(() => {
      const startedAt = startedAtRef.current;
      if (!startedAt) return;
      const nextElapsed = elapsedBeforePauseRef.current + Math.floor((Date.now() - startedAt) / 1000);
      elapsedRef.current = nextElapsed;
      setElapsed(nextElapsed);
    }, 250);
    return () => window.clearInterval(timer);
  }, [sessionStatus]);

  const updateEntry = useCallback((id: string, update: Partial<ConversationEntry>) => {
    setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, ...update } : entry)));
  }, []);

  const playNext = useCallback(function playNext() {
    if (!voiceEnabledRef.current || playingRef.current || speechDetectedRef.current || !window.speechSynthesis) return;
    const entry = playbackQueueRef.current.shift();
    if (!entry) return;
    playingRef.current = entry;
    const utterance = new SpeechSynthesisUtterance(entry.translation);
    utterance.lang = LANGUAGES[entry.target].speechCode;
    utterance.rate = entry.target === "ja" ? 0.95 : 1;
    const voice = window.speechSynthesis.getVoices().find((item) => item.lang.startsWith(entry.target));
    if (voice) utterance.voice = voice;
    utterance.onend = utterance.onerror = () => {
      if (playingRef.current !== entry) return;
      recentPlaybackRef.current = { entry, until: performance.now() + PLAYBACK_ECHO_TAIL_MS };
      playingRef.current = null;
      playNext();
    };
    window.speechSynthesis.speak(utterance);
  }, []);

  const clearPlayback = useCallback(() => {
    playbackQueueRef.current = [];
    if (playingRef.current) recentPlaybackRef.current = { entry: playingRef.current, until: performance.now() + PLAYBACK_ECHO_TAIL_MS };
    playingRef.current = null;
    window.speechSynthesis?.cancel();
  }, []);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    if (!voiceEnabled) clearPlayback();
    else if (!isSpeaking) playNext();
  }, [voiceEnabled, isSpeaking, clearPlayback, playNext]);

  const translateEntry = useCallback(async (entry: ConversationEntry) => {
    const controller = new AbortController();
    controllersRef.current.set(entry.id, controller);

    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: entry.sourceText,
          source: entry.source,
          target: entry.target,
          context,
        }),
        signal: controller.signal,
      });

      const body = (await response.json().catch(() => null)) as {
        translation?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(body?.error || `Không thể dịch (HTTP ${response.status}).`);
      const finalText = body?.translation?.trim() || "";
      if (!finalText) throw new Error("Mô hình không trả về bản dịch.");
      updateEntry(entry.id, { translation: finalText, status: "done" });
      if (voiceEnabledRef.current && !controller.signal.aborted && window.speechSynthesis) {
        playbackQueueRef.current.push({ ...entry, translation: finalText });
        playNext();
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Đã xảy ra lỗi khi dịch.";
      updateEntry(entry.id, { translation: message, status: "error" });
      setNotice(message);
    } finally {
      controllersRef.current.delete(entry.id);
    }
  }, [context, playNext, updateEntry]);

  const enqueueTranslation = useCallback((entry: ConversationEntry) => {
    const conversationEpoch = conversationEpochRef.current;
    translationQueueRef.current = translationQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (conversationEpoch !== conversationEpochRef.current) return;
        const waitMs = Math.max(
          0,
          MIN_TRANSLATION_INTERVAL_MS - (Date.now() - lastTranslationStartedAtRef.current),
        );
        if (waitMs) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
        if (conversationEpoch !== conversationEpochRef.current) return;
        lastTranslationStartedAtRef.current = Date.now();
        await translateEntry(entry);
      });
  }, [translateEntry]);

  const submitText = useCallback((rawText: string, fromLanguage = activeLanguage, atSecond = elapsedRef.current, interrupted?: ConversationEntry) => {
    const text = cleanRealtimeTranscript(rawText);
    if (!text) return;
    const toLanguage = fromLanguage === source ? target : source;
    const previous = interrupted?.source === fromLanguage && interrupted.target === toLanguage ? interrupted : undefined;
    const entry: ConversationEntry = {
      id: previous?.id ?? makeId(),
      source: fromLanguage,
      target: toLanguage,
      sourceText: previous ? `${previous.sourceText} ${text}` : text,
      translation: "",
      status: "translating",
      createdAt: previous?.createdAt ?? Date.now(),
      sessionSecond: previous?.sessionSecond ?? atSecond,
    };
    setEntries((current) => previous ? current.map((item) => item.id === previous.id ? entry : item) : [...current, entry]);
    setManualText((current) => ({ ...current, [fromLanguage]: "" }));
    setNotice(null);
    enqueueTranslation(entry);
  }, [activeLanguage, enqueueTranslation, source, target]);

  useEffect(() => {
    activeLanguageRef.current = activeLanguage;
  }, [activeLanguage]);

  const confirmSpeaker = useCallback((overlap?: PlaybackOverlap) => {
    if (!overlap?.duringPlayback || playingRef.current !== overlap.entry) return;
    recentPlaybackRef.current = { entry: overlap.entry, until: performance.now() + PLAYBACK_ECHO_TAIL_MS };
    playingRef.current = null;
    window.speechSynthesis.cancel();
  }, []);

  const routeTranscription = useCallback((
    rawText: string,
    detectedLanguages: string[],
    fallbackLanguage: LanguageCode,
    sessionSecond: number,
    overlap?: PlaybackOverlap,
  ) => {
    const text = removePlaybackEcho(rawText, overlap);
    if (!text) return;
    const rawLanguageCode = detectedLanguages.find((value) => value.trim())?.trim() || "";
    const detectedLanguage = normalizeDetectedLanguage(rawLanguageCode);
    if (rawLanguageCode && !detectedLanguage) {
      const detail = rawLanguageCode.toLowerCase() === "noise"
        ? `${transcriptionProvider} chỉ phát hiện tiếng ồn.`
        : `${transcriptionProvider} phát hiện ngôn ngữ “${rawLanguageCode}”, không thuộc cặp ${LANGUAGES[source].name} ↔ ${LANGUAGES[target].name}.`;
      setNotice(`${detail} Đoạn ghi âm đã được bỏ qua.`);
      return;
    }

    const routedLanguage = detectedLanguage || fallbackLanguage;
    if (routedLanguage !== source && routedLanguage !== target) {
      setNotice(`Đoạn ghi âm không thuộc cặp ${LANGUAGES[source].name} ↔ ${LANGUAGES[target].name} và đã được bỏ qua.`);
      return;
    }
    if (mode === "one-way" && routedLanguage !== source) {
      setNotice(`${transcriptionProvider} phát hiện ${LANGUAGES[routedLanguage].name}. Chế độ một chiều chỉ nhận ${LANGUAGES[source].name}.`);
      return;
    }
    if (detectedLanguage && mode === "two-way" && detectedLanguage !== activeLanguageRef.current) {
      activeLanguageRef.current = detectedLanguage;
      setActiveLanguage(detectedLanguage);
    }
    confirmSpeaker(overlap);
    submitText(text, routedLanguage, sessionSecond, overlap?.duringPlayback ? overlap.entry : undefined);
  }, [confirmSpeaker, mode, source, submitText, target, transcriptionProvider]);

  const transcribeAudio = useCallback(async (
    audio: Blob,
    durationMs: number,
    language: LanguageCode,
    sessionSecond: number,
    overlap?: PlaybackOverlap,
  ) => {
    if (audio.size < 500) return;
    const conversationEpoch = conversationEpochRef.current;
    setTranscriptionCount((count) => count + 1);
    try {
      const form = new FormData();
      form.append("file", audio, "audio.webm");
      form.append("duration_ms", String(Math.round(durationMs)));
      form.append("language", language);
      if (context.trim()) form.append("prompt", context.trim());

      const response = await fetch("/api/transcribe", { method: "POST", body: form });
      const body = (await response.json().catch(() => null)) as {
        text?: string;
        languageCode?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(body?.error || `Không thể nhận giọng nói (HTTP ${response.status}).`);
      if (conversationEpoch !== conversationEpochRef.current) return;
      const text = body?.text?.trim();
      if (!text) return;
      routeTranscription(text, [body?.languageCode || ""], language, sessionSecond, overlap);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Không thể nhận dạng đoạn ghi âm.");
    } finally {
      setTranscriptionCount((count) => Math.max(0, count - 1));
    }
  }, [context, routeTranscription]);

  useEffect(() => {
    transcribeAudioRef.current = (audio, durationMs, language, sessionSecond, overlap) => {
      void transcribeAudio(audio, durationMs, language, sessionSecond, overlap);
    };
  }, [transcribeAudio]);

  const beginPcmSegment = useCallback((overlap?: PlaybackOverlap) => {
    if (!captureActiveRef.current || pcmSegmentSenderRef.current) return;
    if (transcriptionModel !== "soniox-stt") {
      setNotice("Chế độ ghi âm PCM cần dịch vụ STT realtime.");
      return;
    }

    const segmentId = makeId();
    const segmentLanguage = activeLanguageRef.current;
    const sessionSecond = elapsedRef.current;
    const conversationEpoch = conversationEpochRef.current;
    const languageHints = [segmentLanguage, source, target, ...Object.keys(LANGUAGES) as LanguageCode[]]
      .filter((language, index, values) => values.indexOf(language) === index);
    const socket = new WebSocket(realtimeWebSocketUrl());
    const pendingAudio = [...pcmPreRollRef.current];
    let socketOpened = false;
    let committed = false;
    let commitWhenOpen = false;
    let finished = false;
    let counted = false;
    let completionTimer: number | null = null;

    const cleanup = (errorMessage?: string) => {
      if (finished) return;
      finished = true;
      if (completionTimer !== null) window.clearTimeout(completionTimer);
      if (pcmSegmentSenderRef.current === sendAudio) pcmSegmentSenderRef.current = null;
      realtimeSocketsRef.current.delete(socket);
      setRealtimePartial((current) => current?.segmentId === segmentId ? null : current);
      if (counted) {
        counted = false;
        setTranscriptionCount((count) => Math.max(0, count - 1));
      }
      if (errorMessage) setNotice(errorMessage);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
    };
    const flushAudio = () => {
      if (socket.readyState !== WebSocket.OPEN) return;
      for (const audio of pendingAudio.splice(0)) {
        socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
      }
    };
    const sendCommit = () => {
      if (socket.readyState !== WebSocket.OPEN || finished) return;
      flushAudio();
      socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
      completionTimer = window.setTimeout(() => {
        cleanup("Dịch vụ STT không trả về kết quả PCM kịp thời.");
      }, 25_000);
    };
    const sendAudio = (audio: string) => {
      if (finished || committed) return;
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
      } else if (socket.readyState === WebSocket.CONNECTING) {
        pendingAudio.push(audio);
      }
    };

    pcmSegmentSenderRef.current = sendAudio;
    activeRealtimeSegmentRef.current = segmentId;
    setRealtimePartial(null);
    realtimeSocketsRef.current.add(socket);
    finishPcmSegmentRef.current = (transcribe) => {
      const isCurrentSegment = pcmSegmentSenderRef.current === sendAudio;
      if (isCurrentSegment) pcmSegmentSenderRef.current = null;
      speechDetectedRef.current = false;
      setIsSpeaking(false);
      if (!isCurrentSegment || finished) return;
      if (!transcribe) {
        cleanup();
        return;
      }
      committed = true;
      counted = true;
      setTranscriptionCount((count) => count + 1);
      if (socket.readyState === WebSocket.OPEN) sendCommit();
      else commitWhenOpen = true;
    };

    socket.onopen = () => {
      socketOpened = true;
      socket.send(JSON.stringify({
        type: "session.update",
        session: {
          type: "transcription",
          audio: {
            input: {
              format: { type: "audio/pcm", rate: PCM_SAMPLE_RATE },
              transcription: {
                model: "soniox-stt",
                languages: languageHints,
                ...(context.trim() ? { prompt: context.trim() } : {}),
              },
            },
          },
        },
      }));
      flushAudio();
      if (commitWhenOpen) sendCommit();
    };
    socket.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as {
          type?: string;
          transcript?: string;
          tokens?: Array<{ language?: string }>;
          languages?: Array<{ code?: string } | string>;
          error?: { message?: string };
        };
        if (event.type === "transcription.partial") {
          if (activeRealtimeSegmentRef.current !== segmentId) return;
          const text = removePlaybackEcho(event.transcript || "", overlap);
          if (!text) {
            setRealtimePartial(null);
            return;
          }
          if (speechCharacters(text).length >= 3) confirmSpeaker(overlap);
          const tokenLanguage = event.tokens
            ?.map((token) => normalizeDetectedLanguage(token.language || ""))
            .reverse()
            .find((language): language is LanguageCode => Boolean(language));
          setRealtimePartial({
            segmentId,
            text,
            language: tokenLanguage && (tokenLanguage === source || tokenLanguage === target)
              ? tokenLanguage
              : segmentLanguage,
          });
        } else if (event.type === "conversation.item.input_audio_transcription.completed") {
          const transcript = cleanRealtimeTranscript(event.transcript || "");
          const detectedLanguages = (event.languages || []).map((language) => (
            typeof language === "string" ? language : language.code || ""
          ));
          if (transcript && conversationEpoch === conversationEpochRef.current) {
            routeTranscription(transcript, detectedLanguages, segmentLanguage, sessionSecond, overlap);
          }
          cleanup();
        } else if (event.type === "error") {
          cleanup(event.error?.message || "Dịch vụ STT realtime trả về lỗi.");
        }
      } catch {
        cleanup("Dịch vụ STT realtime trả về dữ liệu không hợp lệ.");
      }
    };
    socket.onerror = () => cleanup("Không kết nối được tới dịch vụ STT realtime.");
    socket.onclose = () => {
      realtimeSocketsRef.current.delete(socket);
      if (!finished) cleanup(socketOpened && committed ? "Kết nối STT realtime đã đóng trước khi có kết quả." : undefined);
    };
  }, [confirmSpeaker, context, routeTranscription, source, target, transcriptionModel]);

  const startSegment = useCallback(() => {
    const stream = mediaStreamRef.current;
    if (!stream || !captureActiveRef.current) return;
    const mimeType = supportedWebmMimeType();
    if (!mimeType) {
      setNotice("Safari trên iPhone này chưa hỗ trợ ghi âm WebM/Opus. Hãy cập nhật iOS lên phiên bản mới hơn.");
      return;
    }
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
    const segmentId = makeId();
    const segmentChunks: Blob[] = [];
    const segmentLanguage = activeLanguageRef.current;
    const languageHints = [segmentLanguage, source, target, ...Object.keys(LANGUAGES) as LanguageCode[]]
      .filter((language, index, values) => values.indexOf(language) === index);
    const sessionSecond = elapsedRef.current;
    const conversationEpoch = conversationEpochRef.current;
    let socket: WebSocket | null = null;
    let sendChain = Promise.resolve();
    let pendingFrames: ArrayBuffer[] = [];
    let queuedChunkCount = 0;
    let socketReady = false;
    let socketFailure = "";
    let settled = false;
    let settleCompletion: (result: RealtimeCompleted | null) => void = () => undefined;
    let settleReady: (ready: boolean) => void = () => undefined;
    const completion = new Promise<RealtimeCompleted | null>((resolve) => { settleCompletion = resolve; });
    const ready = new Promise<boolean>((resolve) => { settleReady = resolve; });
    const settle = (result: RealtimeCompleted | null) => {
      if (settled) return;
      settled = true;
      settleCompletion(result);
    };

    mediaRecorderRef.current = recorder;
    activeRealtimeSegmentRef.current = segmentId;
    setRealtimePartial(null);
    chunksRef.current = segmentChunks;
    segmentStartedAtRef.current = performance.now();
    segmentSecondRef.current = sessionSecond;
    segmentLanguageRef.current = segmentLanguage;
    speechDetectedRef.current = false;
    speechStartedAtRef.current = 0;
    shouldTranscribeRef.current = false;

    const beginRealtime = () => {
      if (socket) {
        queueAvailableChunks();
        return;
      }
      if (transcriptionModel !== "soniox-stt") return;
      const realtimeSocket = new WebSocket(realtimeWebSocketUrl());
      socket = realtimeSocket;
      realtimeSocketsRef.current.add(realtimeSocket);
      realtimeSocket.onopen = () => {
        socketReady = true;
        settleReady(true);
        realtimeSocket.send(JSON.stringify({
          type: "session.update",
          session: {
            type: "transcription",
            audio: {
              input: {
                format: { type: "audio/webm" },
                transcription: {
                  model: "soniox-stt",
                  languages: languageHints,
                  ...(context.trim() ? { prompt: context.trim() } : {}),
                },
              },
            },
          },
        }));
        for (const frame of pendingFrames) realtimeSocket.send(frame);
        pendingFrames = [];
      };
      realtimeSocket.onmessage = (message) => {
        try {
          const event = JSON.parse(String(message.data)) as {
            type?: string;
            transcript?: string;
            tokens?: Array<{ language?: string }>;
            languages?: Array<{ code?: string } | string>;
            error?: { message?: string };
          };
          if (event.type === "transcription.partial") {
            if (activeRealtimeSegmentRef.current !== segmentId) return;
            const text = removePlaybackEcho(event.transcript || "", overlap);
            if (!text) {
              setRealtimePartial(null);
              return;
            }
            if (speechCharacters(text).length >= 3) confirmSpeaker(overlap);
            const tokenLanguage = event.tokens
              ?.map((token) => normalizeDetectedLanguage(token.language || ""))
              .reverse()
              .find((language): language is LanguageCode => Boolean(language));
            const partialLanguage = tokenLanguage && (tokenLanguage === source || tokenLanguage === target)
              ? tokenLanguage
              : segmentLanguage;
            setRealtimePartial({
              segmentId,
              text,
              language: partialLanguage,
            });
          } else if (event.type === "conversation.item.input_audio_transcription.completed") {
            const detectedLanguages = (event.languages || []).map((language) => (
              typeof language === "string" ? language : language.code || ""
            ));
            settle({ transcript: cleanRealtimeTranscript(event.transcript || ""), languages: detectedLanguages });
          } else if (event.type === "error") {
            socketFailure = event.error?.message || "Dịch vụ STT realtime trả về lỗi.";
            settle(null);
          }
        } catch {
          socketFailure = "Dịch vụ STT realtime trả về dữ liệu không hợp lệ.";
          settle(null);
        }
      };
      realtimeSocket.onerror = () => {
        socketFailure = "Không kết nối được tới dịch vụ STT realtime.";
        settleReady(false);
        settle(null);
      };
      realtimeSocket.onclose = () => {
        realtimeSocketsRef.current.delete(realtimeSocket);
        if (!socketReady) settleReady(false);
        settle(null);
      };
      queueAvailableChunks();
    };
    const queueAvailableChunks = () => {
      if (!socket) return;
      while (queuedChunkCount < segmentChunks.length) {
        const chunk = segmentChunks[queuedChunkCount++];
        sendChain = sendChain.then(async () => {
          const frame = await chunk.arrayBuffer();
          if (socket?.readyState === WebSocket.OPEN) socket.send(frame);
          else if (socket?.readyState === WebSocket.CONNECTING) pendingFrames.push(frame);
        });
      }
    };
    let overlap: PlaybackOverlap | undefined;
    beginRealtimeRef.current = (previous) => {
      overlap = previous;
      beginRealtime();
    };

    recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      segmentChunks.push(event.data);
      if (!speechDetectedRef.current) {
        // Giữ header WebM và khoảng 2 giây pre-roll, không gửi thời gian im lặng dài lên dịch vụ STT.
        if (segmentChunks.length > 9) segmentChunks.splice(1, segmentChunks.length - 9);
        return;
      }
      queueAvailableChunks();
    };
    recorder.onerror = () => {
      setNotice("Trình duyệt gặp lỗi khi ghi âm WebM.");
    };
    recorder.onstop = () => {
      const durationMs = Math.max(0, performance.now() - segmentStartedAtRef.current);
      const shouldTranscribe = shouldTranscribeRef.current;
      speechDetectedRef.current = false;
      playNext();
      chunksRef.current = [];
      if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;

      if (shouldTranscribe && segmentChunks.length) {
        const audio = new Blob(segmentChunks, { type: mimeType });
        void (async () => {
          if (!socket) {
            transcribeAudioRef.current(audio, durationMs, segmentLanguage, sessionSecond, overlap);
            return;
          }
          setTranscriptionCount((count) => count + 1);
          let useFallback = false;
          try {
            await sendChain;
            const isReady = await Promise.race([
              ready,
              new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 8_000)),
            ]);
            if (!isReady || socket?.readyState !== WebSocket.OPEN) {
              useFallback = true;
              return;
            }
            socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
            const result = await Promise.race([
              completion,
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 25_000)),
            ]);
            if (!result || !result.transcript) {
              useFallback = true;
              return;
            }
            if (conversationEpoch !== conversationEpochRef.current) return;
            routeTranscription(result.transcript, result.languages, segmentLanguage, sessionSecond, overlap);
          } finally {
            setRealtimePartial((current) => current?.segmentId === segmentId ? null : current);
            setTranscriptionCount((count) => Math.max(0, count - 1));
            if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
            if (useFallback && conversationEpoch === conversationEpochRef.current) {
              if (socketFailure) console.warn("Realtime transcription fallback:", socketFailure);
              transcribeAudioRef.current(audio, durationMs, segmentLanguage, sessionSecond, overlap);
            }
          }
        })();
      } else {
        setRealtimePartial((current) => current?.segmentId === segmentId ? null : current);
        if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) socket.close();
      }
      if (captureActiveRef.current) window.setTimeout(() => startSegmentRef.current(), 30);
    };
    recorder.start(250);
  }, [confirmSpeaker, context, playNext, routeTranscription, source, target, transcriptionModel]);

  useEffect(() => {
    startSegmentRef.current = startSegment;
  }, [startSegment]);

  const finishSegment = useCallback((transcribe: boolean) => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === "recording") {
      shouldTranscribeRef.current = transcribe && speechDetectedRef.current;
      setIsSpeaking(false);
      recorder.stop();
      return;
    }
    const shouldTranscribe = transcribe && speechDetectedRef.current;
    speechDetectedRef.current = false;
    setIsSpeaking(false);
    finishPcmSegmentRef.current(shouldTranscribe);
  }, []);

  const stopAudioCapture = useCallback((transcribePending = true) => {
    captureActiveRef.current = false;
    void vadRef.current?.destroy().catch(console.warn);
    vadRef.current = null;
    const recorder = mediaRecorderRef.current;
    if (recorder?.state === "recording") {
      shouldTranscribeRef.current = transcribePending && speechDetectedRef.current;
      recorder.stop();
    } else if (speechDetectedRef.current || pcmSegmentSenderRef.current) {
      finishPcmSegmentRef.current(transcribePending && speechDetectedRef.current);
    }
    pcmPreRollRef.current = [];
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    void audioContextRef.current?.close();
    audioContextRef.current = null;
    speechDetectedRef.current = false;
    setIsSpeaking(false);
    setIsListening(false);
  }, []);

  const startAudioCapture = useCallback(async () => {
    if (!recordingSupported) throw new Error("Trình duyệt chưa hỗ trợ truy cập và xử lý âm thanh từ micro.");

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    mediaStreamRef.current = stream;
    const audioContext = new AudioContext();
    audioContextRef.current = audioContext;
    await audioContext.resume();
    const usePcm = !supportedWebmMimeType();
    let voicedFrames = 0;
    const { MicVAD } = await import("@ricky0123/vad-web");
    const detector = await MicVAD.new({
      model: "v5",
      baseAssetPath: "/vad/",
      onnxWASMBasePath: new URL("/vad/", window.location.origin).href,
      ortConfig: (ort) => { ort.env.wasm.numThreads = 1; },
      audioContext,
      getStream: async () => stream,
      onFrameProcessed: ({ isSpeech }, frame) => {
        if (!captureActiveRef.current || mediaStreamRef.current !== stream) return;
        if (usePcm) {
          const audio = encodePcm16Base64(frame, 16_000);
          pcmPreRollRef.current.push(audio);
          if (pcmPreRollRef.current.length > PCM_PRE_ROLL_CHUNKS) pcmPreRollRef.current.shift();
          if (speechDetectedRef.current) pcmSegmentSenderRef.current?.(audio);
        } else if (mediaRecorderRef.current?.state !== "recording") return;

        const now = performance.now();
        // A few confident 32 ms frames confirm speech before interrupting playback.
        voicedFrames = isSpeech >= 0.65 ? voicedFrames + 1 : 0;
        if (isSpeech >= 0.35) lastVoiceAtRef.current = now;
        if (!speechDetectedRef.current && voicedFrames >= (playingRef.current ? 5 : 3)) {
          speechDetectedRef.current = true;
          speechStartedAtRef.current = now;
          const playing = playingRef.current;
          const recent = recentPlaybackRef.current;
          const entry = playing ?? (recent && now <= recent.until ? recent.entry : undefined);
          beginRealtimeRef.current(entry ? { entry, duringPlayback: !!playing } : undefined);
          setIsSpeaking(true);
        }
        if (speechDetectedRef.current && (now - lastVoiceAtRef.current > SILENCE_COMMIT_MS || now - speechStartedAtRef.current > 30_000)) {
          voicedFrames = 0;
          finishSegment(true);
        }
      },
    });
    vadRef.current = detector;
    captureActiveRef.current = true;
    if (usePcm) beginRealtimeRef.current = beginPcmSegment;
    else startSegmentRef.current();
    setIsListening(true);
  }, [beginPcmSegment, finishSegment, recordingSupported]);

  useEffect(() => () => {
    controllersRef.current.forEach((controller) => controller.abort());
    realtimeSocketsRef.current.forEach((socket) => socket.close());
    realtimeSocketsRef.current.clear();
    clearPlayback();
    stopAudioCapture(false);
  }, [clearPlayback, stopAudioCapture]);

  const startingSessionRef = useRef(false);
  const startSession = async () => {
    if (startingSessionRef.current) return;
    startingSessionRef.current = true;
    if (sessionStatus === "idle") {
      setElapsed(0);
      elapsedRef.current = 0;
      elapsedBeforePauseRef.current = 0;
    }
    try {
      setNotice(null);
      await startAudioCapture();
      startedAtRef.current = Date.now();
      setSessionStatus("running");
    } catch (error) {
      stopAudioCapture(false);
      setNotice(error instanceof Error && error.name === "NotAllowedError"
        ? "Trình duyệt chưa được cấp quyền micro."
        : error instanceof Error ? error.message : "Không thể khởi động micro.");
    } finally {
      startingSessionRef.current = false;
    }
  };

  const pauseSession = () => {
    elapsedBeforePauseRef.current = elapsed;
    startedAtRef.current = null;
    setSessionStatus("paused");
    stopAudioCapture(true);
  };

  const stopSession = () => {
    startedAtRef.current = null;
    setSessionStatus("idle");
    stopAudioCapture(true);
    elapsedBeforePauseRef.current = 0;
    elapsedRef.current = 0;
    setElapsed(0);
  };

  const switchSpeaker = (language: LanguageCode) => {
    if (language === activeLanguage) return;
    activeLanguageRef.current = language;
    setActiveLanguage(language);
    if (captureActiveRef.current) finishSegment(true);
  };

  const swapLanguages = () => {
    if (captureActiveRef.current) finishSegment(true);
    setSource(target);
    setTarget(source);
    activeLanguageRef.current = target;
    setActiveLanguage(target);
  };

  const changeSource = (next: LanguageCode) => {
    if (captureActiveRef.current) finishSegment(true);
    if (next === target) setTarget(source);
    setSource(next);
    activeLanguageRef.current = next;
    setActiveLanguage(next);
  };

  const changeTarget = (next: LanguageCode) => {
    if (captureActiveRef.current) finishSegment(true);
    if (next === source) setSource(target);
    setTarget(next);
  };

  const handleSubmit = (event: FormEvent, language: LanguageCode) => {
    event.preventDefault();
    submitText(manualText[language], language);
  };

  const exportTranscript = () => {
    const content = entries.map((entry) => [
      `[${formatEntryTime(entry.sessionSecond)}] ${LANGUAGES[entry.source].name}`,
      entry.sourceText,
      `${LANGUAGES[entry.target].name}: ${entry.translation}`,
      "",
    ].join("\n")).join("\n");
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `phien-dich-${new Date().toISOString().slice(0, 10)}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const clearConversation = () => {
    if (!entries.length) return;
    if (!window.confirm(t("Xóa toàn bộ nội dung hội thoại? Hành động này không thể hoàn tác."))) return;
    conversationEpochRef.current += 1;
    translationQueueRef.current = Promise.resolve();
    lastTranslationStartedAtRef.current = 0;
    controllersRef.current.forEach((controller) => controller.abort());
    controllersRef.current.clear();
    realtimeSocketsRef.current.forEach((socket) => socket.close());
    realtimeSocketsRef.current.clear();
    clearPlayback();
    setEntries([]);
    setRealtimePartial(null);
    setSummary("");
    setShowSummary(false);
    setNotice(null);
    localStorage.removeItem(STORAGE_KEY);
  };

  const removeEntry = (id: string) => {
    controllersRef.current.get(id)?.abort();
    controllersRef.current.delete(id);
    setEntries((current) => current.filter((entry) => entry.id !== id));
  };

  const generateSummary = async () => {
    if (!entries.length) return;
    setShowSummary(true);
    setIsSummarizing(true);
    setSummary("");
    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries, outputLanguage: "vi", context }),
      });
      const body = (await response.json()) as { summary?: string; error?: string };
      if (!response.ok || !body.summary) throw new Error(body.error || t("Không thể tạo biên bản."));
      setSummary(body.summary);
    } catch (error) {
      setSummary(error instanceof Error ? error.message : t("Không thể tạo biên bản."));
    } finally {
      setIsSummarizing(false);
    }
  };

  const renderPanel = (from: LanguageCode, to: LanguageCode, panelEntries: ConversationEntry[], panelKey: string) => (
    <section className={`transcript-panel ${(realtimePartial?.language || activeLanguage) === from && isListening ? "active-speaker" : ""}`}>
      <header className="panel-header">
        <div className="panel-language">
          <span>{LANGUAGES[from].short}</span>
          <strong>{LANGUAGES[from].name}</strong>
          <Icon name="chevron" />
          <span>{LANGUAGES[to].short}</span>
          <strong>{LANGUAGES[to].name}</strong>
        </div>
        <button
          className={`panel-audio ${voiceEnabled ? "on" : ""}`}
          onClick={() => setVoiceEnabled((value) => !value)}
          aria-label={voiceEnabled ? t("Tắt phát giọng dịch") : t("Bật phát giọng dịch")}
          title={t("Phát giọng bản dịch")}
        >
          <Icon name={voiceEnabled ? "volume" : "volumeOff"} />
        </button>
      </header>

      <div
        className="transcript-scroll"
        aria-live="polite"
        ref={(node) => { panelScrollsRef.current[panelKey] = node; }}
      >
        {panelEntries.length === 0 && !(
          (activeLanguage === from && (isSpeaking || transcriptionCount > 0))
          || realtimePartial?.language === from
        ) ? (
          <div className="panel-empty">
            <span><Icon name="mic" /></span>
            <strong>{t("Chưa có nội dung")}</strong>
            <p>{t("Chọn người đang nói và bắt đầu phiên dịch.")}</p>
          </div>
        ) : panelEntries.map((entry) => (
          <article className="transcript-entry" key={entry.id}>
            <button
              className="delete-entry"
              type="button"
              onClick={() => removeEntry(entry.id)}
              aria-label={`${t("Xóa đoạn hội thoại này")} ${formatEntryTime(entry.sessionSecond)}`}
              title={t("Xóa đoạn hội thoại này")}
            >
              <Icon name="trash" />
            </button>
            <time>{formatEntryTime(entry.sessionSecond)}</time>
            <p className="original-text">{entry.sourceText}</p>
            <p className={`translated-text ${entry.status}`}>
              {(entry.status === "error" ? t(entry.translation) : entry.translation) || <span className="typing"><i /><i /><i /></span>}
            </p>
          </article>
        ))}
        {realtimePartial?.language === from ? (
          <article className="transcript-entry interim realtime-partial">
            <time>{isSpeaking ? t("TRỰC TIẾP") : t("ĐANG HOÀN TẤT")}</time>
            <p className="original-text">{realtimePartial.text || t("Đang nghe…")}</p>
          </article>
        ) : activeLanguage === from && isSpeaking && (
          <article className="transcript-entry interim">
            <time>{t("ĐANG GHI")}</time>
            <p className="original-text">{t("Đang nghe và nhận dạng trực tiếp…")}</p>
          </article>
        )}
        {activeLanguage === from && !isSpeaking && transcriptionCount > 0 && (
          <article className="transcript-entry transcribing">
            <time>{transcriptionProvider.toUpperCase()}</time>
            <p className="original-text">{t("Đang nhận dạng giọng nói…")}</p>
          </article>
        )}
      </div>

      <form className="panel-input" onSubmit={(event) => handleSubmit(event, from)}>
        <input
          id={`message-${from}`}
          name={`message-${from}`}
          value={manualText[from]}
          onChange={(event) => setManualText((current) => ({ ...current, [from]: event.target.value }))}
          placeholder={`${t("Ngôn ngữ nguồn")}: ${LANGUAGES[from].name}`}
          maxLength={4000}
        />
        <button type="submit" disabled={!manualText[from].trim()} aria-label={`${t("Ngôn ngữ nguồn")}: ${LANGUAGES[from].name}`}>
          <Icon name="send" />
        </button>
      </form>
    </section>
  );

  const renderMergedPanel = () => (
    <section className="transcript-panel merged-transcript-panel">
      <div
        className="transcript-scroll merged-transcript-scroll"
        aria-live="polite"
        ref={(node) => { panelScrollsRef.current.merged = node; }}
      >
        {entries.length === 0 && !realtimePartial && !isSpeaking && transcriptionCount === 0 ? (
          <div className="panel-empty">
            <span><Icon name="mic" /></span>
            <strong>{t("Chưa có nội dung")}</strong>
            <p>{t("Chọn người đang nói và bắt đầu phiên dịch.")}</p>
          </div>
        ) : entries.map((entry) => (
          <article className="transcript-entry merged-entry" key={entry.id}>
            <button
              className="delete-entry"
              type="button"
              onClick={() => removeEntry(entry.id)}
              aria-label={`${t("Xóa đoạn hội thoại này")} ${formatEntryTime(entry.sessionSecond)}`}
              title={t("Xóa đoạn hội thoại này")}
            >
              <Icon name="trash" />
            </button>
            <p className="original-text" lang={entry.source}>{entry.sourceText}</p>
            <p className={`translated-text ${entry.status}`} lang={entry.target}>
              {(entry.status === "error" ? t(entry.translation) : entry.translation) || <span className="typing"><i /><i /><i /></span>}
            </p>
          </article>
        ))}

        {realtimePartial ? (
          <article className="transcript-entry interim realtime-partial merged-realtime-partial">
            <time>{isSpeaking ? t("TRỰC TIẾP") : t("ĐANG HOÀN TẤT")}</time>
            <p className="original-text" lang={realtimePartial.language}>{realtimePartial.text || t("Đang nghe…")}</p>
          </article>
        ) : isSpeaking ? (
          <article className="transcript-entry interim">
            <time>{t("ĐANG GHI")} · {LANGUAGES[activeLanguage].short}</time>
            <p className="original-text">{t("Đang nghe và nhận dạng trực tiếp…")}</p>
          </article>
        ) : transcriptionCount > 0 && (
          <article className="transcript-entry transcribing">
            <time>{transcriptionProvider.toUpperCase()}</time>
            <p className="original-text">{t("Đang nhận dạng giọng nói…")}</p>
          </article>
        )}
      </div>

      {mobileTextInputVisible && (
        <form
          className="panel-input merged-panel-input"
          onSubmit={(event) => {
            handleSubmit(event, activeLanguage);
            setMobileTextInputVisible(false);
          }}
        >
          <input
            ref={mergedInputRef}
            id="message-merged"
            name="message-merged"
            value={manualText[activeLanguage]}
            onChange={(event) => setManualText((current) => ({ ...current, [activeLanguage]: event.target.value }))}
            placeholder={`${t("Ngôn ngữ nguồn")}: ${LANGUAGES[activeLanguage].name}`}
            maxLength={4000}
          />
          <button type="submit" disabled={!manualText[activeLanguage].trim()} aria-label={`${t("Ngôn ngữ nguồn")}: ${LANGUAGES[activeLanguage].name}`}>
            <Icon name="send" />
          </button>
        </form>
      )}
    </section>
  );

  return (
    <div className={`app-shell text-size-${textSize} ${mobileHeaderCollapsed ? "mobile-header-collapsed" : ""} ${mobileMergedView ? "mobile-merged-view" : ""}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="spark" /></span>
          <span><strong>Relay</strong><small>AI Interpreter</small></span>
        </div>

        <nav className="mode-tabs" aria-label={t("Chế độ phiên dịch")}>
          <button className={mode === "one-way" ? "active" : ""} onClick={() => { setMode("one-way"); switchSpeaker(source); }}>{t("Một chiều")}</button>
          <button className={mode === "two-way" ? "active" : ""} onClick={() => setMode("two-way")}>{t("Hai chiều")}</button>
        </nav>

        <div className="top-actions">
          <span className={`api-pill ${apiConfigured ? "ready" : ""}`}><i />{apiConfigured ? t("AI sẵn sàng") : t("Chưa có API")}</span>
          <button
            className="danger-action clear-all-action"
            onClick={clearConversation}
            disabled={!entries.length}
            aria-label={t("Xóa toàn bộ hội thoại")}
            title={t("Xóa toàn bộ hội thoại")}
          >
            <Icon name="trash" />
            <span>{t("Xóa tất cả")}</span>
          </button>
          <button onClick={() => setShowSettings(true)} aria-label={t("Cài đặt")} title={t("Cài đặt")}><Icon name="settings" /></button>
        </div>
      </header>

      <main className="session-shell">
        <header className="desktop-workspace-header">
          <div className="desktop-brand">
            <span className="brand-mark"><Icon name="spark" /></span>
            <strong>Relay</strong>
          </div>

          <nav className="desktop-mode-tabs" aria-label={t("Chế độ phiên dịch")}>
            <button className={mode === "one-way" ? "active" : ""} onClick={() => { setMode("one-way"); switchSpeaker(source); }}>{t("Một chiều")}</button>
            <button className={mode === "two-way" ? "active" : ""} onClick={() => setMode("two-way")}>{t("Hai chiều")}</button>
          </nav>

          <div className="desktop-language-pair">
            <select aria-label={t("Ngôn ngữ nguồn")} value={source} onChange={(event) => changeSource(event.target.value as LanguageCode)}>
              {(Object.keys(LANGUAGES) as LanguageCode[]).map((code) => <option key={code} value={code}>{LANGUAGES[code].name}</option>)}
            </select>
            <button onClick={swapLanguages} aria-label={t("Đổi ngôn ngữ")}><Icon name="swap" /></button>
            <select aria-label={t("Ngôn ngữ đích")} value={target} onChange={(event) => changeTarget(event.target.value as LanguageCode)}>
              {(Object.keys(LANGUAGES) as LanguageCode[]).map((code) => <option key={code} value={code}>{LANGUAGES[code].name}</option>)}
            </select>
          </div>

          <div className="desktop-transport">
            {sessionStatus === "running" ? (
              <button className="desktop-control primary" onClick={pauseSession} aria-label={t("Tạm dừng")}><Icon name="pause" /></button>
            ) : (
              <button
                className="desktop-control primary"
                onClick={() => void startSession()}
                aria-label={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
                title={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
              >
                <Icon name={sessionStatus === "paused" ? "play" : "mic"} />
              </button>
            )}
            <button className="desktop-control" onClick={stopSession} disabled={sessionStatus === "idle" && elapsed === 0} aria-label={t("Kết thúc")}><Icon name="stop" /></button>
          </div>

          <time className="desktop-time">{formatTime(elapsed)}</time>

          <div className="desktop-actions">
            <button className={voiceEnabled ? "active" : ""} onClick={() => setVoiceEnabled((value) => !value)} aria-label={t("Phát giọng dịch")} title={t("Phát giọng dịch")}><Icon name={voiceEnabled ? "volume" : "volumeOff"} /></button>
            <button onClick={exportTranscript} disabled={!entries.length} aria-label={t("Tải transcript")} title={t("Tải transcript")}><Icon name="download" /></button>
            <button onClick={() => void generateSummary()} disabled={!entries.length} aria-label={t("Biên bản AI")} title={t("Biên bản AI")}><Icon name="notes" /></button>
            <button className="danger-action" onClick={clearConversation} disabled={!entries.length} aria-label={t("Xóa toàn bộ hội thoại")} title={t("Xóa toàn bộ hội thoại")}><Icon name="trash" /></button>
            <button onClick={() => setShowSettings(true)} aria-label={t("Cài đặt")} title={t("Cài đặt")}><Icon name="settings" /></button>
          </div>
        </header>

        <section className="session-controls">
          <div className="audio-source">
            <span className={`source-icon ${isListening ? "live" : ""}`}><Icon name="mic" /></span>
            <div><small>{t("Nguồn âm thanh")}</small><strong>Microphone</strong></div>
          </div>

          <div className="transport">
            {sessionStatus === "running" ? (
              <button className="control-button pause" onClick={pauseSession} aria-label={t("Tạm dừng")}><Icon name="pause" /></button>
            ) : (
              <button
                className="control-button play"
                onClick={() => void startSession()}
                aria-label={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
                title={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
              >
                <Icon name={sessionStatus === "paused" ? "play" : "mic"} />
              </button>
            )}
            <button className="control-button stop" onClick={stopSession} disabled={sessionStatus === "idle" && elapsed === 0} aria-label={t("Kết thúc")}><Icon name="stop" /></button>
          </div>

          <div className="session-timeline">
            <div className={`waveform ${isListening ? "moving" : ""}`}>
              {Array.from({ length: 42 }, (_, index) => <i key={index} style={{ height: `${7 + ((index * 13) % 18)}px` }} />)}
            </div>
            <time>{formatTime(elapsed)}</time>
          </div>

          <div className="session-tools">
            <button className={voiceEnabled ? "active" : ""} onClick={() => setVoiceEnabled((value) => !value)} title={t("Phát giọng dịch")}><Icon name={voiceEnabled ? "volume" : "volumeOff"} /></button>
            <button onClick={exportTranscript} disabled={!entries.length} title={t("Tải transcript")}><Icon name="download" /></button>
            <button onClick={() => void generateSummary()} disabled={!entries.length} title={t("Biên bản AI")}><Icon name="notes" /></button>
          </div>

          <button
            className="mobile-collapse-action"
            type="button"
            onClick={() => setMobileHeaderCollapsed(true)}
            aria-label={t("Thu gọn phần điều khiển")}
            aria-expanded="true"
            title={t("Thu gọn phần điều khiển")}
          >
            <Icon name="chevron" />
          </button>
        </section>

        <section className="language-toolbar">
          <div className="language-pair">
            <label htmlFor="source-language">{t("Ngôn ngữ 1")}</label>
            <select id="source-language" name="source-language" value={source} onChange={(event) => changeSource(event.target.value as LanguageCode)}>
              {(Object.keys(LANGUAGES) as LanguageCode[]).map((code) => <option key={code} value={code}>{LANGUAGES[code].name}</option>)}
            </select>
            <button onClick={swapLanguages} aria-label={t("Đổi ngôn ngữ")}><Icon name="swap" /></button>
            <label htmlFor="target-language">{t("Ngôn ngữ 2")}</label>
            <select id="target-language" name="target-language" value={target} onChange={(event) => changeTarget(event.target.value as LanguageCode)}>
              {(Object.keys(LANGUAGES) as LanguageCode[]).map((code) => <option key={code} value={code}>{LANGUAGES[code].name}</option>)}
            </select>
            {mode === "two-way" && mobileMergedView && (
              <button
                className={`merged-input-toggle ${mobileTextInputVisible ? "active" : ""}`}
                type="button"
                onClick={() => setMobileTextInputVisible((visible) => !visible)}
                aria-label={mobileTextInputVisible ? t("Ẩn ô nhập") : t("Hiện ô nhập")}
                aria-expanded={mobileTextInputVisible}
                title={mobileTextInputVisible ? t("Ẩn ô nhập") : t("Nhập bằng bàn phím")}
              >
                <Icon name={mobileTextInputVisible ? "close" : "keyboard"} />
              </button>
            )}
          </div>

          <div className="toolbar-right">
            <div className="text-size-control" aria-label={t("Cỡ chữ transcript")}>
              <span>{t("Cỡ chữ")}</span>
              <button onClick={() => adjustTextSize(-1)} disabled={textSizeIndex === 0} aria-label={t("Thu nhỏ chữ")}>A−</button>
              <output aria-live="polite">{TEXT_SIZE_LABELS[textSize]}</output>
              <button onClick={() => adjustTextSize(1)} disabled={textSizeIndex === TEXT_SIZES.length - 1} aria-label={t("Phóng to chữ")}>A+</button>
            </div>
          </div>
        </section>

        <section className="mobile-compact-header" aria-label={t("Điều khiển phiên dịch thu gọn")}>
          <div className={`compact-language-pair ${isListening ? "live" : ""}`} title={`${LANGUAGES[source].name} sang ${LANGUAGES[target].name}`}>
            <span>{LANGUAGES[source].short}</span>
            <Icon name="chevron" />
            <span>{LANGUAGES[target].short}</span>
          </div>

          <div className="compact-transport">
            {sessionStatus === "running" ? (
              <button className="compact-control primary" onClick={pauseSession} aria-label={t("Tạm dừng")}><Icon name="pause" /></button>
            ) : (
              <button
                className="compact-control primary"
                onClick={() => void startSession()}
                aria-label={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
                title={sessionStatus === "paused" ? t("Tiếp tục ghi âm") : t("Bắt đầu ghi âm")}
              >
                <Icon name={sessionStatus === "paused" ? "play" : "mic"} />
              </button>
            )}
            <button className="compact-control" onClick={stopSession} disabled={sessionStatus === "idle" && elapsed === 0} aria-label={t("Kết thúc")}><Icon name="stop" /></button>
          </div>

          <time>{formatTime(elapsed)}</time>
          {mode === "two-way" && mobileMergedView && (
            <button
              className={`compact-input-toggle ${mobileTextInputVisible ? "active" : ""}`}
              type="button"
              onClick={() => setMobileTextInputVisible((visible) => !visible)}
              aria-label={mobileTextInputVisible ? t("Ẩn ô nhập") : t("Hiện ô nhập")}
              aria-expanded={mobileTextInputVisible}
              title={mobileTextInputVisible ? t("Ẩn ô nhập") : t("Nhập bằng bàn phím")}
            >
              <Icon name={mobileTextInputVisible ? "close" : "keyboard"} />
            </button>
          )}
          <button
            className="mobile-expand-action"
            type="button"
            onClick={() => setMobileHeaderCollapsed(false)}
            aria-label={t("Mở rộng phần điều khiển")}
            aria-expanded="false"
            title={t("Mở rộng phần điều khiển")}
          >
            <Icon name="chevron" />
          </button>
        </section>

        {notice && <div className="notice" role="alert"><span>!</span>{t(notice)}<button onClick={() => setNotice(null)}>×</button></div>}

        <div className={`transcript-grid ${mode}`}>
          {renderPanel(source, target, forwardEntries, "forward")}
          {mode === "two-way" && renderPanel(target, source, reverseEntries, "reverse")}
          {mode === "two-way" && renderMergedPanel()}
        </div>

        <footer className="session-footer">
          <span><i className={sessionStatus === "running" ? "online" : ""} />{
            transcriptionCount > 0
              ? `${transcriptionProvider} · ${t("Đang nhận dạng giọng nói…")} (${transcriptionCount})`
              : sessionStatus === "running"
                ? `${isSpeaking ? t("Đang ghi âm") : t("Đang chờ giọng nói")} · ${LANGUAGES[activeLanguage].name}`
                : t("Sẵn sàng bắt đầu")
          }</span>
          <span>WebM/Opus · STT · AI translation</span>
        </footer>
      </main>

      {showSettings && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setShowSettings(false)}>
          <section className="modal-card settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" onMouseDown={(event) => event.stopPropagation()}>
            <header><div><span className="modal-icon"><Icon name="settings" /></span><div><h2 id="settings-title">{t("Cài đặt phiên dịch")}</h2><p>{t("Giúp AI hiểu đúng tên riêng và thuật ngữ.")}</p></div></div><button onClick={() => setShowSettings(false)} aria-label={t("Đóng")}><Icon name="close" /></button></header>
            <label htmlFor="ui-language">{t("Ngôn ngữ giao diện")}</label>
            <select id="ui-language" className="ui-language-select" value={uiLanguage} onChange={(event) => setUiLanguage(event.target.value as UiLanguage)}>
              {(Object.keys(UI_LANGUAGES) as UiLanguage[]).map((code) => <option key={code} value={code}>{UI_LANGUAGES[code]}</option>)}
            </select>
            <label htmlFor="translation-context">{t("Từ khóa và ngữ cảnh")}</label>
            <textarea id="translation-context" name="translation-context" value={context} onChange={(event) => setContext(event.target.value)} maxLength={1000} placeholder={t("Ví dụ: Cuộc họp về phần mềm y tế. Tên sản phẩm: MedFlow. Giữ nguyên các từ API, deployment…")} />
            <div className="char-count">{context.length}/1000</div>
            <div className="text-size-setting">
              <span><strong>{t("Cỡ chữ transcript")}</strong><small>{t("Phóng to nguyên văn và bản dịch trên cả hai khung")}</small></span>
              <div>
                {TEXT_SIZES.map((size) => (
                  <button key={size} className={textSize === size ? "active" : ""} onClick={() => setTextSize(size)}>
                    {TEXT_SIZE_LABELS[size]}
                  </button>
                ))}
              </div>
            </div>
            <label className="toggle-row"><span><strong>{t("Gộp hội thoại trên mobile")}</strong><small>{t("Hiển thị hai chiều trong một luồng theo thời gian")}</small></span><input type="checkbox" checked={mobileMergedView} onChange={(event) => setMobileMergedView(event.target.checked)} /></label>
            <label className="toggle-row"><span><strong>{t("Phát giọng bản dịch")}</strong><small>{t("Đọc bản dịch sau mỗi câu hoàn chỉnh")}</small></span><input type="checkbox" checked={voiceEnabled} onChange={(event) => setVoiceEnabled(event.target.checked)} /></label>
            <footer><button className="primary-button" onClick={() => setShowSettings(false)}>{t("Lưu cài đặt")}</button></footer>
          </section>
        </div>
      )}

      {showSummary && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setShowSummary(false)}>
          <section className="modal-card summary-modal" role="dialog" aria-modal="true" aria-labelledby="summary-title" onMouseDown={(event) => event.stopPropagation()}>
            <header><div><span className="modal-icon ai"><Icon name="notes" /></span><div><h2 id="summary-title">{t("Biên bản AI")}</h2><p>{t("Tóm tắt phiên hội thoại bằng tiếng Việt.")}</p></div></div><button onClick={() => setShowSummary(false)} aria-label={t("Đóng")}><Icon name="close" /></button></header>
            <div className={`summary-content ${isSummarizing ? "loading" : ""}`}>{isSummarizing ? <><span className="summary-loader" /><p>{t("AI đang tạo biên bản…")}</p></> : <pre>{summary}</pre>}</div>
            <footer><button onClick={() => setShowSummary(false)}>{t("Đóng")}</button><button className="primary-button" onClick={() => navigator.clipboard.writeText(summary)} disabled={!summary || isSummarizing}>{t("Sao chép")}</button></footer>
          </section>
        </div>
      )}
    </div>
  );
}
