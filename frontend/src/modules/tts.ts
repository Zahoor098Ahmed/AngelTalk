import * as Speech from "expo-speech";
import type { LanguageCode, VoiceType } from "../types";
import { wordLabel, canonicalWordEn } from "./i18n";
import { arabicPausalSpeech, isSaudiVoice } from "./saudiArabic";
import { getWebVoices, phoneVoices, pickLocalPhoneVoice, speakAfterStop, stopPhoneSpeech } from "./audio";

export interface VoiceProfile {
  pitch: number;
  rateMultiplier: number;
  label: string;
  icon: string;
}

export const VOICE_PROFILES: Record<VoiceType, VoiceProfile> = {
  boy: { pitch: 1.25, rateMultiplier: 1.0, label: "Boy Voice", icon: "👦" },
  girl: { pitch: 1.38, rateMultiplier: 1.0, label: "Girl Voice", icon: "👧" },
  woman: { pitch: 1.08, rateMultiplier: 0.96, label: "Woman Voice", icon: "👩" },
  man: { pitch: 0.82, rateMultiplier: 0.92, label: "Man Voice", icon: "👨" },
};

import { Platform } from "react-native";
import { isPakistaniUrduVoice, isUsEnglishVoice, stopSentence, playOnlineTTS, setSpeechSpeed, warmUpSpeech, prefetchOnlineVoice } from "./audio";
import { loadSettings } from "./storage";

let currentTtsWebAudio: any = null;

/**
 * Text-to-speech engine optimized for children with autism and special needs.
 * Supports natural Boy, Girl, Woman, and Man voice styles with adjusted pitch and cadence.
 */
export async function speak(
  text: string,
  lang: LanguageCode | string,
  enabled: boolean,
  rate?: number,
  voiceType: VoiceType = "boy"
): Promise<void> {
  if (!enabled || !text?.trim()) return;
  // no speed given: the one chosen in Settings
  rate = rate ?? loadSettings().speechRate ?? 0.9;
  try {
    stopSpeech();
    setSpeechSpeed(rate);
    const profile = VOICE_PROFILES[voiceType] || VOICE_PROFILES.boy;
    const finalRate = Math.max(0.5, Math.min(1.5, rate * profile.rateMultiplier));

    const { textToSpeak, speechLang } = speechTextFor(text, lang);
    const { nativeVoiceFound, chosenVoice, chosenWebVoice } = await voiceFor(speechLang);

    // If speaking Arabic or Urdu and no native system voice is installed:
    // Play authentic Google TTS audio stream in Arabic/Urdu
    if ((speechLang === "ar-SA" || speechLang === "ur-PK") && !nativeVoiceFound) {
      const ttsLang = speechLang === "ar-SA" ? "ar" : "ur";
      void playOnlineTTS(textToSpeak, ttsLang);
      return;
    }

    speakAfterStop(textToSpeak, {
      language: speechLang,
      voice: chosenVoice,
      rate: speechLang === "ur-PK" ? Math.max(0.5, Math.min(1.5, rate)) : finalRate,
      pitch: speechLang === "ur-PK" ? 1 : profile.pitch,
      onError: () => {
        if (speechLang === "ar-SA" || speechLang === "ur-PK") {
          void playOnlineTTS(textToSpeak, speechLang === "ar-SA" ? "ar" : "ur");
        }
      },
    }, chosenWebVoice);
  } catch (err) {
    console.warn("[tts] speak error:", err);
  }
}

/** Emojis are only for the eyes: a voice would read 🎉 aloud as "party popper". */
const EMOJI = /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\u200D|\p{Emoji_Modifier}|\p{Extended_Pictographic}|\p{Regional_Indicator})*/gu;
function withoutEmoji(text: string): string {
  return text.replace(EMOJI, " ").replace(/\s+/g, " ").trim() || text.trim();
}

