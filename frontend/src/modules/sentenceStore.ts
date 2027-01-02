/** Keeps the sentence bar alive while the child moves between Home and the Talk board. */
let current: unknown[] = [];

export function getStoredSentence<T>(): T[] {
  return current as T[];
}

export function storeSentence<T>(chips: T[]): void {
  current = chips;
}

/** In the sentence bar: first word starts with a capital letter, all following words are lowercase. */
export function formatSentenceChipLabel(text: string, index: number): string {
  const clean = (text || "").trim();
  if (!clean) return "";
  if (index === 0) return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
  if (/^I(['’](m|ll|ve|d))?$/i.test(clean)) return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase(); // "I" is always a capital
  return clean.toLowerCase();
}
