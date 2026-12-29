import { Platform } from "react-native";
import {
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  AudioModule,
  RecordingPresets,
  type AudioStatus,
} from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import * as Speech from "expo-speech";
import type { LanguageCode } from "../types";
import { wordLabel, canonicalWordEn } from "./i18n";
import { arabicLetterName, arabicPausalSpeech, isSaudiVoice } from "./saudiArabic";

/**
 * Voice recording + playback for communication words.
 *
 * - A word may have its own recorded clip (familiar voice) or fall back to TTS.
 * - The sentence bar plays each word in order, chaining clips and TTS.
 * - Clips are stored under the app's document directory so they survive and
 *   ship in a backup.
 */

const CLIP_DIR = `${FileSystem.documentDirectory}voice/`;

/**
 * On Android, stop() and speak() reach the phone's voice separately; a stop that lands after the next
 * speak() silenced that word ("man" said nothing, the next word spoke). Every speak waits for the last stop.
 */
let pendingStop: Promise<unknown> = Promise.resolve();

/**
 * Screens wait for this before redrawing after a tap: the sound is handed to the phone first,
 * so a big redraw (a long folder, the sentence strip) can never hold a word back.
 */
let sentWaiters: (() => void)[] = [];
let lastSpeechSentAt = 0;
function markSpeechSent(): void {
  lastSpeechSentAt = Date.now();
  const waiting = sentWaiters;
  sentWaiters = [];
  waiting.forEach((f) => f());
}
export function whenSpeechSent(maxWaitMs = 250): Promise<void> {
  // If speech was already handed to the engine synchronously during this tap, resolve immediately (0ms)!
  if (Date.now() - lastSpeechSentAt < 50) return Promise.resolve();
  return new Promise((resolve) => {
    sentWaiters.push(resolve);
    setTimeout(resolve, maxWaitMs);
  });
}
/** counts stops: a word asked for before the latest stop is old (a newer tap came) and is not spoken */
let stopCount = 0;
let speechActive = false;
let stopInFlight = false;
let webJustCancelledAt = 0;

export function stopPhoneSpeech(): Promise<unknown> {
  stopCount += 1;
  if (Platform.OS === "web") {
    speechActive = false;
    stopInFlight = false;
    try {
      if (typeof window !== "undefined" && window.speechSynthesis) {
        // Only cancel if actually speaking/pending — calling cancel() when idle triggers Chrome's reset lag.
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
          webJustCancelledAt = Date.now();
        }
      }
    } catch {
      /* ignore */
    }
    pendingStop = Promise.resolve();
    return pendingStop;
  }
  if (!speechActive) {
    stopInFlight = false;
    pendingStop = Promise.resolve();
    return pendingStop;
  }
  speechActive = false;
  stopInFlight = true;
  try {
    const stopP = Promise.resolve(Speech.stop()).catch(() => undefined);
    pendingStop = Promise.race([stopP, new Promise((r) => setTimeout(r, 60))]).finally(() => {
      stopInFlight = false;
    });
  } catch {
    stopInFlight = false;
    pendingStop = Promise.resolve();
  }
  return pendingStop;
}

/** Keep a strong ref to the active browser utterance so Chrome never GCs/stalls it mid-speech. */
let activeWebUtterance: SpeechSynthesisUtterance | null = null;

/** Cached browser voices, warmed up eagerly and refreshed on voiceschanged. */
let cachedWebVoices: SpeechSynthesisVoice[] = [];
export function getWebVoices(): SpeechSynthesisVoice[] {
  if (Platform.OS !== "web" || typeof window === "undefined" || !window.speechSynthesis) return [];
  if (cachedWebVoices.length === 0) {
    cachedWebVoices = window.speechSynthesis.getVoices();
    if (cachedWebVoices.length === 0 && "onvoiceschanged" in window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = () => {
        cachedWebVoices = window.speechSynthesis.getVoices();
      };
    }
  }
  return cachedWebVoices;
}
if (Platform.OS === "web" && typeof window !== "undefined" && window.speechSynthesis) {
  getWebVoices();
}

/** Speech.speak immediately when idle, or right after an in-flight stop finishes. */
export function speakAfterStop(text: string, options: Speech.SpeechOptions, webVoiceObj?: SpeechSynthesisVoice): void {
  const askedAt = stopCount;
  const runSpeak = () => {
    // 50 quick taps: only the newest word speaks, old ones never pile up in the phone's queue
    if (askedAt !== stopCount) {
      options.onStopped?.();
      return;
    }
    if (Platform.OS === "web" && typeof window !== "undefined" && window.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined") {
      try {
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        const utter = new SpeechSynthesisUtterance(text);
        if (options.language) utter.lang = options.language;
        if (typeof options.rate === "number") utter.rate = options.rate;
        if (typeof options.pitch === "number") utter.pitch = options.pitch;
        if (typeof options.volume === "number") utter.volume = options.volume;
        if (webVoiceObj) utter.voice = webVoiceObj;
        activeWebUtterance = utter;
        utter.onend = () => {
          if (activeWebUtterance === utter) activeWebUtterance = null;
          speechActive = false;
          options.onDone?.();
        };
        utter.onerror = (ev) => {
          if (activeWebUtterance === utter) activeWebUtterance = null;
          speechActive = false;
          if (ev.error === "canceled" || ev.error === "interrupted") {
            options.onStopped?.();
          } else {
            options.onError?.(new Error(ev.error || "speak failed") as never);
          }
        };
        speechActive = true;
        window.speechSynthesis.speak(utter);
        markSpeechSent();
        return;
      } catch {
        speechActive = false;
      }
    }
    const wrapped: Speech.SpeechOptions = {
      ...options,
      onDone: () => {
        speechActive = false;
        options.onDone?.();
      },
      onStopped: () => {
        speechActive = false;
        options.onStopped?.();
      },
      onError: (err) => {
        speechActive = false;
        options.onError?.(err);
      },
    };
    try {
      speechActive = true;
      Speech.speak(text, wrapped);
      markSpeechSent();
    } catch {
      speechActive = false;
      options.onError?.(new Error("speak failed") as never);
    }
  };
  if (Platform.OS === "web") {
    // On Windows Chrome, speaking on the exact same tick as cancel() can trigger a 2-3s SAPI5 stall;
    // a tiny 15ms yield ONLY after an active cancel prevents that stall while keeping idle taps 0ms synchronous!
    if (Date.now() - webJustCancelledAt < 15) {
      setTimeout(runSpeak, 15);
    } else {
      runSpeak();
    }
  } else if (!stopInFlight) {
    runSpeak();
  } else {
    void pendingStop.then(runSpeak);
  }
}
/** the recorded clip playing on the phone right now (stopped when another word is tapped) */
let currentNativeClip: ReturnType<typeof createAudioPlayer> | null = null;
/** stops the online (Arabic/Urdu) voice playing on the phone right now */
let stopOnlineClip: (() => void) | null = null;

