const phrases = [
  ["phone charger", "شاحن الهاتف", "شاحن الجوال"],
  ["where are you going", "إلى أين أنت ذاهب", "وين رايح؟"],
  ["i want to play now", "أريد أن ألعب الآن", "أبي ألعب الحين"],
  ["what do you want", "ماذا تريد", "وش تبي؟"],
  ["i am tired and want to go home", "أنا متعب وأريد العودة إلى المنزل", "أنا تعبان وأبي أرجع البيت"],
  ["can you bring me some water", "هل يمكنك أن تحضر لي بعض الماء", "ممكن تجيب لي موية؟"],
  ["i want water", "أريد الماء", "أبي موية"],
  ["i want to play", "أريد أن ألعب", "أبي ألعب"],
  ["i do not want", "لا أريد", "ما أبي"],
  ["where is my phone", "أين هاتفي", "وين جوالي؟"],
  ["now", "الآن", "الحين"],
] as const;

const spokenPhrases = new Map<string, string>(
  phrases.flatMap(([english, formal, spoken]) => [[english, spoken], [formal, spoken]]),
);
const englishPhrases = new Map<string, string>(
  phrases.map(([english, , spoken]) => [phraseKey(spoken), english]),
);

function phraseKey(text: string): string {
  return text.trim().toLowerCase().replace(/[.?!؟]+$/, "");
}

export function saudiPhrase(text: string): string | undefined {
  return spokenPhrases.get(phraseKey(text));
}

export function englishFromSaudiPhrase(text: string): string | undefined {
  return englishPhrases.get(phraseKey(text));
}

export function isSaudiVoice(locale: string): boolean {
  return locale.toLowerCase().replace("_", "-") === "ar-sa";
}

const arabicLetterNames: Readonly<Record<string, string>> = {
  ا: "أَلِفْ", ب: "بَاءْ", ت: "تَاءْ", ث: "ثَاءْ",
  ج: "جِيمْ", ح: "حَاءْ", خ: "خَاءْ", د: "دَالْ",
  ذ: "ذَالْ", ر: "رَاءْ", ز: "زَايْ", س: "سِينْ",
  ش: "شِينْ", ص: "صَادْ", ض: "ضَادْ", ط: "طَاءْ",
  ظ: "ظَاءْ", ع: "عَيْنْ", غ: "غَيْنْ", ف: "فَاءْ",
  ق: "قَافْ", ك: "كَافْ", ل: "لَامْ", م: "مِيمْ",
  ن: "نُونْ", ه: "هَاءْ", و: "وَاوْ", ي: "يَاءْ",
};

export function arabicLetterName(letter: string): string | undefined {
  return arabicLetterNames[letter];
}

export function arabicPausalSpeech(text: string): string {
  const spoken = saudiPhrase(text) ?? text;
  if (spoken.replace(/[\u064B-\u065F]/g, "").trim() === "خمسة") return "خَمْسَهْ";

  // At a pause, ta marbuta loses its spoken "t" and final -un / -in are silent.
  return spoken
    .replace(/ة[\u064B-\u0652]*(?=[\s.!?؟،؛…»”"')\]]*$)/u, "هْ")
    .replace(/[\u064C\u064D](?=[\u0651\s.!?؟،؛…»”"')\]]*$)/u, "");
}
