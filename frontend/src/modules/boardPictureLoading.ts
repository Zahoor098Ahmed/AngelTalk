import { Image, Platform } from "react-native";
import type { CustomCategory, CustomWord } from "../types";
import { categoryPictureFor, getCategory, visibleChildCategories } from "./customCategories";
import { canonicalWordEn } from "./i18n";
import { getPictogramUrl, pictureFixFor } from "./aacPictograms";
import { dictUrl } from "./imageLibrary";
import pictures from "./uniquePictures";
import { normalizeWordImage } from "./normalizeWordImage";
import { softenRedNative } from "./nativeSoftenRed";

const FOLDER_WORD_PICTURES = new Set(
  Object.entries(pictures as Record<string, string>)
    .filter(([k]) => k.includes("::") && !k.startsWith("folder::"))
    .map(([, v]) => v)
);

/** Resolves the exact picture URI shown for a word on the Home / Talk Board. */
export function resolveBoardWordPictureUri(
  w: Pick<CustomWord, "label" | "imageUri" | "emoji" | "isCustom" | "seedLabel" | "verbForms">,
  category?: CustomCategory | null
): string | undefined {
  const enLabel = canonicalWordEn(w.label) || w.label;
  const options = boardPictureOptions(category);
  const pictureFolder = w.isCustom ? undefined : options.pictureFolder;
  const pictureWord = w.verbForms?.base || w.seedLabel || w.label;
  const scopedPicture = pictureFolder
    ? (pictures as Record<string, string>)[
        `${pictureFolder.toLowerCase()}::${(canonicalWordEn(pictureWord) || pictureWord).trim().toLowerCase()}`
      ]
    : undefined;

  const outsideParen = w.label.trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  const leadSymbol = outsideParen.split(/\s*-\s*/)[0].trim();
  const isLetterOrNumTile =
    /^([a-zA-Z\u00C0-\u017F\u0621-\u064A\u0679-\u06D3]|\d{1,3}|[\u0660-\u0669\u06F0-\u06F9]{1,3}|\d{1,2}(st|nd|rd|th))$/i.test(leadSymbol) &&
    ["🔡", "🔠", "🔤", "🔢", "🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰"].includes(w.emoji || "");
  if (isLetterOrNumTile) return undefined;

  // A picture explicitly chosen/edited by the parent always wins over stock/scoped pictures.
  if (w.isCustom && w.imageUri) return w.imageUri;
  if (scopedPicture) return scopedPicture;
  if (w.imageUri && FOLDER_WORD_PICTURES.has(w.imageUri)) return w.imageUri;
  const lowerEn = enLabel.trim().toLowerCase();
  const up = (pictures as Record<string, string>)[lowerEn];
  if (up) return up;
  if (pictureFixFor(enLabel) === null && !w.imageUri) return getPictogramUrl(enLabel) || undefined;
  return (
    w.imageUri ||
    getPictogramUrl(enLabel) ||
    getPictogramUrl(w.label) ||
    dictUrl(enLabel) ||
    dictUrl(w.label) ||
    undefined
  );
}

/** Returns the colored letter/number glyph for Alphabet/Numeral/Date tiles (matching Talk Board), or null for normal words. */
export function resolveBoardWordGlyph(
  w: Pick<CustomWord, "label" | "emoji" | "imageUri">,
): { text: string; color: string } | null {
  const outsideParen = (w.label || "").trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  const leadSymbol = outsideParen.split(/\s*-\s*/)[0].trim();
  const isLetterOrNum =
    /^([a-zA-Z\u00C0-\u017F\u0621-\u064A\u0679-\u06D3]|\d{1,3}|[\u0660-\u0669\u06F0-\u06F9]{1,3}|\d{1,2}(st|nd|rd|th))$/i.test(leadSymbol) &&
    ["🔡", "🔠", "🔤", "🔢", "🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰"].includes(w.emoji || "");
  if (!isLetterOrNum) return null;
  const color =
    w.emoji === "🇩🇪"
      ? "#b45309"
      : w.emoji === "🇫🇷"
      ? "#1d4ed8"
      : w.emoji === "🇪🇸"
      ? "#be123c"
      : w.emoji === "🇸🇦"
      ? "#047857"
      : w.emoji === "🇵🇰"
      ? "#166534"
      : "#2f5fb3";
  return { text: leadSymbol, color };
}

export function boardPictureOptions(current?: CustomCategory | null) {
  const folder = (current?.seedName || current?.name)?.toLowerCase();
  const names = new Set<string>();
  const visited = new Set<string>();
  let category = current;
  while (category && !visited.has(category.id)) {
    visited.add(category.id);
    names.add((category.seedName || category.name).toLowerCase());
    category = category.parentCategoryId ? getCategory(category.parentCategoryId) : undefined;
  }
  const sports = names.has("sports and fitness");
  const crisp: boolean | "detail" = sports ? "detail" : !names.has("food and drinks") && !names.has("alphabets and numerals");
  const softenRed: boolean | "health" = !sports && (names.has("health and medical") ? "health" : true);
  return { pictureFolder: sports ? "sports and fitness" : folder, crisp, softenRed };
}

// Start only the leading tiles on interaction, leaving bandwidth for the selected folder.
export function warmBoardCategory(category?: CustomCategory | null) {
  if (!category) return;
  const options = boardPictureOptions(category);
  const seen = new Set<string>();
  function warm(uri: string | undefined, folderTile: boolean) {
    if (!uri || seen.has(uri) || uri.startsWith("data:image/svg")) return;
    seen.add(uri);
    if (Platform.OS === "web") {
      void normalizeWordImage(uri, folderTile || options.crisp, folderTile ? false : options.softenRed, folderTile);
    } else if (!folderTile && options.softenRed) {
      // phones: start softening the reds as soon as the folder is tapped, like the web does
      void softenRedNative(uri, options.softenRed === "health" ? "health" : true);
    } else {
      void Image.prefetch(uri).catch(() => {});
    }
  }
  const limit = 8;
  const folders = visibleChildCategories(category.id).slice(0, limit);
  for (const folder of folders) warm(categoryPictureFor(folder).uri, true);
  if (folders.length === limit) return;
  const words = category.words.filter(w => !w.hidden).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const word of words.slice(0, limit - folders.length)) {
    const label = canonicalWordEn(word.label) || word.label;
    const base = word.verbForms?.base || word.seedLabel || word.label;
    const scoped = !word.isCustom && pictures[`${options.pictureFolder}::${(canonicalWordEn(base) || base).trim().toLowerCase()}`];
    warm(scoped || word.imageUri || pictures[label.trim().toLowerCase()], false);
  }
}