/**
 * The phone's installed voices, asked for once (asking on every tap took up to a second on some phones).
 * An empty or failed answer is asked again next time.
 */
let voicesPromise: Promise<Speech.Voice[]> | null = null;
let cachedPhoneVoices: Speech.Voice[] | null = null;

/** On Android, Google TTS lists "-network" cloud voices ahead of "-local" offline voices (~1-3s lag). Always prefer offline local voices. */
export function pickLocalPhoneVoice(
  voices: Speech.Voice[],
  matcher: (locale: string) => boolean,
): Speech.Voice | undefined {
  const isLocal = (v: Speech.Voice) => !/network/i.test(v.identifier || "") && !/network/i.test(v.name || "");
  return (
    voices.find((v) => matcher(v.language) && isLocal(v) && /local/i.test(v.identifier || "")) ??
    voices.find((v) => matcher(v.language) && isLocal(v)) ??
    voices.find((v) => matcher(v.language))
  );
}

export function phoneVoices(): Promise<Speech.Voice[]> {
  if (!voicesPromise) {
    voicesPromise = Speech.getAvailableVoicesAsync()
      .then((v) => {
        if (v.length) cachedPhoneVoices = v;
        else voicesPromise = null;
        return v;
      })
      .catch(() => {
        voicesPromise = null;
        return [];
      });
  }
  return voicesPromise;
}

async function ensureDir() {
  try {
    const info = await FileSystem.getInfoAsync(CLIP_DIR);
    if (!info.exists) await FileSystem.makeDirectoryAsync(CLIP_DIR, { intermediates: true });
  } catch {
    /* ignore */
  }
}

// --- recording -----------------------------------------------------------

// Web MediaRecorder state
let webMediaRecorder: any = null;
let webAudioChunks: Blob[] = [];
let webStream: any = null;

// AudioModule is a native module (loosely typed); the recorder is its class instance.
let recorder: { prepareToRecordAsync: () => Promise<void>; record: () => void; stop: () => Promise<void>; uri: string | null } | null =
  null;

export async function canRecord(): Promise<boolean> {
  if (Platform.OS === "web") {
    return typeof navigator !== "undefined" && !!navigator.mediaDevices && !!navigator.mediaDevices.getUserMedia;
  }
  try {
    const res = await requestRecordingPermissionsAsync();
    return res.granted;
  } catch {
    return false;
  }
}

export async function startRecording(): Promise<boolean> {
  if (Platform.OS === "web") {
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        console.warn("[audio] MediaDevices.getUserMedia not supported on this browser.");
        return false;
      }
      if (webStream) {
        try {
          webStream.getTracks().forEach((track: any) => track.stop());
        } catch {}
        webStream = null;
      }
      webStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      webAudioChunks = [];
      let mime = "";
      if (typeof MediaRecorder !== "undefined") {
        if (MediaRecorder.isTypeSupported("audio/webm;codecs=opus")) mime = "audio/webm;codecs=opus";
        else if (MediaRecorder.isTypeSupported("audio/webm")) mime = "audio/webm";
        else if (MediaRecorder.isTypeSupported("audio/mp4")) mime = "audio/mp4";
        else if (MediaRecorder.isTypeSupported("audio/ogg")) mime = "audio/ogg";
      }
      webMediaRecorder = mime ? new MediaRecorder(webStream, { mimeType: mime }) : new MediaRecorder(webStream);
      webMediaRecorder.ondataavailable = (e: any) => {
        if (e.data && e.data.size > 0) {
          webAudioChunks.push(e.data);
        }
      };
      webMediaRecorder.start(100);
      return true;
    } catch (err) {
      console.warn("Web audio recording start failed:", err);
      return false;
    }
  }

  if (!(await canRecord())) return false;
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    const Ctor = (AudioModule as { AudioRecorder: new (o: unknown) => NonNullable<typeof recorder> }).AudioRecorder;
    const rec = new Ctor(RecordingPresets.HIGH_QUALITY);
    await rec.prepareToRecordAsync();
    rec.record();
    recorder = rec;
    return true;
  } catch {
    recorder = null;
    return false;
  }
}

/** Stop recording and return the temporary file uri as-is (for transcription). */
export async function stopRecordingTemp(): Promise<string | null> {
  if (Platform.OS === "web") {
    if (!webMediaRecorder) return null;
    return new Promise((resolve) => {
      const finish = () => {
        try {
          if (webStream) {
            webStream.getTracks().forEach((track: any) => track.stop());
            webStream = null;
          }
          if (webAudioChunks.length === 0) {
            webMediaRecorder = null;
            resolve(null);
            return;
          }
          const mime = webMediaRecorder?.mimeType || "audio/webm";
          const blob = new Blob(webAudioChunks, { type: mime });
          webMediaRecorder = null;
          webAudioChunks = [];
          const reader = new FileReader();
          reader.onloadend = () => {
            resolve(reader.result as string);
          };
          reader.onerror = () => {
            resolve(URL.createObjectURL(blob));
          };
          reader.readAsDataURL(blob);
        } catch {
          webMediaRecorder = null;
          resolve(null);
        }
      };

      if (webMediaRecorder.state === "recording") {
        webMediaRecorder.onstop = finish;
        try {
          webMediaRecorder.requestData();
          webMediaRecorder.stop();
        } catch {
          finish();
        }
      } else {
        finish();
      }
    });
  }

  const rec = recorder;
  if (!rec) return null;
  try {
    await rec.stop();
    recorder = null;
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    return rec.uri ?? null;
  } catch {
    recorder = null;
    return null;
  }
}