/** The words the voice really says, and in which language. */
function speechTextFor(text: string, lang: LanguageCode | string): { textToSpeak: string; speechLang: "ar-SA" | "ur-PK" | "en-US" } {
  let textToSpeak = withoutEmoji(text);
  if (lang === "ar-SA" && !/[\u0600-\u06FF]/.test(textToSpeak)) {
    textToSpeak = wordLabel(textToSpeak, "ar-SA") || textToSpeak;
  } else if (lang === "ur-PK" && !/[\u0600-\u06FF]/.test(textToSpeak)) {
    textToSpeak = wordLabel(textToSpeak, "ur-PK") || textToSpeak;
  } else if (lang === "en-US" && /[\u0600-\u06FF]/.test(textToSpeak)) {
    textToSpeak = canonicalWordEn(textToSpeak) || textToSpeak;
  }
  const hasArabicScript = /[\u0600-\u06FF]/.test(textToSpeak);
  const speechLang = lang === "ur-PK" ? "ur-PK" : lang === "ar-SA" || hasArabicScript ? "ar-SA" : "en-US";
  if (speechLang === "ar-SA") textToSpeak = arabicPausalSpeech(textToSpeak);
  return { textToSpeak, speechLang };
}

/** The installed voice for this language, if the phone / browser has one. */
async function voiceFor(speechLang: "ar-SA" | "ur-PK" | "en-US"): Promise<{ nativeVoiceFound: boolean; chosenVoice?: string; chosenWebVoice?: SpeechSynthesisVoice }> {
  const preferredVoice = speechLang === "ar-SA"
    ? isSaudiVoice
    : speechLang === "ur-PK" ? isPakistaniUrduVoice : isUsEnglishVoice;
  let nativeVoiceFound = false;
  let chosenVoice: string | undefined;
  let chosenWebVoice: SpeechSynthesisVoice | undefined;
  if (Platform.OS === "web" && typeof window !== "undefined" && window.speechSynthesis) {
    try {
      const voices = getWebVoices();
      if (voices.length > 0) {
        const matchesLang = (v: SpeechSynthesisVoice) => {
          const l = (v.lang || "").toLowerCase();
          if (speechLang === "ar-SA") return l.startsWith("ar");
          if (speechLang === "ur-PK") return l === "ur" || l.startsWith("ur-") || l.startsWith("ur_");
          return l.startsWith("en");
        };
        // Prefer localService === true (0ms instant offline OS voice); never force a slow remote cloud voice.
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
    // On Android, avoid calling tts.setVoice() for en-US (causes 2-3s reload lag); default warm en-US voice is instant.
    if (Platform.OS === "android" && speechLang === "en-US") {
      chosenVoice = undefined;
      nativeVoiceFound = true;
    } else {
      const voices = await phoneVoices();
      chosenVoice = pickLocalPhoneVoice(voices, preferredVoice)?.identifier;
      nativeVoiceFound = Boolean(chosenVoice);
    }
  }
  return { nativeVoiceFound, chosenVoice, chosenWebVoice };
}

/**
 * Gets greetings ("Hello, Ali!") ready before they are needed: the phone's voice is woken up,
 * and Arabic / Urdu greetings the phone cannot say itself are downloaded, so they play the moment a child is found.
 */
export async function prepareGreetings(texts: string[], lang: LanguageCode): Promise<void> {
  try {
    warmUpSpeech(lang);
    for (const text of texts.slice(0, 30)) {
      if (!text?.trim()) continue;
      const { textToSpeak, speechLang } = speechTextFor(text, lang);
      if (speechLang === "en-US") continue;
      const { nativeVoiceFound } = await voiceFor(speechLang);
      if (!nativeVoiceFound) await prefetchOnlineVoice(textToSpeak, speechLang === "ar-SA" ? "ar" : "ur");
    }
  } catch {
    /* only a head start */
  }
}

export function stopSpeech(): void {
  void stopPhoneSpeech();
  stopSentence();
  if (Platform.OS === "web" && currentTtsWebAudio) {
    try {
      currentTtsWebAudio.pause();
      currentTtsWebAudio.currentTime = 0;
    } catch {}
    currentTtsWebAudio = null;
  }
}

export function previewVoice(voiceType: VoiceType, lang: LanguageCode = "en-US"): void {
  const sample =
    lang === "ar-SA"
      ? "مرحباً! هذا صوت ملاك توك الجديد."
      : "Hi! This is my new Angel Talk voice!";
  speak(sample, lang, true, 0.9, voiceType);
}