/** Stop recording and move the clip into permanent storage. Returns its uri. */
export async function stopRecording(wordId: string): Promise<string | null> {
  if (Platform.OS === "web") {
    if (!webMediaRecorder) return null;
    return new Promise((resolve) => {
      const finish = () => {
        try {
          if (webStream) {
            webStream.getTracks().forEach((track: any) => track.stop());
            webStream = null;
          }
          if (webAudioChunks.length === 0) {
            webMediaRecorder = null;
            resolve(null);
            return;
          }
          const mime = webMediaRecorder?.mimeType || "audio/webm";
          const blob = new Blob(webAudioChunks, { type: mime });
          webMediaRecorder = null;
          webAudioChunks = [];
          const reader = new FileReader();
          reader.onloadend = () => {
            resolve(reader.result as string);
          };
          reader.onerror = () => {
            resolve(URL.createObjectURL(blob));
          };
          reader.readAsDataURL(blob);
        } catch {
          webMediaRecorder = null;
          resolve(null);
        }
      };

      if (webMediaRecorder.state === "recording") {
        webMediaRecorder.onstop = finish;
        try {
          webMediaRecorder.requestData();
          webMediaRecorder.stop();
        } catch {
          finish();
        }
      } else {
        finish();
      }
    });
  }

  const rec = recorder;
  if (!rec) return null;
  try {
    await rec.stop();
    const tmp = rec.uri;
    recorder = null;
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (!tmp) return null;
    await ensureDir();
    const dest = `${CLIP_DIR}${wordId}.m4a`;
    try {
      await FileSystem.deleteAsync(dest, { idempotent: true });
    } catch {
      /* ignore */
    }
    await FileSystem.moveAsync({ from: tmp, to: dest });
    return dest;
  } catch {
    recorder = null;
    return null;
  }
}

export async function deleteClip(uri?: string) {
  if (!uri) return;
  if (Platform.OS === "web" && uri.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    /* ignore */
  }
}

let currentPlayingWebAudio: any = null;
let sentencePlaybackId = 0;
let cancelOnlineWebSpeech: (() => void) | undefined;

// Speaking speed for spoken audio clips (online Arabic/Urdu voice). 1 = normal (Settings "Normal" = 0.9).
let ttsPlaybackRate = 1;
export function setSpeechSpeed(rate: number): void {
  ttsPlaybackRate = Math.max(0.5, Math.min(2, (rate || 0.9) / 0.9));
}

function playClip(uri: string, rate = 1): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };

    if (Platform.OS === "web") {
      try {
        if (currentPlayingWebAudio) {
          try {
            currentPlayingWebAudio.pause();
            currentPlayingWebAudio.currentTime = 0;
          } catch {
            /* ignore */
          }
          currentPlayingWebAudio = null;
        }
        const audio = new Audio(uri);
        audio.playbackRate = rate;
        currentPlayingWebAudio = audio;
        const cleanupWeb = () => {
          clearTimeout(webTimer);
          audio.onended = null;
          audio.onerror = null;
          if (currentPlayingWebAudio === audio) currentPlayingWebAudio = null;
          try {
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
          } catch {
            /* ignore */
          }
          finish();
        };
        const webTimer = setTimeout(cleanupWeb, 6000);
        audio.onended = cleanupWeb;
        audio.onerror = cleanupWeb;
        audio.play().catch(cleanupWeb);
        markSpeechSent();
        return;
      } catch {
        finish();
        return;
      }
    }

    if (currentNativeClip) {
      try {
        currentNativeClip.pause();
        currentNativeClip.remove();
      } catch {
        /* ignore */
      }
      currentNativeClip = null;
    }
    const player = createAudioPlayer(uri);
    currentNativeClip = player;
    let sub: { remove?: () => void } | null = null;
    const cleanupNative = () => {
      clearTimeout(nativeTimer);
      sub?.remove?.();
      sub = null;
      if (currentNativeClip === player) currentNativeClip = null;
      try {
        player.pause();
        player.remove();
      } catch {
        /* ignore */
      }
      finish();
    };
    const nativeTimer = setTimeout(cleanupNative, 6000);
    try {
      if (rate !== 1) (player as unknown as { setPlaybackRate?: (r: number) => void }).setPlaybackRate?.(rate);
    } catch {
      /* speed is a nicety */
    }
    sub = player.addListener("playbackStatusUpdate", (s: AudioStatus) => {
      if (s.didJustFinish) {
        cleanupNative();
      }
    });
    try {
      player.play();
      markSpeechSent();
    } catch {
      cleanupNative();
    }
  });
}

const TTS_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
  Referer: "https://translate.google.com/",
  Accept: "*/*",
};

function ttsCacheName(text: string, langCode: string): string {
  let h = 5381;
  const s = `${langCode}:${text}`;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `tts_${langCode}_${h.toString(36)}_${s.length}.mp3`;
}

/** Native only: the spoken clip as a local file (downloaded once, then reused), or null. */
async function downloadNativeTts(text: string, langCode: string, url: string): Promise<string | null> {
  try {
    const dir = FileSystem.cacheDirectory;
    if (!dir) return null;
    const fileUri = `${dir}${ttsCacheName(text, langCode)}`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (info.exists && (info as { size?: number }).size && (info as { size: number }).size > 500) return fileUri;
    const res = await FileSystem.downloadAsync(url, fileUri, { headers: TTS_HEADERS });
    const after = await FileSystem.getInfoAsync(fileUri);
    const size = (after as { size?: number }).size ?? 0;
    if (res.status !== 200 || size <= 500) {
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
      return null;
    }
    return fileUri;
  } catch {
    return null;
  }
}

// Native only: resolves true once the clip really played, false if it never started
// (no internet, blocked, bad URL) so the caller can use another voice instead of staying silent.
function playNativeClipChecked(uri: string, rate = 1): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let started = false;
    let player: ReturnType<typeof createAudioPlayer> | null = null;
    let sub: { remove?: () => void } | null = null;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (stopOnlineClip === stopMe) stopOnlineClip = null;
      clearTimeout(startTimer);
      clearTimeout(endTimer);
      sub?.remove?.();
      try {
        player?.remove();
      } catch {
        /* ignore */
      }
      resolve(ok);
    };
    const startTimer = setTimeout(() => {
      if (!started) done(false);
    }, 1500);
    const endTimer = setTimeout(() => done(started), 10000);
    // a newer tap stops this voice at once, so quick taps never talk over each other
    const stopMe = () => done(true);
    stopOnlineClip = stopMe;
    try {
      player = createAudioPlayer({
        uri,
        ...(/^https?:/.test(uri) ? { headers: TTS_HEADERS } : {}),
      } as never);
      try {
        if (rate !== 1) (player as unknown as { setPlaybackRate?: (r: number) => void }).setPlaybackRate?.(rate);
      } catch {
        /* speed is a nicety */
      }
      sub = player.addListener("playbackStatusUpdate", (s: AudioStatus) => {
        if (s.playing || (s.currentTime ?? 0) > 0) started = true;
        if (s.didJustFinish) done(true);
      });
      player.play();
      markSpeechSent();
    } catch {
      done(false);
    }
  });
}

const TTS_AUDIO_CACHE_LIMIT = 30;
const ttsAudioInstanceCache = new Map<string, HTMLAudioElement>();

function setTtsAudioCache(key: string, audio: HTMLAudioElement): void {
  if (ttsAudioInstanceCache.has(key)) {
    ttsAudioInstanceCache.delete(key);
  }
  ttsAudioInstanceCache.set(key, audio);
  while (ttsAudioInstanceCache.size > TTS_AUDIO_CACHE_LIMIT) {
    const oldestKey = ttsAudioInstanceCache.keys().next().value;
    if (!oldestKey) break;
    const old = ttsAudioInstanceCache.get(oldestKey);
    ttsAudioInstanceCache.delete(oldestKey);
    if (old && old !== currentPlayingWebAudio) {
      try {
        old.pause();
        old.removeAttribute("src");
        old.load();
      } catch {
        /* ignore */
      }
    }
  }
}

type WebTtsKind = "origin" | "backend" | "direct";
let preferredWebTtsKind: WebTtsKind | null = null;

function getWebTtsSources(cleanText: string, langCode: "ar" | "ur" | "de" | "fr" | "es" | "en"): { kind: WebTtsKind; url: string }[] {
  const tl = onlineVoiceFor(cleanText, langCode);
  const q = encodeURIComponent(cleanText);
  const origin = typeof window !== "undefined" && window.location?.origin ? window.location.origin : "http://localhost:8081";
  const isExpoDev = /^https?:\/\/(localhost|127\.0\.0\.1):8081$/i.test(origin);
  const backendUrl = (process.env.EXPO_PUBLIC_BACKEND_URL || "http://localhost:4000").replace(/\/$/, "");
  const all: { kind: WebTtsKind; url: string }[] = [
    ...(!isExpoDev ? [{ kind: "origin" as const, url: `${origin}/api/tts?q=${q}&tl=${tl}` }] : []),
    { kind: "backend" as const, url: `${backendUrl}/api/tts?q=${q}&tl=${tl}` },
    { kind: "direct" as const, url: `https://translate.google.com/translate_tts?ie=UTF-8&q=${q}&tl=${tl}&client=gtx` },
  ];
  const seen = new Set<string>();
  const deduped = all.filter((s) => {
    if (seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  });
  if (preferredWebTtsKind) {
    deduped.sort((a, b) => (a.kind === preferredWebTtsKind ? -1 : b.kind === preferredWebTtsKind ? 1 : 0));
  }
  return deduped;
}

export function preloadTTS(text: string, langCode: "ar" | "ur" | "de" | "fr" | "es" | "en" = "ar"): void {
  if (Platform.OS !== "web" || !text?.trim()) return;
  const cleanText = text.trim();
  const cacheKey = `${langCode}:${cleanText}`;
  if (ttsAudioInstanceCache.has(cacheKey)) return;
  try {
    const first = getWebTtsSources(cleanText, langCode)[0];
    if (!first) return;
    const audio = new Audio(first.url);
    audio.preload = "auto"; // start loading now, not on the tap
    setTtsAudioCache(cacheKey, audio);
  } catch {
    /* ignore */
  }
}

export function playOnlineTTS(text: string, langCode: "ar" | "ur" | "de" | "fr" | "es" | "en"): Promise<boolean> {
  const cleanText = (text || "").trim();
  if (!cleanText) return Promise.resolve(false);

  return new Promise((resolve) => {
    try {
      stopCurrentSpeech();

      const directUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(cleanText)}&tl=${onlineVoiceFor(cleanText, langCode)}&client=gtx`;

      if (Platform.OS === "web") {
        const sources = getWebTtsSources(cleanText, langCode);
        const cacheKey = `${langCode}:${cleanText}`;
        let cleanup = () => {};
        const finish = (handled: boolean) => {
          cleanup();
          cancelOnlineWebSpeech = undefined;
          resolve(handled);
        };
        cancelOnlineWebSpeech = () => finish(true);

        const playSource = (index: number) => {
          const src = sources[index];
          if (!src) {
            finish(false);
            return;
          }
          let audio: HTMLAudioElement;
          try {
            const cached = index === 0 ? ttsAudioInstanceCache.get(cacheKey) : undefined;
            audio = cached || new Audio(src.url);
            audio.currentTime = 0;
            audio.playbackRate = ttsPlaybackRate;
          } catch {
            playSource(index + 1);
            return;
          }

          currentPlayingWebAudio = audio;
          let active = true;
          let started = false;
          const fail = () => {
            if (!active) return;
            cleanup();
            if (started) {
              finish(true);
            } else {
              if (index === 0) ttsAudioInstanceCache.delete(cacheKey);
              playSource(index + 1);
            }
          };
          const timer = setTimeout(fail, 1800);
          cleanup = () => {
            if (!active) return;
            active = false;
            clearTimeout(timer);
            audio.onplaying = audio.onended = audio.onerror = null;
            audio.pause();
            if (currentPlayingWebAudio === audio) currentPlayingWebAudio = null;
          };
          audio.onplaying = () => {
            started = true;
            preferredWebTtsKind = src.kind;
            setTtsAudioCache(cacheKey, audio);
            clearTimeout(timer);
          };
          audio.onended = () => finish(true);
          audio.onerror = fail;
          try {
            audio.play().catch(fail);
            markSpeechSent();
          } catch {
            fail();
          }
        };
        playSource(0);
        return;
      }

      // On the phone there is no localhost proxy: go straight to the online voice,
      // and report a failure so the caller falls back to the phone's own Arabic voice.
      // Fetch it the way the localhost proxy does (browser headers + Referer, which Google needs),
      // keep it in the phone's cache (instant and offline next time), then play the local file.
      // a slow or missing internet must not leave the word silent: after 2.5 s the phone's own voice speaks it
      const slow = new Promise<null>((r) => setTimeout(() => r(null), 2500));
      Promise.race([downloadNativeTts(cleanText, langCode, directUrl), slow])
        .then((localUri) => (localUri ? playNativeClipChecked(localUri, ttsPlaybackRate) : false))
        .then(resolve)
        .catch(() => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

/**
 * How Urdu numbers 0–100 are spoken, written in Hindi letters so the clear Hindi voice reads them.
 * The words are the Urdu ones (sifr, ek, do … chhe … sau), only the spelling is Devanagari.
 */
const URDU_NUMBER_SPEECH: string[] = [
  "सिफ़र", "एक", "दो", "तीन", "चार", "पाँच", "छे", "सात", "आठ", "नौ",
  "दस", "ग्यारह", "बारह", "तेरह", "चौदह", "पंद्रह", "सोलह", "सत्रह", "अठारह", "उन्नीस",
  "बीस", "इक्कीस", "बाईस", "तेईस", "चौबीस", "पच्चीस", "छब्बीस", "सत्ताईस", "अट्ठाईस", "उनतीस",
  "तीस", "इकतीस", "बत्तीस", "तैंतीस", "चौंतीस", "पैंतीस", "छत्तीस", "सैंतीस", "अड़तीस", "उनतालीस",
  "चालीस", "इकतालीस", "बयालीस", "तैंतालीस", "चवालीस", "पैंतालीस", "छियालीस", "सैंतालीस", "अड़तालीस", "उनचास",
  "पचास", "इक्यावन", "बावन", "तिरेपन", "चौवन", "पचपन", "छप्पन", "सत्तावन", "अट्ठावन", "उनसठ",
  "साठ", "इकसठ", "बासठ", "तिरेसठ", "चौंसठ", "पैंसठ", "छियासठ", "सड़सठ", "अड़सठ", "उनहत्तर",
  "सत्तर", "इकहत्तर", "बहत्तर", "तिहत्तर", "चौहत्तर", "पचहत्तर", "छिहत्तर", "सतहत्तर", "अठहत्तर", "उन्यासी",
  "अस्सी", "इक्यासी", "बयासी", "तिरासी", "चौरासी", "पचासी", "छियासी", "सत्तासी", "अट्ठासी", "नवासी",
  "नब्बे", "इक्यानवे", "बानवे", "तिरानवे", "चौरानवे", "पचानवे", "छियानवे", "सत्तानवे", "अट्ठानवे", "निन्यानवे",
  "सौ",
];

/** Text written in Hindi letters (the Urdu numbers above) is read by the clear Hindi voice. */
function onlineVoiceFor(text: string, langCode: string): string {
  return langCode === "ur" && /[ऀ-ॿ]/.test(text) ? "hi" : langCode;
}

export function isPakistaniUrduVoice(locale: string): boolean {
  return locale.toLowerCase().replace("_", "-") === "ur-pk";
}

export function isUsEnglishVoice(locale: string): boolean {
  return locale.toLowerCase().replace("_", "-") === "en-us";
}

const ENGLISH_LETTER_SPEECH: Record<string, string> = {
  A: "ay", B: "bee", C: "see", D: "dee", E: "ee", F: "eff", G: "jee", H: "aitch", I: "eye", J: "jay",
  K: "kay", L: "ell", M: "em", N: "en", O: "oh", P: "pee", Q: "cue", R: "are", S: "ess", T: "tee",
  U: "you", V: "vee", W: "double you", X: "ex", Y: "why", Z: "zee",
};

const GERMAN_LETTER_SPEECH: Record<string, string> = {
  A: "A", B: "Be", C: "Ce", D: "De", E: "E", F: "Ef", G: "Ge", H: "Ha", I: "I", J: "Jot",
  K: "Ka", L: "El", M: "Em", N: "En", O: "O", P: "Pe", Q: "Qu", R: "Er", S: "Es", T: "Te",
  U: "U", V: "Vau", W: "We", X: "Ix", Y: "Ypsilon", Z: "Zet", Ä: "Ä", Ö: "Ö", Ü: "Ü", ß: "Eszett",
};

const FRENCH_LETTER_SPEECH: Record<string, string> = {
  A: "a", B: "bé", C: "cé", D: "dé", E: "e", F: "effe", G: "gé", H: "ache", I: "i", J: "ji",
  K: "ka", L: "elle", M: "emme", N: "enne", O: "o", P: "pé", Q: "cu", R: "erre", S: "esse", T: "té",
  U: "u", V: "vé", W: "double vé", X: "ixe", Y: "i grec", Z: "zède",
};

const SPANISH_LETTER_SPEECH: Record<string, string> = {
  A: "a", B: "be", C: "ce", D: "de", E: "e", F: "efe", G: "ge", H: "hache", I: "i", J: "jota",
  K: "ka", L: "ele", M: "eme", N: "ene", Ñ: "eñe", O: "o", P: "pe", Q: "cu", R: "erre", S: "ese",
  T: "te", U: "u", V: "uve", W: "uve doble", X: "equis", Y: "ye", Z: "zeta",
};

const urduLetterNames: Readonly<Record<string, string>> = {
  ا: "اَلِف", ب: "بے", پ: "پے", ت: "تے", ٹ: "ٹے", ث: "ثے",
  ج: "جِیم", چ: "چے", ح: "بَڑی حے", خ: "خے", د: "دَال", ڈ: "ڈَال",
  ذ: "ذَال", ر: "رے", ڑ: "ڑے", ز: "زے", ژ: "ژے", س: "سِین",
  ش: "شِین", ص: "صَاد", ض: "ضَاد", ط: "طوئے", ظ: "ظوئے", ع: "عَین",
  غ: "غَین", ف: "فے", ق: "قَاف", ک: "کَاف", گ: "گَاف", ل: "لَام",
  م: "مِیم", ن: "نُون", ں: "نُون غُنّہ", و: "وَاؤ", ہ: "چھوٹی ہے",
  ھ: "دو چَشمی ہے", ء: "ہَمزہ", ی: "چھوٹی یے", ے: "بَڑی یے",
};

export function parseAlphaNumSpeech(
  raw: string,
  emoji?: string
): { text: string; targetLang?: "ar-SA" | "ur-PK" | "de-DE" | "fr-FR" | "es-ES" | "en-US"; urduAlphabet?: boolean } {
  const original = (raw || "").trim();
  const s = original.replace(/\.$/, "");
  const emojiLang: "ar-SA" | "ur-PK" | "de-DE" | "fr-FR" | "es-ES" | "en-US" | undefined =
    emoji === "🇩🇪"
      ? "de-DE"
      : emoji === "🇫🇷"
      ? "fr-FR"
      : emoji === "🇪🇸"
      ? "es-ES"
      : emoji === "🇸🇦"
      ? "ar-SA"
      : emoji === "🇵🇰"
      ? "ur-PK"
      : emoji === "🔠" || emoji === "🔡" || emoji === "🔢"
      ? "en-US"
      : undefined;

  // 1. Arabic format: "ا - ألف (Alif)" or "٠ - صفر (0 - Zero)" or legacy "٠ (0) - صفر (Sifr)" / "ا (Alif)"
  const arDashMatch = s.match(/^([\u0621-\u064A\u0660-\u0669\u0679-\u06D3\u06F0-\u06F9]+)\s*-\s*([\u0600-\u06FF\s]+)\s*\([^)]+\)$/);
  if (arDashMatch) {
    const targetLang = emojiLang === "ur-PK" ? "ur-PK" : "ar-SA";
    // Urdu numbers: the online Urdu voice mumbles short single words ("ایک", "دو", "نو").
    // Urdu and Hindi count with the same spoken words, and the Hindi voice says them clearly,
    // so the number is spoken from its Hindi spelling (playOnlineTTS picks the Hindi voice for it).
    if (targetLang === "ur-PK" && /^[۰-۹]+$/.test(arDashMatch[1])) {
      const n = Number(arDashMatch[1].replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)));
      const spoken = URDU_NUMBER_SPEECH[n];
      if (spoken) return { text: spoken, targetLang };
    }
    const urduName = targetLang === "ur-PK" ? urduLetterNames[arDashMatch[1]] : undefined;
    if (urduName) return { text: urduName, targetLang, urduAlphabet: true };
    const letterName = targetLang === "ar-SA" ? arabicLetterName(arDashMatch[1]) : undefined;
    return { text: letterName ?? arDashMatch[2].trim(), targetLang };
  }
  const arLegacyNum = s.match(/^[\u0660-\u0669]+\s*\([^)]+\)\s*-\s*([^\s(]+)/);
  if (arLegacyNum) {
    return { text: arLegacyNum[1].trim(), targetLang: "ar-SA" };
  }
  const arLegacyLet = s.match(/^([\u0621-\u064A\u0679-\u06D3])\s*\(([^)]+)\)$/);
  if (arLegacyLet) {
    const targetLang = emojiLang === "ur-PK" ? "ur-PK" : "ar-SA";
    const urduName = targetLang === "ur-PK" ? urduLetterNames[arLegacyLet[1]] : undefined;
    if (urduName) return { text: urduName, targetLang, urduAlphabet: true };
    const letterName = targetLang === "ar-SA" ? arabicLetterName(arLegacyLet[1]) : undefined;
    return { text: letterName ?? arLegacyLet[1], targetLang };
  }

  // 2. Foreign Numeral format: "0 - null (Zero)", "0 - zéro (Zero)", "0 - cero (Zero)"
  const numDashMatch = s.match(/^\d+\s*-\s*([^()]+?)\s*(?:\([^)]+\))?$/);
  if (numDashMatch) {
    const word = numDashMatch[1].trim();
    const low = word.toLowerCase();
    const detectedLang =
      emojiLang ||
      (["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn"].includes(low)
        ? "de-DE"
        : ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix"].includes(low)
        ? "fr-FR"
        : ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"].includes(low)
        ? "es-ES"
        : "en-US");
    return { text: word, targetLang: detectedLang };
  }

  // 3. English Numeral format: "0 (Zero)", "20 (Twenty)"
  const enNumParen = s.match(/^\d+\s*\(([^)]+)\)$/);
  if (enNumParen) {
    return { text: enNumParen[1].trim(), targetLang: "en-US" };
  }

  // 4. Foreign Alphabet format: "A - aa (Ay)", "B - bé (Bee)", "C - ce (See)", "W - uve doble (Dabalyoo)"
  const letDashMatch = s.match(/^([a-zA-Z\u00C0-\u017F])\s*-\s*([^()]+)\s*\(([^)]+)\)$/);
  if (letDashMatch) {
    const ch = letDashMatch[1].trim();
    const nativePron = letDashMatch[2].trim();
    const lowPron = nativePron.toLowerCase();
    const detectedLang =
      emojiLang ||
      (["aa", "bee", "tsee", "dee", "ee", "gee", "haa", "yot", "kaa", "koo", "oo", "pee", "tee", "fow", "vee", "üpsilon", "tset", "ä", "ö", "ü", "ess-tset"].includes(lowPron)
        ? "de-DE"
        : ["bé", "cé", "dé", "èf", "jé", "ash", "jee", "èl", "èm", "èn", "pé", "ku", "èr", "ès", "té", "vé", "doobl-vé", "ee-grek", "zèd"].includes(lowPron)
        ? "fr-FR"
        : ["be", "ce", "de", "efe", "ge", "hache", "jota", "ele", "eme", "ene", "eñe", "pe", "cu", "erre", "ese", "te", "uve", "uve doble", "equis", "ye", "zeta"].includes(lowPron)
        ? "es-ES"
        : "en-US");
    if (detectedLang === "de-DE") {
      return { text: GERMAN_LETTER_SPEECH[ch] || nativePron, targetLang: "de-DE" };
    }
    if (detectedLang === "fr-FR") {
      return { text: FRENCH_LETTER_SPEECH[ch] || nativePron, targetLang: "fr-FR" };
    }
    if (detectedLang === "es-ES") {
      return { text: SPANISH_LETTER_SPEECH[ch] || nativePron, targetLang: "es-ES" };
    }
    return { text: ch, targetLang: detectedLang };
  }

  // 5. Single letter with parentheses: "A (Ay)", "a (Ay)", "à (a grave)"
  const letterMatch = s.match(/^([a-zA-Z\u00C0-\u017F])\s*\(([^)]+)\)$/);
  if (letterMatch) {
    const ch = letterMatch[1];
    if (emojiLang === "fr-FR") return { text: FRENCH_LETTER_SPEECH[ch.toUpperCase()] || ch, targetLang: "fr-FR" };
    if (emojiLang === "de-DE") return { text: GERMAN_LETTER_SPEECH[ch.toUpperCase()] || ch, targetLang: "de-DE" };
    if (emojiLang === "es-ES") return { text: SPANISH_LETTER_SPEECH[ch.toUpperCase()] || ch, targetLang: "es-ES" };
    return { text: ENGLISH_LETTER_SPEECH[ch.toUpperCase()] || ch, targetLang: "en-US" };
  }

  // 6. Plain single English alphabet tile ("A".."Z" or "a".."z" with alphabet emoji)
  if (/^[a-zA-Z]$/.test(s) && emojiLang === "en-US") {
    return { text: ENGLISH_LETTER_SPEECH[s.toUpperCase()] || s, targetLang: "en-US" };
  }

  return { text: original, targetLang: emojiLang };
}

/** What is really said for a tile, in which language (shared by speaking and by the voice prefetch). */
function prepareSpeech(text: string, lang: LanguageCode, emoji?: string) {
  const parsed = parseAlphaNumSpeech(text, emoji);
  let textToSpeak = parsed.text;

  // Only translate general board words when NOT speaking a language-specific Alphabet/Numeral card
  if (!parsed.targetLang) {
    if (lang === "ar-SA" && !/[\u0600-\u06FF]/.test(textToSpeak)) {
      textToSpeak = wordLabel(textToSpeak, "ar-SA") || textToSpeak;
    } else if (lang === "ur-PK" && !/[\u0600-\u06FF]/.test(textToSpeak)) {
      textToSpeak = wordLabel(textToSpeak, "ur-PK") || textToSpeak;
    } else if (lang === "en-US" && /[\u0600-\u06FF]/.test(textToSpeak)) {
      textToSpeak = canonicalWordEn(textToSpeak) || textToSpeak;
    }
  }

  const hasArabicScript = /[\u0600-\u06FF]/.test(textToSpeak);
  const speechLang: string =
    parsed.targetLang ||
    (lang === "ur-PK" ? "ur-PK" : lang === "ar-SA" || hasArabicScript ? "ar-SA" : "en-US");

  if (speechLang === "ar-SA") textToSpeak = arabicPausalSpeech(textToSpeak);
  const useUrduVoice = speechLang === "ur-PK" && onlineVoiceFor(textToSpeak, "ur") === "ur";
  const preferredVoice = speechLang === "ar-SA"
    ? isSaudiVoice
    : useUrduVoice
      ? isPakistaniUrduVoice
      : speechLang === "en-US" ? isUsEnglishVoice : undefined;
  return { parsed, textToSpeak, speechLang, useUrduVoice, preferredVoice };
}

/** Wakes the phone's speech engine and reads its voice list, so the first tap speaks at once. */
export function warmUpSpeech(lang: LanguageCode): void {
  if (Platform.OS === "web") return;
  void phoneVoices();
  try {
    speakAfterStop(" ", { language: lang, volume: 0 });
  } catch {
    /* only a head start */
  }
}

/** Loads one sentence of the online voice ahead of time, so playOnlineTTS finds it ready (no download on the spot). */
export async function prefetchOnlineVoice(text: string, langCode: "ar" | "ur"): Promise<void> {
  const clean = (text || "").trim();
  if (!clean) return;
  if (Platform.OS === "web") {
    preloadTTS(clean, langCode);
    return;
  }
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(clean)}&tl=${onlineVoiceFor(clean, langCode)}&client=gtx`;
  await downloadNativeTts(clean, langCode, url);
}

/**
 * Arabic / Urdu words without a voice on the phone are spoken by the online voice.
 * Downloading the words on screen ahead of time makes the tap instant (and works offline later).
 */
export async function prefetchWordVoices(texts: string[], lang: LanguageCode): Promise<void> {
  if (lang !== "ar-SA" && lang !== "ur-PK") return;
  if (Platform.OS === "web") {
    // Cap web audio preloading to 12 visible words so browser MediaPlayer slots are never exhausted.
    const webVoices = typeof window !== "undefined" && window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    for (const text of texts.slice(0, 12)) {
      const { textToSpeak, speechLang } = prepareSpeech(text, lang);
      const prefix = speechLang.split("-")[0].toLowerCase();
      if (!textToSpeak || (prefix !== "ar" && prefix !== "ur")) continue;
      if (webVoices.some((v) => (v.lang || "").toLowerCase().startsWith(prefix))) continue;
      preloadTTS(textToSpeak.trim(), prefix as "ar" | "ur");
    }
    return;
  }
  const voices = await phoneVoices();
  for (const text of texts.slice(0, 60)) {
    const { textToSpeak, speechLang, preferredVoice } = prepareSpeech(text, lang);
    const prefix = speechLang.split("-")[0].toLowerCase();
    if (!textToSpeak || (prefix !== "ar" && prefix !== "ur")) continue;
    if (preferredVoice && voices.some((v) => preferredVoice(v.language))) continue; // the phone speaks it itself
    const clean = textToSpeak.trim();
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(clean)}&tl=${onlineVoiceFor(clean, prefix)}&client=gtx`;
    await downloadNativeTts(clean, prefix, url);
  }
}

async function speakWord(
  text: string,
  lang: LanguageCode,
  rate: number,
  voiceType: import("../types").VoiceType = "boy",
  emoji?: string
): Promise<void> {
  const prep = prepareSpeech(text, lang, emoji);
  const { parsed, speechLang, useUrduVoice, preferredVoice } = prep;
  let textToSpeak = prep.textToSpeak;
  if (!textToSpeak) return;
  const playbackId = sentencePlaybackId;
  setSpeechSpeed(rate);

  const profile = {
    boy: { pitch: 1.25, rateMultiplier: 1.0 },
    girl: { pitch: 1.38, rateMultiplier: 1.0 },
    woman: { pitch: 1.08, rateMultiplier: 0.96 },
    man: { pitch: 0.82, rateMultiplier: 0.92 },
  }[voiceType] || { pitch: 1.25, rateMultiplier: 1.0 };

  const finalRate = Math.max(0.5, Math.min(1.5, useUrduVoice ? rate : rate * profile.rateMultiplier));
  const pitch = useUrduVoice ? 1 : profile.pitch;

  // Check if a genuine system voice for the target language is installed on this device/browser
  let nativeVoiceFound = false;
  let chosenVoice: string | undefined;
  let chosenWebVoice: SpeechSynthesisVoice | undefined;
  const langPrefix = speechLang.split("-")[0].toLowerCase();

  if (Platform.OS === "web" && typeof window !== "undefined" && window.speechSynthesis) {
    try {
      const voices = getWebVoices();
      if (voices.length > 0) {
        const matchesLang = (v: SpeechSynthesisVoice) => {
          const l = (v.lang || "").toLowerCase();
          if (useUrduVoice) return l === "ur" || l.startsWith("ur-") || l.startsWith("ur_");
          if (langPrefix === "ur") return l.startsWith("ur") || l.startsWith("hi");
          return l.startsWith(langPrefix);
        };
        // Prefer localService === true (instant 0ms offline OS voice); never force a slow remote cloud voice.
        const match =
          voices.find((v) => v.localService && preferredVoice?.(v.lang)) ??
          voices.find((v) => v.localService && matchesLang(v));
        if (match) {
          nativeVoiceFound = true;
          chosenWebVoice = match;
          chosenVoice = match.voiceURI || match.name;
        } else if (voices.some((v) => preferredVoice?.(v.lang) || matchesLang(v))) {
          nativeVoiceFound = true;
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (preferredVoice && Platform.OS !== "web") {
    // On Android, passing an explicit `voice` identifier for en-US triggers `tts.setVoice()` on every tap,
    // which reloads Google TTS (~2-3s delay on Xiaomi/Samsung/Android). Using the default warm en-US voice is instant (<20ms)!
    if (Platform.OS === "android" && speechLang === "en-US") {
      chosenVoice = undefined;
      nativeVoiceFound = true;
    } else {
      const voices = cachedPhoneVoices ?? (await phoneVoices());
      if (playbackId !== sentencePlaybackId) return;
      chosenVoice = pickLocalPhoneVoice(voices, preferredVoice)?.identifier;
      nativeVoiceFound = Boolean(chosenVoice);
    }
  }

  // For Arabic, Urdu, German, French, or Spanish:
  // If a local instant OS voice exists on Web, use it immediately; otherwise play online TTS audio stream.
  const isNonEnglishTarget = ["ar", "ur", "de", "fr", "es"].includes(langPrefix);
  const hasInstantLocalWebVoice = Platform.OS === "web" && Boolean(chosenWebVoice?.localService);
  if (isNonEnglishTarget && !hasInstantLocalWebVoice && (!nativeVoiceFound || (parsed.targetLang && !preferredVoice))) {
    const ok = await playOnlineTTS(textToSpeak, langPrefix as "ar" | "ur" | "de" | "fr" | "es");
    if (ok || playbackId !== sentencePlaybackId) return;

    return new Promise((resolve) => {
      try {
        speakAfterStop(textToSpeak, {
          language: speechLang,
          voice: chosenVoice,
          rate: finalRate,
          pitch,
          onDone: () => resolve(),
          onError: () => resolve(),
          onStopped: () => resolve(),
        }, chosenWebVoice);
      } catch {
        resolve();
      }
    });
  }

  // Native speech engine execution with error fallback
  return new Promise((resolve) => {
    let resolved = false;
    const finish = () => {
      if (!resolved) {
        resolved = true;
        resolve();
      }
    };
    const timer = setTimeout(finish, Math.max(5000, textToSpeak.length * 150 / finalRate + 3000));

    try {
      speakAfterStop(textToSpeak, {
        language: speechLang,
        voice: chosenVoice,
        rate: finalRate,
        pitch,
        onDone: () => {
          clearTimeout(timer);
          finish();
        },
        onStopped: () => {
          clearTimeout(timer);
          finish();
        },
        onError: () => {
          clearTimeout(timer);
          if (isNonEnglishTarget) {
            playOnlineTTS(textToSpeak, langPrefix as "ar" | "ur" | "de" | "fr" | "es")
              .then(() => finish())
              .catch(() => finish());
          } else {
            finish();
          }
        },
      }, chosenWebVoice);
    } catch {
      clearTimeout(timer);
      if (isNonEnglishTarget) {
        void playOnlineTTS(textToSpeak, langPrefix as "ar" | "ur" | "de" | "fr" | "es");
      }
      finish();
    }
  });
}

export interface SpokenWord {
  label: string;
  phrase?: string;
  emoji?: string;
  audioUri?: string;
  useTextToSpeech?: boolean;
}

/** Play one word: its clip if present and allowed, otherwise TTS. */
export async function playWord(
  word: SpokenWord,
  lang: LanguageCode,
  rate = 0.9,
  voiceType: import("../types").VoiceType = "boy",
  useWholePhrase = false
): Promise<void> {
  stopSentence();
  await playWordAudio(word, lang, rate, voiceType, useWholePhrase);
}

async function playWordAudio(
  word: SpokenWord,
  lang: LanguageCode,
  rate: number,
  voiceType: import("../types").VoiceType,
  useWholePhrase: boolean
): Promise<void> {
  const playbackId = sentencePlaybackId;
  if (word.audioUri && word.useTextToSpeech !== true && (await clipIsOnThisPhone(word.audioUri))) {
    if (playbackId !== sentencePlaybackId) return; // a newer word was tapped meanwhile
    await playClip(word.audioUri);
  } else {
    const textToSpeak = (useWholePhrase && word.phrase) ? word.phrase : word.label;
    await speakWord(textToSpeak, lang, rate, voiceType, word.emoji);
  }
}

/** A recorded clip made on another phone (or deleted) is not here: then the word is spoken instead of silence. */
async function clipIsOnThisPhone(uri: string): Promise<boolean> {
  if (Platform.OS === "web" || !/^file:/i.test(uri)) return true;
  try {
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && ((info as { size?: number }).size ?? 1) > 0;
  } catch {
    return false;
  }
}

/** Stop any speech currently playing. */
export function stopSentence(): void {
  sentencePlaybackId += 1;
  stopCurrentSpeech();
}

function stopCurrentSpeech(): void {
  cancelOnlineWebSpeech?.();
  stopOnlineClip?.();
  void stopPhoneSpeech();
  if (currentNativeClip) {
    try {
      currentNativeClip.pause();
      currentNativeClip.remove();
    } catch {
      /* ignore */
    }
    currentNativeClip = null;
  }
  if (Platform.OS === "web" && currentPlayingWebAudio) {
    try {
      currentPlayingWebAudio.pause();
      currentPlayingWebAudio.currentTime = 0;
    } catch {
      /* ignore */
    }
    currentPlayingWebAudio = null;
  }
}

/** Play a whole sentence: natural coherent speech if text-to-speech, or sequenced clips. */
export async function playSentence(
  words: SpokenWord[],
  lang: LanguageCode,
  rate = 0.9,
  voiceType: import("../types").VoiceType = "boy"
): Promise<void> {
  stopSentence();
  if (!words || words.length === 0) return;

  const hasCustomAudio = words.some((w) => w.audioUri && w.useTextToSpeech !== true);
  const hasLanguageSpecificTile = words.some((w) => !!parseAlphaNumSpeech(w.phrase || w.label, w.emoji).targetLang);
  if (!hasCustomAudio && !hasLanguageSpecificTile) {
    // Speak continuous natural sentence
    const fullText = words.map((w) => w.label.trim()).filter(Boolean).join(" ");
    if (fullText) {
      await speakWord(fullText, lang, rate, voiceType);
    }
    return;
  }

  // Sequenced playback for custom recorded clips or language-specific Alphabet/Numeral tiles
  const playbackId = sentencePlaybackId;
  for (const w of words) {
    if (playbackId !== sentencePlaybackId) return;
    await playWordAudio(w, lang, rate, voiceType, true);
    if (playbackId !== sentencePlaybackId) return;
    await new Promise((r) => setTimeout(r, 120));
  }
}

export function previewClip(uri: string): Promise<void> {
  return playClip(uri);
}

/**
 * Play a short, distinct, gentle tone/chime to alert a caregiver or therapist
 * that the child needs attention, independent of the sentence building flow.
 */
export async function playAttentionChime(): Promise<void> {
  void stopPhoneSpeech();
  try {
    speakAfterStop("Attention please", {
      language: "en-US",
      pitch: 1.4,
      rate: 1.15,
    });
  } catch {
    /* ignore */
  }
}
