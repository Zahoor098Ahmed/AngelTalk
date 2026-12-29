import { boardPictureOptions, resolveBoardWordPictureUri, warmBoardCategory } from "../modules/boardPictureLoading";
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { View, Pressable, StyleSheet, ScrollView, FlatList, Image, I18nManager, Alert, Modal, useWindowDimensions, Platform } from "react-native";
import Text from "../components/AppText";
import TextInput from "../components/AppTextInput";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ALL_VERB_FORMS, ALL_NOUN_FORMS, type NounFormKey, type ChildProfile, type CustomCategory, type CustomWord, type TabScreen } from "../types";
import { nounFormsOf, chipImageRepeatCount, singularBaseOf } from "../modules/nounForms";
import MultiCountView from "../components/MultiCountView";
import { useSettings } from "../context/SettingsContext";
import {
  ensureCategoriesLoaded,
  areCategoriesLoaded,
  topLevelCategories,
  visibleTopLevelCategories,
  visibleChildCategories,
  getCategory,
  folderEnglishName,
  createBlankCategory,
  bottomTabCategories,
  verbFolderLetter,
  categoryPictureFor,
  ensureBoardLanguage,
  recordWordUseByWordId,
  sortCategoryWords,
  subscribeCategories,
} from "../modules/customCategories";
import { playWord, playSentence, stopSentence, preloadTTS, prefetchWordVoices, warmUpSpeech, whenSpeechSent, type SpokenWord } from "../modules/audio";
import { dictUrl } from "../modules/imageLibrary";
import { getPictogramUrl, pictureFixFor } from "../modules/aacPictograms";
import UNIQUE_PICTURES from "../modules/uniquePictures";
import { recordWordUsage, recordSentencePlayed, recordCorrectionUsed } from "../modules/storage";
import { ensurePredictionLoaded, learnSentence, predictNext, predictPhrases, searchCategories, searchWords, suggestionTiles, tileForText, type CategorySearchHit } from "../modules/wordPrediction";
import { tapFeedback, selectFeedback } from "../modules/haptics";
import { t, wordLabel, canonicalWordEn } from "../modules/i18n";
import LangBadge from "../components/LangBadge";
import Mascot from "../components/Mascot";
import TabBar from "../components/TabBar";
import AddByVoiceScreen from "./AddByVoiceScreen";
import { colors } from "../theme";
import { getVerbForms, detectVerbForm, isContinuousForm, generateAllVerbForms, sFormOf, type VerbForms } from "../modules/verbForms";
import SmartImage from "../components/SmartImage";
import { formatSentenceChipLabel, getStoredSentence, storeSentence } from "../modules/sentenceStore";
import { zoomedBoardColumns } from "../modules/boardZoom";
import MONTH_PICTURE_DATA from "../modules/monthPictures.json";

/** Pictures stored as "folder::word": they belong to one folder's word. */
const FOLDER_WORD_PICTURES = new Set(Object.entries(UNIQUE_PICTURES as Record<string, string>).filter(([k]) => k.includes("::") && !k.startsWith("folder::")).map(([, v]) => v));

interface Props {
  child: ChildProfile;
  tab: TabScreen;
  onTabChange: (tab: TabScreen) => void;
  onOpenCategories?: (categoryId?: string) => void;
  labels: Record<TabScreen, string>;
  /** A category picked on the Home screen: the board opens inside it. */
  initialCategoryId?: string | null;
}

interface Chip extends SpokenWord {
  id: string;
  emoji: string;
  imageUri?: string;
  isCustom?: boolean;
}

const SentenceChipItem = memo(function SentenceChipItem({
  chip,
  idx,
  repeatCount,
  chipPicSize,
  compactPhone,
  tabletBoard,
  shortTablet,
  labelText,
  onRemove,
}: {
  chip: Chip;
  idx: number;
  repeatCount: number;
  chipPicSize: number;
  compactPhone: boolean;
  tabletBoard: boolean;
  shortTablet: boolean;
  labelText: string;
  onRemove: (idx: number) => void;
}) {
  return (
    <View
      style={[
        styles.miniCard,
        compactPhone && { width: 78, height: 90 },
        tabletBoard && (shortTablet ? { width: 60, height: 62, marginRight: 6 } : { width: 72, height: 78, marginRight: 8 }),
      ]}
    >
      <View style={styles.miniCardMedia}>
        <MultiCountView
          count={repeatCount}
          size={chipPicSize}
          renderItem={(itemSize) => (
            <CardPic label={chip.label} imageUri={chip.imageUri} exact={Boolean(chip.isCustom && chip.imageUri)} emoji={chip.emoji} size={itemSize} />
          )}
        />
      </View>
      <Text style={[styles.miniCardText, (compactPhone || tabletBoard) && { fontSize: 11.5 }]} numberOfLines={1}>
        {labelText}
      </Text>
      <Pressable
        onPress={() => onRemove(idx)}
        style={styles.miniCardClose}
        hitSlop={{ top: 8, left: 8, right: 8, bottom: 8 }}
        accessibilityLabel={`Remove ${labelText}`}
      >
        <Ionicons name="close" size={12} color="#ffffff" />
      </Pressable>
    </View>
  );
});

/** Formats a sequence of AAC words from multiple categories into a natural English daily routine sentence */
export function formatNaturalEnglishSentence(rawWords: string[]): string {
  if (!rawWords || rawWords.length === 0) return "";
  const tokens = rawWords.map((w) => w.trim()).filter(Boolean);
  if (tokens.length === 0) return "";
  if (tokens.length === 1) {
    const single = tokens[0] || "";
    return single.charAt(0).toUpperCase() + single.slice(1);
  }

  let text = tokens.join(" ");

  // Ensure standalone 'i' is capitalized as pronoun
  text = text.replace(/\bi\b/g, "I");

  // Auxiliary insertion for present continuous verbs if missing:
  // e.g. "I going school" -> "I am going school", "I eating apple" -> "I am eating apple"
  text = text.replace(/\bI\s+(going|eating|drinking|playing|sleeping|coming|washing|reading|watching|helping|walking|running|cleaning)\b/gi, (_, verb) => `I am ${verb.toLowerCase()}`);

  // Movement verbs with destination prepositions:
  // "going school" / "go school" / "went school" -> "... to school"
  text = text.replace(/\b(go|going|went|gone|walk|walking|walked|run|running|ran)\s+(school|class|hospital|doctor|dentist|church|mosque|work)\b/gi, (_, verb, place) => `${verb} to ${place.toLowerCase()}`);

  // Movement verbs with places that take 'to the':
  // "going park" -> "going to the park"
  text = text.replace(/\b(go|going|went|gone|walk|walking|walked)\s+(park|playground|bathroom|washroom|toilet|store|market|kitchen|bedroom|zoo|beach)\b/gi, (_, verb, place) => `${verb} to the ${place.toLowerCase()}`);

  // Prevent "to home" or "to the home": "going home" is natural English
  text = text.replace(/\b(go|going|went|gone)\s+(?:to\s+(?:the\s+)?)?home\b/gi, (_, verb) => `${verb} home`);

  // Already has auxiliary: "am going school" -> "am going to school"
  text = text.replace(/\b(am|is|are|was|were)\s+going\s+(school)\b/gi, (_, aux, place) => `${aux} going to ${place.toLowerCase()}`);
  text = text.replace(/\b(am|is|are|was|were)\s+going\s+(park|playground|bathroom|washroom|store|market|zoo)\b/gi, (_, aux, place) => `${aux} going to the ${place.toLowerCase()}`);

  // General "to" with places if "to school", "to park"
  text = text.replace(/\bto\s+(park|bathroom|washroom|kitchen|playground|store|bedroom|zoo|beach)\b/gi, (_, place) => `to the ${place.toLowerCase()}`);

  // Normalizations for daily routine AAC combinations:
  // "I want eat" -> "I want to eat", "I want go" -> "I want to go"
  text = text.replace(/\bI want\s+(eat|drink|play|go|sleep|wash|read|watch|clean|help)\b/gi, (_, verb) => `I want to ${verb.toLowerCase()}`);
  text = text.replace(/\bI like\s+(eat|drink|play|read|watch)\b/gi, (_, verb) => `I like to ${verb.toLowerCase()}`);
  text = text.replace(/\bI need\s+(eat|drink|sleep|wash|go)\b/gi, (_, verb) => `I need to ${verb.toLowerCase()}`);

  // "play toy" -> "play with toy", "playing toy" -> "playing with toy"
  text = text.replace(/\b(play|playing|played)\s+(toy|toys|ball|blocks|tablet|doll)\b/gi, (_, verb, item) => `${verb} with ${item.toLowerCase()}`);

  // "Mom help" -> "Mom, help"
  text = text.replace(/\b(Mom|Dad|Teacher|Doctor|Friend)\s+help\b/gi, (_, person) => `${person}, help`);

  // Polite comma before please: "water please" -> "water, please"
  text = text.replace(/\s+please\b/gi, ", please");

  // Clean double spaces
  text = text.replace(/\s{2,}/g, " ").trim();

  // Natural typography casing: capitalize initial word and proper nouns ("I", "Mom", "Dad"),
  // lowercase other mid-sentence words ("Going" -> "going", "School" -> "school")
  const properNouns = new Set(["I", "Mom", "Dad", "Teacher", "Doctor"]);
  const sentenceWords = text.split(/\s+/).map((w, idx) => {
    if (idx === 0) return w.charAt(0).toUpperCase() + w.slice(1);
    if (properNouns.has(w) || w === "I") return w;
    return w.toLowerCase();
  });
  let formatted = sentenceWords.join(" ");

  // Capitalize first character
  formatted = formatted.charAt(0).toUpperCase() + formatted.slice(1);

  // Ensure ending punctuation
  if (!/[.!?]$/.test(formatted)) {
    formatted += ".";
  }

  return formatted;
}

const WEEK_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const WEEK_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

/** A day of the week: the M T W T F S S strip with that day's letter large and highlighted. */
function WeekStrip({ days, size }: { days: number[]; size: number }) {
  // the strip is wide and low, so it spreads across the whole tile width rather than the square picture box
  const [width, setWidth] = useState(size);
  // 6 small boxes + 1 large one = 7.5 boxes, filling ~96% of the width
  const box = Math.max(5, Math.floor((width * 0.96) / 7.5));
  const big = Math.round(box * 1.5);
  return (
    <View
      onLayout={(e) => setWidth(Math.round(e.nativeEvent.layout.width))}
      style={{ width: "100%", minWidth: size, height: size, flexDirection: "row", alignItems: "center", justifyContent: "center" }}
    >
      {WEEK_LETTERS.map((letter, i) => {
        const on = days.includes(i);
        const side = on ? big : box;
        return (
          <View
            key={i}
            style={{
              width: side,
              height: side,
              marginLeft: i ? -1 : 0,
              zIndex: on ? 1 : 0,
              borderWidth: on ? Math.max(2, Math.round(box * 0.18)) : 1.5,
              borderColor: "#111827",
              backgroundColor: on ? "#d4e157" : "#ffffff",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: Math.round(side * 0.68),
                lineHeight: Math.round(side * 0.85),
                fontWeight: "900",
                // weekend letters in red, like a printed calendar
                color: i >= 5 ? "#dc2626" : "#1d4ed8",
              }}
            >
              {letter}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** "Animal hat" (no symbol set has one): a teddy-bear beanie with round ears and a little bear face. */
function AnimalHat({ size }: { size: number }) {
  const w = Math.round(size * 0.78);
  const dome = Math.round(size * 0.5);
  const ear = Math.round(size * 0.26);
  const line = Math.max(2, Math.round(size * 0.022));
  const brown = "#a0682f";
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: w, height: dome + Math.round(size * 0.2) + Math.round(ear * 0.4) }}>
        {/* ears, behind the dome */}
        {[0.02, 0.98].map((x) => (
          <View
            key={x}
            style={{
              position: "absolute",
              top: 0,
              left: Math.round(w * x) - ear / 2,
              width: ear,
              height: ear,
              borderRadius: ear / 2,
              backgroundColor: brown,
              borderWidth: line,
              borderColor: "#111827",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ width: ear * 0.5, height: ear * 0.5, borderRadius: ear / 4, backgroundColor: "#f9a8d4" }} />
          </View>
        ))}
        {/* the hat itself */}
        <View
          style={{
            position: "absolute",
            top: Math.round(ear * 0.4),
            left: 0,
            width: w,
            height: dome,
            backgroundColor: brown,
            borderTopLeftRadius: w / 2,
            borderTopRightRadius: w / 2,
            borderWidth: line,
            borderBottomWidth: 0,
            borderColor: "#111827",
            alignItems: "center",
            justifyContent: "flex-end",
            paddingBottom: Math.round(size * 0.04),
          }}
        >
          {/* bear face: eyes, a light muzzle and a nose */}
          <View style={{ flexDirection: "row", width: w * 0.42, justifyContent: "space-between", marginBottom: Math.round(size * 0.02) }}>
            {[0, 1].map((i) => (
              <View key={i} style={{ width: size * 0.06, height: size * 0.06, borderRadius: size * 0.03, backgroundColor: "#111827" }} />
            ))}
          </View>
          <View
            style={{
              width: size * 0.2,
              height: size * 0.14,
              borderRadius: size * 0.07,
              backgroundColor: "#f5deb3",
              borderWidth: Math.max(1, line - 1),
              borderColor: "#111827",
              alignItems: "center",
              paddingTop: size * 0.015,
            }}
          >
            <View style={{ width: size * 0.08, height: size * 0.05, borderRadius: size * 0.025, backgroundColor: "#3f2a14" }} />
          </View>
        </View>
        {/* the folded band at the bottom */}
        <View
          style={{
            position: "absolute",
            top: Math.round(ear * 0.4) + dome - line,
            left: -Math.round(w * 0.04),
            width: Math.round(w * 1.08),
            height: Math.round(size * 0.18),
            backgroundColor: "#fde68a",
            borderWidth: line,
            borderColor: "#111827",
            borderRadius: Math.round(size * 0.05),
          }}
        />
      </View>
    </View>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// what each month means in Pakistan / Saudi Arabia (the stock Spanish calendar showed carnival, Halloween, a champagne toast)
// The app is used worldwide: seasons and holidays differ by country and hemisphere, so each month shows
// a calendar page with its own colour, short name and number (JAN 1 … DEC 12), stored in the app
const MONTH_PICTURES: string[] = MONTH_PICTURE_DATA;

/** A month: its calendar picture alone (JAN 1 … DEC 12), big on the card. */
function MonthCalendar({ month, size }: { month: number; size: number }) {
  return <SmartImage source={{ uri: MONTH_PICTURES[month] }} style={{ width: Math.round(size * 0.96), height: Math.round(size * 0.96) }} />;
}

/** Card pictogram illustration with automatic ARASAAC lookup and emoji fallback */
/** Pictures from the web sit on plain white (the client asked for white behind every picture). */
const WEB_PICTURE_PANEL = false;

function CardPic({
  label,
  imageUri,
  pictureFolder,
  pictureWord,
  exact,
  crisp,
  softenRed,
  transparentBackground,
  emoji,
  size = 44,
}: {
  label: string;
  imageUri?: string;
  pictureFolder?: string;
  pictureWord?: string;
  /** Show imageUri as given (a category's picture), never the word's own picture. */
  exact?: boolean;
  crisp?: boolean | "detail";
  softenRed?: boolean | "all" | "health";
  transparentBackground?: boolean;
  emoji: string;
  size?: number;
}) {
  const [imgError, setImgError] = useState(false);
  const enLabel = canonicalWordEn(label) || label;
  const scopedPicture = pictureFolder
    ? (UNIQUE_PICTURES as Record<string, string>)[`${pictureFolder.toLowerCase()}::${(canonicalWordEn(pictureWord || label) || pictureWord || label).trim().toLowerCase()}`]
    : undefined;
  useEffect(() => setImgError(false), [imageUri, scopedPicture, label]);
  const outsideParen = label.trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  const dashParts = outsideParen.split(/\s*-\s*/);
  const leadSymbol = dashParts[0].trim();
  const nativeWord = dashParts.length > 1 ? dashParts.slice(1).join(" - ").trim() : "";
  // a tile in the Alphabets / Numerals / Dates folders shows its letter or number cleanly
  const isLetterOrNumTile =
    /^([a-zA-Z\u00C0-\u017F\u0621-\u064A\u0679-\u06D3]|\d{1,3}|[\u0660-\u0669\u06F0-\u06F9]{1,3}|\d{1,2}(st|nd|rd|th))$/i.test(leadSymbol) &&
    ["🔡", "🔠", "🔤", "🔢", "🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰"].includes(emoji);
  const uri = useMemo(() => {
    if (isLetterOrNumTile) return null;
    if (!exact && scopedPicture) return scopedPicture;
    // a picture made for the word in its folder beats the word's plain picture
    if (imageUri && (exact || FOLDER_WORD_PICTURES.has(imageUri))) return imageUri;
    const lowerEn = enLabel.trim().toLowerCase();
    const singEn = singularBaseOf(lowerEn).trim().toLowerCase();
    const up = (UNIQUE_PICTURES as Record<string, string>)[lowerEn] || (singEn && singEn !== lowerEn ? (UNIQUE_PICTURES as Record<string, string>)[singEn] : undefined);
    if (up) return up;
    // a word whose usual picture is wrong ("sink") never falls back to it
    if (pictureFixFor(enLabel) === null && !imageUri) return getPictogramUrl(enLabel);
    return (
      imageUri ||
      getPictogramUrl(enLabel) ||
      (singEn && singEn !== lowerEn ? getPictogramUrl(singEn) : null) ||
      getPictogramUrl(label) ||
      (!imgError ? dictUrl(enLabel) || (singEn && singEn !== lowerEn ? dictUrl(singEn) : null) || dictUrl(label) : null)
    );
  }, [imageUri, scopedPicture, exact, label, enLabel, imgError, isLetterOrNumTile]);

  // days of the week draw their own English strip (the stock pictures are the Spanish L M X J V S D);
  // a photo a parent chose still wins
  const dayIdx = WEEK_DAYS.indexOf(enLabel.trim().toLowerCase());
  if (dayIdx >= 0 && (!imageUri || imageUri.includes("arasaac.org"))) {
    return <WeekStrip days={[dayIdx]} size={size} />;
  }
  const lowerEn = enLabel.trim().toLowerCase();
  if (lowerEn === "weekend" && (!imageUri || imageUri.includes("arasaac.org"))) {
    return <WeekStrip days={[5, 6]} size={size} />;
  }
  if (lowerEn === "animal hat" && !imageUri) {
    return <AnimalHat size={size} />;
  }
  // "What year": a calendar page whose year is "20??" - the question is the missing year
  if (lowerEn === "what year" && !imageUri) {
    const w = Math.round(size * 0.84);
    return (
      <View style={{ width: w, height: Math.round(size * 0.9), marginTop: Math.round(size * 0.04) }}>
        <View style={{ flex: 1, borderWidth: 2.5, borderColor: "#111827", borderRadius: 6, backgroundColor: "#ffffff", overflow: "hidden" }}>
          <View style={{ height: "24%", backgroundColor: "#2563eb" }} />
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: Math.round(size * 0.27), lineHeight: Math.round(size * 0.34), fontWeight: "900", color: "#111827" }}>
              20<Text style={{ color: "#dc2626" }}>??</Text>
            </Text>
          </View>
        </View>
        {/* the rings the page hangs from */}
        {[0.2, 0.4, 0.6, 0.8].map((x) => (
          <View
            key={x}
            style={{
              position: "absolute",
              top: -Math.round(size * 0.05),
              left: Math.round(w * x) - 3,
              width: 6,
              height: Math.round(size * 0.12),
              borderRadius: 3,
              backgroundColor: "#111827",
            }}
          />
        ))}
      </View>
    );
  }
  // months: a calendar page with a picture from Pakistani / Saudi life (case-sensitive, so the word "may" stays a word)
  const monthIdx = MONTHS.indexOf(enLabel.trim());
  if (monthIdx >= 0 && (!imageUri || imageUri.includes("arasaac.org"))) {
    return <MonthCalendar month={monthIdx} size={size} />;
  }

  if (uri && !imgError) {
    // a symbol from the web (transparent background) sits on the same pastel panel as the app's own pictures
    if (uri && WEB_PICTURE_PANEL && /^https?:/.test(uri)) {
      const PANELS = ["#D9DFFA", "#D6EBCB", "#E3D9F6", "#CFE4F8", "#CDEBE1", "#FBE3BC", "#F8D3DF", "#FBD9C8"];
      const bg = PANELS[[...lowerEn].reduce((n, ch) => n + ch.charCodeAt(0), 0) % PANELS.length];
      return (
        <View style={{ width: size, height: size, borderRadius: size * 0.1, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
          <SmartImage source={{ uri }} style={{ width: size * 0.78, height: size * 0.78 }} transparentBackground={transparentBackground} onError={() => setImgError(true)} />
        </View>
      );
    }
    return (
      <SmartImage
        source={{ uri }}
        style={{ width: size, height: size }}
        resizeMode="contain"
        crisp={crisp}
        softenRed={softenRed}
        transparentBackground={transparentBackground}
        onError={() => setImgError(true)}
      />
    );
  }
  // Language-styled icon for Alphabets / Numerals / Dates ("A - aa (Ay)", "0 - null (Zero)", "٠ - صفر (0 - Zero)")
  if (isLetterOrNumTile || /^([a-z]|\d{1,3})$/i.test(label.trim())) {
    const badgeText = isLetterOrNumTile ? leadSymbol : label.trim();
    const langTheme =
      emoji === "🇩🇪"
        ? { color: "#b45309", bg: "#fef3c7", border: "#f59e0b" }
        : emoji === "🇫🇷"
        ? { color: "#1d4ed8", bg: "#dbeafe", border: "#60a5fa" }
        : emoji === "🇪🇸"
        ? { color: "#be123c", bg: "#ffe4e6", border: "#fb7185" }
        : emoji === "🇸🇦"
        ? { color: "#047857", bg: "#d1fae5", border: "#34d399" }
        : emoji === "🇵🇰"
        ? { color: "#166534", bg: "#dcfce7", border: "#4ade80" }
        : { color: "#2f5fb3", bg: "#eff6ff", border: "#93c5fd" };
    const isLangTile = ["🇩🇪", "🇫🇷", "🇪🇸", "🇸🇦", "🇵🇰"].includes(emoji);

    if (size >= 60 && (isLangTile || nativeWord)) {
      const mainScale = badgeText.length >= 3 ? 0.36 : badgeText.length === 2 ? 0.44 : 0.52;
      return (
        <View
          style={{
            width: Math.round(size * 0.94),
            height: Math.round(size * 0.94),
            borderRadius: Math.round(size * 0.16),
            backgroundColor: "#ffffff", // plain white: no coloured box or border, only the coloured letter
            alignItems: "center",
            justifyContent: "center",
            paddingVertical: 4,
            paddingHorizontal: 6,
          }}
        >
          <Text
            style={{
              fontSize: Math.round(size * mainScale),
              lineHeight: Math.round(size * (mainScale + 0.06)),
              fontWeight: "900",
              color: langTheme.color,
            }}
            numberOfLines={1}
          >
            {badgeText}
          </Text>
          {/* only the letter in the picture: its name and pronunciation are in the label under the tile */}
        </View>
      );
    }

    const fontScale = badgeText.length >= 3 ? 0.58 : badgeText.length === 2 ? 0.72 : 0.88;
    return (
      <Text style={{ fontSize: Math.round(size * fontScale), lineHeight: Math.round(size * 1.05), fontWeight: "800", color: langTheme.color }}>
        {badgeText}
      </Text>
    );
  }
  return <Text style={{ fontSize: Math.max(18, Math.round(size * 0.72)) }}>{emoji || "🔹"}</Text>;
}

const PEOPLE_NOUN_FOLDERS = new Set(["people", "relationships", "family", "professions"]);
const ORGANIZATION_FOLDERS = new Set(["organization", "organizations", "organisation", "organisations"]);

function nounFormBadgeTitle(key: NounFormKey, lang: string): string {
  if (lang === "ar-SA") return key === "one" ? "مفرد" : key === "many" ? "جمع" : key === "ones" ? "ملكية المفرد" : "ملكية الجمع";
  return key === "one" ? "One" : key === "many" ? "Many" : key === "ones" ? "One's ('s)" : "Many's (s')";
}

function verbFormBadgeTitle(badge: string, lang: string): string {
  if (lang === "ar-SA") {
    switch (badge) {
      case "1st": return "المضارع (١)";
      case "s": return "المفرد (s)";
      case "2nd": return "الماضي (٢)";
      case "3rd": return "التام (٣)";
      case "4th": return "المستمر (٤)";
      default: return badge;
    }
  }
  if (lang === "ur-PK") {
    switch (badge) {
      case "1st": return "پہلی فارم (1st)";
      case "s": return "s / es فارم";
      case "2nd": return "دوسری فارم (2nd)";
      case "3rd": return "تیسری فارم (3rd)";
      case "4th": return "چوتھی فارم (ing)";
      default: return `${badge} فارم`;
    }
  }
  switch (badge) {
    case "1st": return "1st Form";
    case "s": return "s / es Form";
    case "2nd": return "2nd Form";
    case "3rd": return "3rd Form";
    case "4th": return "4th Form";
    default: return `${badge} Form`;
  }
}

/** "٢ - اثنان (2 - Two)" -> ["٢ - اثنان", "(2 - Two)"]; null when there is no trailing bracket part */
function splitBracketLabel(label: string): [string, string] | null {
  const m = (label || "").trim().match(/^(.+?)\s*(\([^()]*\))\s*$/);
  return m ? [m[1], m[2]] : null;
}

/** Font size that keeps the longest single word on one line inside a tile (never splits "Ankylosaurus"). */
function fitLabelSize(text: string, tileW: number, base: number, maxLines = 2): number {
  const clean = (text || "").trim();
  const longest = clean.split(/\s+/).reduce((m, p) => Math.max(m, p.length), 1);
  const inner = tileW - 16;
  const byWord = inner / (longest * 0.62); // ~0.62em per bold character
  // the whole label fits in maxLines, so it is never pushed past the tile's edges
  const byLines = (inner * maxLines) / (Math.max(1, clean.length) * 0.64);
  return Math.round(Math.max(10, Math.min(base, byWord, byLines)));
}

function SuggestionsPanel({
  label,
  hasSuggestions,
  children,
}: {
  label: string;
  hasSuggestions: boolean;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!hasSuggestions && !expanded) return null;

  return (
    <View style={{ width: "100%" }}>
      <Pressable
        onPress={() => setExpanded((open) => !open)}
        style={styles.suggestCollapsed}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={label}
      >
        <Ionicons name="sparkles" size={17} color={colors.forest} />
        <Text style={styles.suggestHeaderText}>{label}</Text>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={colors.forest} />
      </Pressable>
      {expanded && children}
    </View>
  );
}

export default function AACBoardScreen({ child, tab, onTabChange, onOpenCategories, labels, initialCategoryId }: Props) {
  const { settings, update } = useSettings();
  const lang = settings.language;
  const boardMode = settings.boardMode || "phrase";
  const bilingual = settings.bilingualDisplay || false;
  const voiceType = settings.voiceType || "boy";
  const { width, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Tablets only (both sides 600+; never a phone): a slim top bar and bottom bar so the words get the room
  const tabletBoard = Math.min(width, winH) >= 600;
  // small tablets lying sideways (e.g. 960 x 600): every pixel of height counts
  const shortTablet = tabletBoard && winH < 700;
  // web: the browser window (or the emulated device in DevTools), never wider than the page itself
  const windowWidth = Platform.OS === "web" && typeof window !== "undefined" && window.outerWidth > 0
    ? Math.min(window.outerWidth, width)
    : width;

  // Responsive columns: supports density levels (1, 2, 4, 8, 16, 28, 35+) or window dimensions
  const baseCols = useMemo(() => {
    if (settings.tilesPerRow && settings.tilesPerRow > 0) return settings.tilesPerRow;
    if (child.buttonDensity) {
      if (child.buttonDensity === 1) return 1;
      if (child.buttonDensity === 2) return 2;
      if (child.buttonDensity <= 4) return 2;
      if (child.buttonDensity <= 8) return 3;
      if (child.buttonDensity <= 16) return 4;
      if (child.buttonDensity <= 28) return 6;
      return 7;
    }
    // Fewer, bigger tiles so pictures stay clear for the child
    if (windowWidth >= 1100) return 6; // laptop / desktop
    if (windowWidth >= 560) return 3; // every iPad / tablet (mini 768 up to Pro 12.9" 1024)
    return 2; // phones: two big, clear tiles per row (Settings can choose more)
  }, [windowWidth, settings.boardColumns, settings.tilesPerRow, child.buttonDensity]);

  const preferredCols = Platform.OS === "web"
    ? zoomedBoardColumns(baseCols, width, windowWidth)
    : baseCols;

  // the board's real width (window minus side margins/scrollbar), measured on layout
  const [measuredGridW, setMeasuredGridW] = useState(0);
  const [measuredGridH, setMeasuredGridH] = useState(0);
  const gridW = measuredGridW > 0 ? measuredGridW : width;

  function pathForCategoryId(id: string): string[] {
    const ids: string[] = [];
    let cur = getCategory(id);
    const guard = new Set<string>();
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      ids.unshift(cur.id);
      cur = cur.parentCategoryId ? getCategory(cur.parentCategoryId) : undefined;
    }
    return ids.length ? ids : [id];
  }

  const [ready, setReady] = useState(areCategoriesLoaded);
  const [path, setPath] = useState<string[]>(() => {
    if (initialCategoryId && (!ready || getCategory(initialCategoryId))) return ready ? pathForCategoryId(initialCategoryId) : [initialCategoryId];
    const categoryId = ready ? bottomTabCategories(lang)[0]?.id : undefined;
    return categoryId ? [categoryId] : [];
  });
  useEffect(() => {
    if (initialCategoryId && getCategory(initialCategoryId)) setPath(pathForCategoryId(initialCategoryId));
  }, [initialCategoryId, ready]);
  const [sentence, setSentence] = useState<Chip[]>(() => getStoredSentence<Chip>());
  // the words stay in the bar when going Home and back; only the trash button or a chip's X removes them
  useEffect(() => { storeSentence(sentence); }, [sentence]);
  const [typed, setTyped] = useState(""); // word the child is typing in the sentence box
  const [tick, setTick] = useState(0); // re-read after edits elsewhere
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voiceTarget, setVoiceTarget] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    void ensurePredictionLoaded();
    if (ready) return;
    let active = true;
    ensureCategoriesLoaded().then(() => {
      if (!active) return;
      setReady(true);
      // Auto-select the first category on load so communication cards appear immediately
      const tabs = bottomTabCategories(lang);
      const firstTab = tabs[0];
      // a category picked on the Home screen wins over the default
      if (initialCategoryId && getCategory(initialCategoryId)) setPath(pathForCategoryId(initialCategoryId));
      else if (firstTab?.id) setPath([firstTab.id]);
    });
    return () => { active = false; };
  }, []);

  // Keep the built-in folder/word names in sync with the *actual* current
  // language, independent of whichever screen last toggled it (or of any
  // start-up race between settings hydrating and categories loading) — a
  // stale seedLang at load time could otherwise leave folder names like
  // "Schools"/"Sports" translated even while the app is set to English.
  useEffect(() => {
    if (!ready) return;
    // let the new language paint first; the heavy board re-translation runs right after
    const timer = setTimeout(() => {
      ensureBoardLanguage(lang);
      setTick((n) => n + 1);
    }, 60);
    // The sentence-building strip holds its own frozen copy of each tapped
    // word's text, so it doesn't pick up retranslateSeedBoard's changes to
    // the underlying category data — re-translate the chips in place too,
    // otherwise a phrase spoken in one language stays stuck in it even
    // after the whole rest of the board has switched.
    setSentence((prev) => prev.map((c) => ({ ...c, label: wordLabel(c.label, lang) })));
    return () => clearTimeout(timer);
  }, [ready, lang]);

  const currentId = path[path.length - 1] ?? null;
  const gridScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useLayoutEffect(() => {
    gridScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [currentId]);
  const current = currentId ? getCategory(currentId) : null;
  const folderName = (current?.seedName || current?.name)?.toLowerCase();
  // right-to-left scripts only (Arabic, Urdu) start from the right; English (any case) reads left to right
  const rightAlignedAlphabet =
    folderName === "arabic alphabets" ||
    folderName === "urdu alphabets";
  const pictureOptions = useMemo(() => boardPictureOptions(current), [current, tick]);
  const cols = Math.max(1, Math.min(preferredCols, Math.floor((gridW - 16) / 98)));
  const tileW = (gridW - 16) / cols - 12; // grid side padding 8 + cell padding 6 on each side
  // pictures grow with the tile (1 tile per row = a big picture), only capped on very wide screens
  // TABLETS: two whole rows of tiles always fit in the visible board (the grid's measured height, minus the
  // Suggestions pill and paddings). A tile is then never taller than that; phones keep their natural size.
  // tablets: tiles a little shorter than their width; phones: a touch taller than wide (as before)
  const naturalTileH = tabletBoard ? tileW * 0.86 : tileW / 0.95;
  const tabletRowH = tabletBoard && measuredGridH > 0 ? Math.max(120, Math.floor((measuredGridH - 70) / 2 - 12)) : 0;
  // tablets: names like "٢ - اثنان (2 - Two)" show on two clean lines (main / bracket part) in one font for the folder
  const tabletSplitNames = tabletRowH > 0 && (current?.words ?? []).some((w) => !!splitBracketLabel(wordLabel(w.label, lang)));
  const wordLabelRoom = bilingual
    ? 105
    : tabletRowH
      ? Math.round(Math.min(24, Math.max(14, tabletRowH * 0.14)) * (tabletSplitNames ? 2.35 : 1.3) + 16)
      : 64;
  const cardPicSize = Math.round(
    Math.min(
      340,
      Math.max(40, Math.min(tileW * 0.86, naturalTileH - (tabletBoard ? wordLabelRoom : 38), tabletRowH ? tabletRowH - wordLabelRoom : Infinity)),
    ),
  );
  // folder name bar: always room for two lines, the same on every folder, so pictures line up
  const folderLabelFont = Math.min(22, Math.max(12, tileW * 0.075));
  const folderLabelLine = Math.round(folderLabelFont * 1.25);
  const folderLabelH = folderLabelLine * 2 + 10;
  // folder tile = the category picture across the whole tile (same 1.295 : 1 shape as the Home cards),
  // with the name bar under it; the folder / count pills sit on top of the picture
  const folderPanelH = Math.round(Math.max(60, Math.min(tileW / 1.295, tabletRowH ? tabletRowH - folderLabelH : Infinity)));
  const folderTileH = folderPanelH + folderLabelH;
  const folderAvailH = folderPanelH - 38; // room for a letter / emoji below the top pills
  // picture leaves a clear gap above the name bar (top tab ~30, gap ~14)
  const folderPicSize = Math.round(Math.min(320, Math.max(36, Math.min(tileW * 0.72, folderAvailH))));
  // short tablet rows: the name shrinks with the row, so the picture / letter keeps most of the tile
  const labelBase = tabletRowH ? Math.min(Math.min(24, Math.max(13, tileW * 0.11)), Math.max(14, tabletRowH * 0.14)) : Math.min(24, Math.max(13, tileW * 0.11));
  // tablets: the longest name in the folder decides one font for all its tiles, so the tiles look even
  const tabletFolderFont = useMemo(() => {
    if (!tabletRowH) return 0;
    const parts = (current?.words ?? []).map((w) => {
      const shown = wordLabel(w.label, lang);
      return splitBracketLabel(shown)?.[0] ?? shown;
    });
    const longest = parts.reduce((a, b) => (b.length > a.length ? b : a), "");
    // Arabic / Urdu letters are narrower than Latin ones: measure them as such, so the names are as big as fit
    const perChar = /[؀-ۿ]/.test(longest) ? 0.5 : 0.6;
    const fits = (tileW - 16) / (Math.max(1, longest.length) * perChar);
    return Math.round(Math.max(12.5, Math.min(labelBase, fits)));
  }, [tabletRowH, current, lang, tileW, labelBase, tick]);
  const folders: CustomCategory[] = useMemo(
    () => (currentId ? visibleChildCategories(currentId) : visibleTopLevelCategories()),
    [currentId, ready, tick],
  );
  const rawWords: CustomWord[] = useMemo(() => {
    return current ? sortCategoryWords(current.words.filter((w) => !w.hidden), current.wordSortOrder, lang) : [];
  }, [current, currentId, lang, ready, tick]);

  // the phone's voice is ready before the first tap
  useEffect(() => {
    warmUpSpeech(lang);
  }, [lang]);
  // Arabic / Urdu words of the open folder are fetched ahead, so a tap speaks at once (no download on the tap)
  useEffect(() => {
    if (!ready) return;
    const texts = rawWords.map((w) => (boardMode === "phrase" && w.phrase ? w.phrase : w.label));
    const timer = setTimeout(() => void prefetchWordVoices(texts, lang).catch(() => undefined), 800);
    return () => clearTimeout(timer);
  }, [rawWords, lang, ready, boardMode]);

  const isActionsCategory = useMemo(() => {
    if (!current) return false;
    const isActName = (str: string) => {
      const n = (str || "").trim().toLowerCase();
      return (
        n.includes("action") ||
        n.includes("verb") ||
        n.includes("افعال") ||
        n.includes("أفعال") ||
        n.includes("کام")
      );
    };
    if (isActName(current.name)) return true;
    if (current.parentCategoryId) {
      const parent = getCategory(current.parentCategoryId);
      if (parent && isActName(parent.name)) return true;
    }
    return false;
  }, [current]);

  // Settings > "Verb forms to show": the other forms are hidden everywhere on the board
  const visibleForms = useMemo(
    () => new Set<string>(settings.visibleVerbForms?.length ? settings.visibleVerbForms : ALL_VERB_FORMS),
    [settings.visibleVerbForms],
  );
  const words: CustomWord[] = useMemo(() => {
    // If current shelf has child subcategories/folders and no direct seed words, loose words belong inside those folders
    if (folders.length > 0 && rawWords.length === 0) return [];
    let list = rawWords.filter((w) => !w.verbFormTag || visibleForms.has(w.verbFormTag));
    if (child.buttonDensity && child.buttonDensity > 0) {
      list = rawWords.slice(0, child.buttonDensity);
    }
    return list;
  }, [rawWords, folders.length, child.buttonDensity, visibleForms]);

  // In verb folders each verb shows as ONE box; tapping it opens its forms (1st, s/es, 2nd, 3rd, 4th)
  const verbGroups = useMemo(() => {
    const groups = new Map<string, { forms: Omit<VerbForms, "emoji">; tiles: CustomWord[] }>();
    if (!isActionsCategory) return groups;
    for (const w of words) {
      const en = (canonicalWordEn(w.label) || w.label).toLowerCase().trim();
      const vf = w.verbForms || getVerbForms(en) || generateAllVerbForms(en);
      if (!vf) continue;
      const key = vf.base.toLowerCase();
      const g = groups.get(key);
      if (g) g.tiles.push(w);
      else groups.set(key, { forms: vf, tiles: [w] });
    }
    return groups;
  }, [words, isActionsCategory]);
  const verbKeyOf = (w: CustomWord): string | null => {
    for (const [key, g] of verbGroups) if (g.tiles.includes(w)) return key;
    return null;
  };
  const shownWords: CustomWord[] = useMemo(() => {
    if (verbGroups.size === 0) return words;
    const seen = new Set<string>();
    return words.filter((w) => {
      const key = verbKeyOf(w);
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map((w) => {
      const key = verbKeyOf(w);
      if (!key) return w;
      const g = verbGroups.get(key)!;
      // the 1st form tile stands for the verb (its picture and label)
      return g.tiles.find((t) => t.verbFormTag === "1st") ?? g.tiles.find((t) => detectVerbForm(canonicalWordEn(t.label) || t.label) === "1st") ?? w;
    });
  }, [words, verbGroups]);
  // The verb box that was tapped: a popup shows each of its forms as its own picture box
  const [verbOpen, setVerbOpen] = useState<string | null>(null);
  const isDesktop = width >= 700;
  const verbCols = isDesktop ? 5 : width >= 480 ? 3 : 2;
  const modalMaxWidth = isDesktop ? Math.min(width - 40, 1320) : Math.min(width - 24, 600);
  const colGap = isDesktop ? 12 : 10;
  const cardPadding = isDesktop ? 36 : 24;
  const availableW = modalMaxWidth - cardPadding - (verbCols - 1) * colGap;
  const verbTileW = Math.floor(Math.min(210, Math.max(90, availableW / verbCols)));
  useEffect(() => setVerbOpen(null), [currentId]);
  // the popup is as wide as the boxes it shows (2 forms -> a small card, 5 forms -> a wide one)
  const verbPopupWidth = (count: number) => {
    const cols = Math.max(1, Math.min(count, verbCols));
    return Math.min(modalMaxWidth, Math.max(300, cols * verbTileW + (cols - 1) * colGap + 32 + 8));
  };
  function formRowsFor(key: string) {
    const g = verbGroups.get(key);
    if (!g) return [];
    const { forms, tiles } = g;
    const cap = (str: string) => str.charAt(0).toUpperCase() + str.slice(1);
    const rows: { badge: "1st" | "2nd" | "3rd" | "4th" | "s"; text: string }[] = [
      { badge: "1st", text: cap(forms.base) },
      { badge: "s", text: cap(sFormOf(forms.base)) },
      { badge: "2nd", text: cap(forms.past) },
      { badge: "3rd", text: cap(forms.participle) },
      { badge: "4th", text: cap(forms.continuous) },
    ];
    return rows
      .filter((r) => visibleForms.has(r.badge))
      .map((r) => ({
        ...r,
        // reuse the real tile for that form (keeps its own picture/recording); otherwise speak the form text
        tile: tiles.find((tile) => tile.verbFormTag === r.badge)
          ?? tiles.find((tile) => !tile.verbFormTag &&
            (tile.seedLabel || canonicalWordEn(tile.label) || tile.label).toLowerCase() === r.text.toLowerCase()),
      }));
  }

  const isNounCategory = useMemo(() => {
    if (!current || isActionsCategory) return false;
    let category: CustomCategory | undefined = current;
    const visited = new Set<string>();
    let inPeopleFolder = false;
    while (category && !visited.has(category.id)) {
      visited.add(category.id);
      const name = folderEnglishName(category).toLowerCase();
      if (ORGANIZATION_FOLDERS.has(name) || ORGANIZATION_FOLDERS.has(category.name.trim().toLowerCase())) return true;
      if (name === "people and characters") return inPeopleFolder;
      if (PEOPLE_NOUN_FOLDERS.has(name)) inPeopleFolder = true;
      category = category.parentCategoryId ? getCategory(category.parentCategoryId) ?? undefined : undefined;
    }
    return false;
  }, [current, isActionsCategory]);
  const visibleNounForms = useMemo(
    () => new Set<string>(settings.visibleNounForms?.length ? settings.visibleNounForms : ALL_NOUN_FORMS),
    [settings.visibleNounForms],
  );
  function nounRowsFor(w: CustomWord) {
    if (!isNounCategory || w.verbFormTag) return [];
    const forms = nounFormsOf(canonicalWordEn(w.label) || w.label);
    if (!forms) return [];
    const seen = new Set<string>();
    return forms.filter((r) => {
      if (!visibleNounForms.has(r.key) || seen.has(r.text.toLowerCase())) return false;
      seen.add(r.text.toLowerCase());
      return true;
    });
  }
  const [nounOpen, setNounOpen] = useState<CustomWord | null>(null);
  useEffect(() => setNounOpen(null), [currentId]);
  function tapNounForm(w: CustomWord, key: NounFormKey, text: string) {
    setNounOpen(null);
    // the word itself keeps its own recording; the other forms are spoken
    if (key === "one" && text.toLowerCase() === (canonicalWordEn(w.label) || w.label).toLowerCase()) return tapWord(w);
    tapWord({ ...w, label: text, phrase: text, audioUri: undefined, useTextToSpeech: true });
  }

  function tapVerbForm(key: string, text: string, tile: CustomWord | undefined) {
    setVerbOpen(null);
    if (tile) return tapWord(tile);
    const base = verbGroups.get(key)?.tiles[0];
    if (base) tapWord({ ...base, label: text, phrase: text, audioUri: undefined, useTextToSpeech: true });
  }

  // Preload audio for visible words on the board so sound plays instantaneously without delay
  useEffect(() => {
    if (Platform.OS === "web" && (lang === "ar-SA" || lang === "ur-PK")) {
      const code = lang === "ar-SA" ? "ar" : "ur";
      const timer = setTimeout(() => {
        shownWords.slice(0, 24).forEach((w) => {
          preloadTTS(wordLabel(w.phrase || w.label, lang), code);
        });
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [shownWords, lang]);

  // Preload verb forms when verb popup is opened so tapping any form is instant
  useEffect(() => {
    if (verbOpen && Platform.OS === "web" && (lang === "ar-SA" || lang === "ur-PK")) {
      const code = lang === "ar-SA" ? "ar" : "ur";
      formRowsFor(verbOpen).forEach((r) => {
        preloadTTS(wordLabel(r.text, lang), code);
      });
    }
  }, [verbOpen, lang]);

  // Real-time live sync: recompute whenever caregiver edits, adds, hides, or deletes any word or category
  useEffect(() => {
    const unsub = subscribeCategories(() => {
      setTick((n) => n + 1);
    });
    return unsub;
  }, []);

  // If the open category was deleted or hidden by the caregiver, safely fall back to Core
  useEffect(() => {
    if (ready && currentId) {
      const cat = getCategory(currentId);
      if (!cat || cat.hidden) {
        const tabs = bottomTabCategories(lang);
        const firstTab = tabs[0];
        setPath(firstTab?.id ? [firstTab.id] : []);
      }
    }
  }, [currentId, ready, tick, lang]);

  // Predictive next-word tiles under the sentence strip ("I" -> want, need, like…)
  // worked out at low priority: the next tap (and its voice) never waits for these rows
  const laterSentence = useDeferredValue(sentence);
  const suggestions: CustomWord[] = useMemo(
    () => (ready && laterSentence.length > 0 && !typed.trim() ? suggestionTiles(predictNext(laterSentence.map((c) => c.label)), lang) : []),
    [ready, laterSentence, typed, lang, tick],
  );
  // Categories and sub-categories matching what the child is typing ("food" -> Food and Drinks, "fruit" -> Fruits)
  const categorySearchHits: CategorySearchHit[] = useMemo(
    () => (ready && typed.trim() ? searchCategories(typed, lang) : []),
    [ready, typed, lang, tick],
  );
  const mainCategorySearchHits = useMemo(
    () => categorySearchHits.filter((h) => !h.parentName),
    [categorySearchHits],
  );
  const subCategorySearchHits = useMemo(
    () => categorySearchHits.filter((h) => !!h.parentName),
    [categorySearchHits],
  );
  // Words matching what the child is typing ("co" -> come, cookie…)
  const searchHits: CustomWord[] = useMemo(
    () => (ready && typed.trim() ? searchWords(typed, lang) : []),
    [ready, typed, lang, tick],
  );
  // Google-style whole-phrase suggestions ("I want" -> to eat, more please…)
  const phraseRows: CustomWord[][] = useMemo(
    () =>
      ready && laterSentence.length > 0 && !typed.trim()
        ? predictPhrases(laterSentence.slice(-6).map((c) => c.label)).map((ph) => suggestionTiles(ph, lang))
        : [],
    [ready, laterSentence, typed, lang, tick],
  );

  const sentenceListRef = useRef<FlatList<Chip>>(null);
  const prevSentenceLenRef = useRef(sentence.length);
  useEffect(() => {
    if (sentence.length > prevSentenceLenRef.current) {
      sentenceListRef.current?.scrollToEnd({ animated: false });
    }
    prevSentenceLenRef.current = sentence.length;
  }, [sentence.length]);

  const handleRemoveChip = useCallback((index: number) => {
    tapFeedback();
    setSentence((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const sentencePreviewText = useMemo(() => {
    if (sentence.length === 0) return "";
    const recent = sentence.length > 20 ? sentence.slice(-20) : sentence;
    const prefix = sentence.length > 20 ? "… " : "";
    return prefix + (lang === "en-US"
      ? formatNaturalEnglishSentence(recent.map((c) => wordLabel(c.label, "en-US")))
      : recent.map((c) => wordLabel(c.label, lang)).join(" "));
  }, [sentence, lang]);

  const bottomTabs = useMemo(() => (ready ? bottomTabCategories(lang) : []), [ready, tick, lang]);

  const gridActions = useRef<{ pressWordTile: (w: CustomWord) => void; openFolder: (id: string) => void }>({ pressWordTile: () => {}, openFolder: () => {} });
  const gridCache = useRef<{ deps: unknown[]; el: React.ReactNode } | null>(null);
  const lastTapRef = useRef<{ id: string; time: number }>({ id: "", time: 0 });
  // the tap that opens a folder must not also land on the tile drawn under the finger
  const navigatedAtRef = useRef(0);
  const justNavigated = () => Date.now() - navigatedAtRef.current < 450;

  function speakWords(): SpokenWord[] {
    return sentence.map((c) => ({
      label: wordLabel(c.label, lang),
      phrase: c.phrase || wordLabel(c.label, lang),
      emoji: c.emoji,
      audioUri: c.audioUri,
      useTextToSpeech: c.useTextToSpeech,
    }));
  }

  /** Child taps "Make a word": add straight into the open folder, or a "My Words" folder. */
  function startVoiceAdd() {
    selectFeedback();
    let target = currentId;
    if (!target) {
      const existing = topLevelCategories().find((c) => c.name.toLowerCase() === "my words");
      const folder = existing ?? createBlankCategory({ name: "My Words", icon: "🗣️" });
      target = folder.id;
      setPath([folder.id]);
    }
    setVoiceTarget(target);
    setVoiceOpen(true);
  }

  function tapWord(w: CustomWord) {
    const now = Date.now();
    if (lastTapRef.current.id === w.id && now - lastTapRef.current.time < 250) return;
    lastTapRef.current = { id: w.id, time: now };

    const isPhraseMode = boardMode === "phrase";
    // the voice starts first, before anything else this tap does
    void playWord(
      { label: w.label, phrase: w.phrase, emoji: w.emoji, audioUri: w.audioUri, useTextToSpeech: w.useTextToSpeech },
      lang,
      settings.speechRate,
      voiceType,
      isPhraseMode
    );
    tapFeedback();
    // the sound is handed to the phone first; only then the screen is redrawn and the tap counted
    void whenSpeechSent().then(() => {
      setSentence((prev) => [...prev, toChip(w, prev.length)]);
      setTimeout(() => {
        recordWordUsage(child.id, w.label);
        recordWordUseByWordId(w.id);
      }, 0);
    });
  }

  function toChip(w: CustomWord, idx: number): Chip {
    const rawText = w.phrase || w.label;
    const isAlphaNumTile =
      ["🔡", "🔠", "🔤", "🔢", "🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰"].includes(w.emoji) &&
      /\([^)]+\)$/.test(rawText.trim());
    // Strip the parenthesized pronunciation helper for the sentence strip so clicking a letter/number adds it once cleanly
    const cleanChipLabel = isAlphaNumTile
      ? rawText.trim().replace(/\s*\([^)]*\)\s*$/, "").trim()
      : wordLabel(rawText, lang);
    return {
      id: `${w.id}-${idx}-${Date.now().toString(36).slice(-4)}`,
      label: cleanChipLabel,
      phrase: rawText,
      emoji: w.emoji,
      imageUri: resolveBoardWordPictureUri(w, current) || w.imageUri || getPictogramUrl(canonicalWordEn(rawText)) || undefined,
      isCustom: w.isCustom,
      audioUri: w.audioUri,
      useTextToSpeech: w.useTextToSpeech,
    };
  }

  function addWords(ws: CustomWord[]) {
    if (ws.length === 0) return;
    setSentence((prev) => [...prev, ...ws.map((w, i) => toChip(w, prev.length + i))]);
    if (ws.length === 1) {
      const w = ws[0];
      void playWord(
        { label: w.label, phrase: w.phrase, emoji: w.emoji, audioUri: w.audioUri, useTextToSpeech: w.useTextToSpeech },
        lang,
        settings.speechRate,
        voiceType,
        boardMode === "phrase",
      );
    } else {
      void playSentence(
        ws.map((w) => ({ label: w.label, phrase: w.phrase, audioUri: w.audioUri, useTextToSpeech: w.useTextToSpeech })),
        lang,
        settings.speechRate,
        voiceType,
      );
    }
  }

  /** Typing: every finished word (followed by a space) becomes a picture box. */
  function onTypeChange(v: string) {
    if (/\s/.test(v)) {
      const parts = v.split(/\s+/);
      const rest = parts.pop() ?? "";
      const done = parts.filter(Boolean);
      if (done.length) {
        tapFeedback();
        addWords(done.map((part) => tileForText(part, lang)));
      }
      setTyped(rest);
    } else {
      setTyped(v);
    }
  }

  function submitTyped() {
    const v = typed.trim();
    if (!v) return;
    tapFeedback();
    addWords(v.split(/\s+/).map((part) => tileForText(part, lang)));
    setTyped("");
  }

  function pickSearchHit(w: CustomWord) {
    tapWord(w);
    setTyped("");
  }

  function pickCategorySearchHit(hit: CategorySearchHit) {
    navigatedAtRef.current = Date.now();
    selectFeedback();
    setPath(hit.path);
    setTyped("");
  }

  function pickPhrase(tiles: CustomWord[]) {
    tapFeedback();
    addWords(tiles);
    const text = tiles.map((w) => wordLabel(w.phrase || w.label, lang)).join(" ");
    void playWord({ label: text, phrase: text, useTextToSpeech: true }, lang, settings.speechRate, voiceType, true);
  }

  function removeChipAt(index: number) {
    tapFeedback();
    recordCorrectionUsed(child.id);
    setSentence((prev) => prev.filter((_, i) => i !== index));
  }

  function undoLastChip() {
    if (sentence.length === 0) return;
    tapFeedback();
    recordCorrectionUsed(child.id);
    setSentence((prev) => prev.slice(0, -1));
  }

  /** "I made a mistake" attention action + calm TTS prompt */
  function attentionMistake() {
    selectFeedback();
    recordCorrectionUsed(child.id);
    void playWord({ label: t("iMadeMistake", lang), useTextToSpeech: true }, lang, settings.speechRate, voiceType);
    Alert.alert(t("iMadeMistake", lang), t("undoOrClearMsg", lang), [
      { text: t("closeBtn", lang), style: "cancel" },
      { text: t("undoLastWordBtn", lang), style: "default", onPress: () => undoLastChip() },
      { text: t("clearAllBtn", lang), style: "destructive", onPress: () => setSentence([]) },
    ]);
  }

  function openFolder(id: string) {
    if (justNavigated()) return;
    navigatedAtRef.current = Date.now();
    selectFeedback();
    setPath((p) => [...p, id]);
  }

  function goCrumb(idx: number) {
    setPath((p) => p.slice(0, idx)); // idx 0 = Home
  }

  async function speakSentence() {
    if (sentence.length === 0 || speaking) return;
    tapFeedback();
    setSpeaking(true);
    const labels = sentence.map((c) => wordLabel(c.label, lang));
    recordSentencePlayed(child.id, labels);
    learnSentence(labels);

    // Natural English formatting across categories for daily routine sentences
    const spokenText = lang === "en-US" ? formatNaturalEnglishSentence(labels) : labels.join(" ");

    try {
      const hasMultiLangChip = sentence.some((c) => ["🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰", "🔡", "🔠", "🔢"].includes(c.emoji) && c.phrase && c.phrase !== c.label);
      if (lang === "en-US" && !hasMultiLangChip && !sentence.some((c) => c.audioUri && c.useTextToSpeech !== true)) {
        await playSentence([{ label: spokenText, useTextToSpeech: true }], lang, settings.speechRate, voiceType);
      } else {
        await playSentence(speakWords(), lang, settings.speechRate, voiceType);
      }
    } finally {
      setSpeaking(false);
    }
  }

  function handleBack() {
    navigatedAtRef.current = Date.now();
    tapFeedback();
    if (path.length > 1) {
      setPath((p) => p.slice(0, -1));
      return;
    }
    onTabChange("home");
  }

  function openBottomTab(idOrNull: string | null) {
    if (!idOrNull) return;
    navigatedAtRef.current = Date.now();
    selectFeedback();
    setPath([idOrNull]);
  }

  // web: percentages fill the board exactly (scrollbar/margins included); phone: whole pixels so nothing is clipped
  // (a tile never grows wider than its cell: word tiles take width 100% with no aspectRatio)
  const tileSize = { width: `${100 / cols}%` as const };
  const title = current ? wordLabel(current.name, lang) : t("talk", lang);

  /** a word tile was pressed (verbs / nouns with forms open their popup, other words speak) */
  function pressWordTile(w: CustomWord) {
    const verbKey = verbKeyOf(w);
    if (justNavigated()) return;
    if (verbKey) {
      const rows = formRowsFor(verbKey);
      if (rows.length === 1) return tapVerbForm(verbKey, rows[0].text, rows[0].tile);
      selectFeedback();
      setVerbOpen(verbKey);
      return;
    }
    const nRows = nounRowsFor(w);
    if (nRows.length > 1) {
      selectFeedback();
      setNounOpen(w);
    } else if (nRows.length === 1) tapNounForm(w, nRows[0].key, nRows[0].text);
    else tapWord(w);
  }
  gridActions.current = { pressWordTile, openFolder };

  // The tiles are drawn again only when something they show changes. Adding a word to the sentence
  // used to redraw every tile of the folder (hundreds in big folders), which held the next word's voice back.
  const gridDeps: unknown[] = [
    ready, folders, shownWords, words.length, cols, lang, boardMode, bilingual, visibleForms, visibleNounForms,
    isNounCategory, verbGroups, isActionsCategory, tabletRowH, tabletBoard, tileW, cardPicSize, wordLabelRoom,
    naturalTileH, folderTileH, folderPanelH, folderPicSize, folderLabelH, folderLabelFont, folderLabelLine,
    labelBase, tabletFolderFont, pictureOptions, width, tick,
  ];
  const cachedGrid = gridCache.current;
  let boardGrid: React.ReactNode;
  if (cachedGrid && cachedGrid.deps.length === gridDeps.length && gridDeps.every((d, i) => Object.is(d, cachedGrid.deps[i]))) {
    boardGrid = cachedGrid.el;
  } else {
    boardGrid = !ready ? null : (
        <>
          {folders.map((f) => {
            const c = f.color ?? colors.forest;
            const childCount = f.words?.length || 0;
            return (
              <View key={f.id} style={[styles.cell, tileSize]}>
                <Pressable
                  onPressIn={() => warmBoardCategory(f)}
                  onPress={() => gridActions.current.openFolder(f.id)}
                  style={({ pressed }) => [
                    styles.tile,
                    styles.folderTile,
                    { borderColor: c, backgroundColor: c + "08", aspectRatio: undefined, height: folderTileH },
                    pressed && styles.tilePressed,
                  ]}
                >
                  {categoryPictureFor(f).uri && !categoryPictureFor(f).text ? (
                    // the picture is the folder's background, edge to edge, exactly like a Home card
                    (() => {
                      // German / French / Spanish Numerals: the plain 1-2-3 blocks of "Numerals", without the
                      // "eins" / "un" / "uno" bubble that ran into the count pill
                      const bubbleFolder = /^(german|french|spanish) numerals$/i.test(folderEnglishName(f).trim());
                      const plainNumerals = bubbleFolder
                        ? folders.find((x) => folderEnglishName(x).trim().toLowerCase() === "numerals")
                        : undefined;
                      const uri = (plainNumerals && categoryPictureFor(plainNumerals).uri) || categoryPictureFor(f).uri!;
                      return (
                        <Image
                          source={{ uri }}
                          style={{ position: "absolute", top: 0, left: 0, right: 0, height: folderPanelH }}
                          resizeMode="cover"
                          fadeDuration={0}
                        />
                      );
                    })()
                  ) : null}
                  <View style={styles.folderTopTab}>
                    <View style={[styles.folderTabPill, { backgroundColor: c }]}>
                      <Ionicons name="folder-open" size={13} color="#ffffff" />
                    </View>
                    {childCount > 0 && (
                      <View style={[styles.folderCountPill, { borderColor: c + "40" }]}>
                        <Text style={[styles.folderCountText, width < 560 && { fontSize: 12 }, { color: c }]}>
                          {childCount}
                        </Text>
                      </View>
                    )}
                  </View>
                  <View style={[styles.folderBody, { backgroundColor: categoryPictureFor(f).uri && !categoryPictureFor(f).text ? "transparent" : c + "10" }]}>
                    {verbFolderLetter(f) && !categoryPictureFor(f).uri ? (
                      <View style={[styles.letterBadge, { width: folderPicSize, height: folderPicSize, borderRadius: folderPicSize * 0.24, borderColor: c }]}>
                        <Text style={[styles.letterBadgeText, { color: c, fontSize: Math.round(folderPicSize * 0.66) }]}>
                          {verbFolderLetter(f)}
                        </Text>
                      </View>
                    ) : categoryPictureFor(f).text ? (
                      <View style={[styles.letterBadge, { width: folderPicSize, height: folderPicSize, borderRadius: folderPicSize * 0.24, borderColor: c }]}>
                        <Text style={[styles.letterBadgeText, { color: c, fontSize: Math.round(folderPicSize * 0.36) }]}>
                          {categoryPictureFor(f).text}
                        </Text>
                      </View>
                    ) : categoryPictureFor(f).uri ? (
                      // like the Home cards: the picture fills the folder's width
                      // drawn as the folder's background above; nothing more here
                      null
                    ) : (
                      <Text style={[styles.folderIcon, { fontSize: Math.round(folderPicSize * 0.7) }]}>{f.icon ?? "📁"}</Text>
                    )}
                  </View>
                  <View style={[styles.folderLabelBar, { backgroundColor: c, height: folderLabelH, justifyContent: "center" }]}>
                    <Text
                      style={[styles.folderLabelText, { fontSize: fitLabelSize(wordLabel(f.name, lang), tileW, folderLabelFont), lineHeight: folderLabelLine }]}
                      numberOfLines={2}
                    >
                      {wordLabel(f.name, lang)}
                    </Text>
                  </View>
                </Pressable>
              </View>
            );
          })}
          {shownWords.map((w) => {
            const verbKey = verbKeyOf(w);
            let vTag = isActionsCategory && !verbKey ? (w.verbFormTag || detectVerbForm(w.label)) : null;
            if (vTag) {
              const enLbl = (canonicalWordEn(w.label) || w.label).toLowerCase().trim();
              const vf = getVerbForms(enLbl);
              if (vf && vf.base.toLowerCase() === enLbl) {
                // Base verbs ending in "ing" (sing, bring, ring) are always 1st form
                vTag = "1st";
              } else if (vTag === "1st" && isContinuousForm(enLbl)) {
                vTag = "4th";
              }
            }
            return (
              <View key={w.id} style={[styles.cell, tileSize]}>
                <Pressable
                  onPress={() => gridActions.current.pressWordTile(w)}
                  style={({ pressed }) => [
                    styles.tile,
                    styles.wordTile,
                    // fixed width + no aspectRatio: minHeight must never widen the tile past its cell
                    tabletRowH && tabletRowH < Math.max(naturalTileH, cardPicSize + wordLabelRoom)
                      ? { width: "100%", aspectRatio: undefined, height: tabletRowH }
                      : tabletBoard
                        ? { width: "100%", aspectRatio: undefined, height: Math.max(naturalTileH, cardPicSize + wordLabelRoom) }
                        : { width: "100%", aspectRatio: undefined, minHeight: Math.max(tileW / 0.95, cardPicSize + wordLabelRoom) },
                    pressed && styles.tilePressed,
                  ]}
                >
                  {((verbKey && visibleForms.size > 1) || (!verbKey && nounRowsFor(w).length > 1)) && (
                    <View style={[styles.verbFormBadge, styles.verbFormBadge1st, styles.verbFormsPill]}>
                      <Ionicons name="layers" size={11} color="#047857" />
                      <Text style={[styles.verbFormBadgeText, styles.verbFormBadgeText1st]}>
                        {lang === "ar-SA" ? "التصريفات" : lang === "ur-PK" ? "فارمز" : "Forms"}
                      </Text>
                    </View>
                  )}
                  {/* Verb Form Badge (1st Form, 2nd Form, 3rd Form, 4th Form) */}
                  {vTag && (
                    <View
                      style={[
                        styles.verbFormBadge,
                        vTag === "1st" && styles.verbFormBadge1st,
                        vTag === "2nd" && styles.verbFormBadge2nd,
                        vTag === "3rd" && styles.verbFormBadge3rd,
                        vTag === "4th" && styles.verbFormBadge4th,
                      ]}
                    >
                      <Text
                        style={[
                          styles.verbFormBadgeText,
                          vTag === "1st" && styles.verbFormBadgeText1st,
                          vTag === "2nd" && styles.verbFormBadgeText2nd,
                          vTag === "3rd" && styles.verbFormBadgeText3rd,
                          vTag === "4th" && styles.verbFormBadgeText4th,
                        ]}
                      >
                        {verbFormBadgeTitle(vTag, lang)}
                      </Text>
                    </View>
                  )}
                  {boardMode === "phrase" && w.phrase && w.phrase !== w.label && (
                    <View style={styles.phraseBadge}>
                      <Ionicons name="chatbubble-ellipses" size={10} color="#0284c7" />
                    </View>
                  )}
                  <View style={styles.wordBody}>
                    <CardPic
                      label={w.label}
                      imageUri={w.imageUri}
                      exact={Boolean(w.isCustom && w.imageUri)}
                      {...pictureOptions}
                      pictureFolder={w.isCustom ? undefined : pictureOptions.pictureFolder}
                      pictureWord={w.verbForms?.base || w.seedLabel || w.label}
                      emoji={w.emoji}
                      size={cardPicSize}
                    />
                  </View>
                  <View style={styles.wordLabelBar}>
                    {(() => {
                      const shownLabel = wordLabel(
                        verbKey && !visibleForms.has("1st")
                          ? formRowsFor(verbKey)[0]?.text ?? w.label
                          : !verbKey && !visibleNounForms.has("one") && nounRowsFor(w).length
                            ? nounRowsFor(w)[0].text
                            : w.label,
                        lang,
                      );
                      return (
                        // tablets (fixed row height): the name stays on one line, smaller if needed, so the picture is never pushed out
                        (() => {
                          const split = tabletRowH ? splitBracketLabel(shownLabel) : null;
                          if (split) {
                            // tablets: "٢ - اثنان" on top, "(2 - Two)" smaller below, never mixed on one broken line
                            return (
                              <View style={{ alignItems: "center" }}>
                                <Text style={[styles.wordLabelText, { fontSize: tabletFolderFont }]} numberOfLines={1}>
                                  {split[0]}
                                </Text>
                                <Text style={[styles.wordLabelText, { fontSize: Math.round(tabletFolderFont * 0.8), color: "#475569", fontWeight: "700" }]} numberOfLines={1}>
                                  {split[1]}
                                </Text>
                              </View>
                            );
                          }
                          return (
                            <Text
                              style={[styles.wordLabelText, { fontSize: tabletRowH ? tabletFolderFont : fitLabelSize(shownLabel, tileW, labelBase, 2) }]}
                              numberOfLines={tabletRowH ? 1 : undefined}
                            >
                              {shownLabel}
                            </Text>
                          );
                        })()
                      );
                    })()}
                    {bilingual && (() => {
                      // Settings > Bilingual cards: the word in the other language underneath
                      const shown = verbKey && !visibleForms.has("1st") ? formRowsFor(verbKey)[0]?.text ?? w.label : w.label;
                      const main = wordLabel(shown, lang);
                      const other = lang === "ar-SA" ? canonicalWordEn(shown) : wordLabel(shown, "ar-SA");
                      return other && other.toLowerCase() !== main.toLowerCase() ? (
                        <Text style={styles.wordLabelSecond}>
                          {other}
                        </Text>
                      ) : null;
                    })()}
                  </View>
                </Pressable>
              </View>
            );
          })}
          {folders.length === 0 && words.length === 0 && (
            <View style={{ width: "100%", alignItems: "center", gap: 10, paddingVertical: 12 }}>
              <Mascot mood="thinking" size={70} animate={false} />
              <Text style={styles.emptyBoard}>{t("emptyFolder", lang)}</Text>
            </View>
          )}
        </>
    );
    gridCache.current = { deps: gridDeps, el: boardGrid };
  }

  return (
    <View style={styles.container}>
      <SafeAreaView style={styles.safeArea} edges={["top"]}>
        {/* Top Header */}
        <View style={[styles.header, width < 375 && styles.headerCompact]}>
          <Pressable
            onPress={() => {
              selectFeedback();
              setPath([]);
              onTabChange("home");
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.navBtn}
            accessibilityLabel="Home"
          >
            <Ionicons name="home-outline" size={20} color={colors.forest} />
          </Pressable>

          <Pressable
            onPress={handleBack}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.navBtn}
            accessibilityLabel={t("back", lang)}
          >
            <Ionicons
              name={I18nManager.isRTL ? "arrow-forward" : "arrow-back"}
              size={20}
              color={colors.forest}
            />
          </Pressable>

          <Text
            style={[styles.headerTitle, width < 375 && styles.headerTitleCompact]}
            numberOfLines={width < 560 && /\s/.test(title.trim()) ? 2 : 1}
            // a single long name ("Attributes") shrinks to fit instead of breaking mid-word
            adjustsFontSizeToFit={width < 560 && !/\s/.test(title.trim())}
            minimumFontScale={0.6}
          >
            {title}
          </Text>

          <LangBadge />
        </View>

        {/* Top Sentence Strip (Miniature Cards + Orange Trash Button + Green Speak Button) */}
        <View style={[styles.msgBar, width < 560 && { minHeight: 96, paddingVertical: 6 }, tabletBoard && styles.msgBarTablet]}>
          {/* tablet: sentence and search side by side in one slim row; phone: stacked as before */}
          <View style={tabletBoard ? styles.msgInnerTablet : { flex: 1 }}>
            {sentence.length > 0 && !tabletBoard && (
              <View style={styles.liveSentenceTextWrap}>
                <Ionicons name="chatbubble-ellipses" size={13} color={colors.forest} />
                <Text style={styles.liveSentenceText} numberOfLines={1}>
                  "{sentencePreviewText}"
                </Text>
              </View>
            )}
            {sentence.length === 0 ? (
              <View style={[styles.msgScroll, tabletBoard && { flex: 1.5 }]}>
                <View style={[styles.placeholderWrap, tabletBoard && { paddingVertical: 8 }]}>
                  <Ionicons name="chatbubbles-outline" size={20} color={colors.textLight} />
                  <Text style={styles.msgPlaceholder}>{t("buildSentence", lang)}</Text>
                </View>
              </View>
            ) : (
              <FlatList
                ref={sentenceListRef}
                data={sentence}
                horizontal
                keyExtractor={(item) => item.id}
                showsHorizontalScrollIndicator={false}
                style={tabletBoard ? { flex: 1.5 } : undefined}
                contentContainerStyle={styles.msgScroll}
                keyboardShouldPersistTaps="handled"
                initialNumToRender={10}
                maxToRenderPerBatch={8}
                windowSize={5}
                removeClippedSubviews
                getItemLayout={(_data, index) => {
                  const slotW = width < 560 ? 88 : tabletBoard ? (shortTablet ? 66 : 80) : 114;
                  return { length: slotW, offset: slotW * index, index };
                }}
                renderItem={({ item: c, index: idx }) => {
                  const chipPicSize = width < 560 ? 54 : shortTablet ? 36 : tabletBoard ? 48 : 76;
                  const repeatCount = chipImageRepeatCount(sentence, idx);
                  return (
                    <SentenceChipItem
                      chip={c}
                      idx={idx}
                      repeatCount={repeatCount}
                      chipPicSize={chipPicSize}
                      compactPhone={width < 560}
                      tabletBoard={tabletBoard}
                      shortTablet={shortTablet}
                      labelText={formatSentenceChipLabel(wordLabel(c.label, lang), idx)}
                      onRemove={handleRemoveChip}
                    />
                  );
                }}
              />
            )}
            {/* Type or search a word */}
            <View style={[styles.typeRow, width < 560 && { paddingVertical: 4, minHeight: 40 }, tabletBoard && styles.typeRowTablet]}>
              <Ionicons name="search" size={20} color={colors.textLight} />
              <TextInput
                value={typed}
                onChangeText={onTypeChange}
                onSubmitEditing={submitTyped}
                placeholder={lang === "ar-SA" ? "اكتب كلمة أو ابحث…" : lang === "ur-PK" ? "لفظ لکھیں یا تلاش کریں…" : "Type or search a word…"}
                placeholderTextColor={colors.textLight}
                style={[styles.typeInput, width < 560 && { fontSize: 14 }]}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                blurOnSubmit={false}
              />
              <Pressable
                onPress={submitTyped}
                disabled={!typed.trim()}
                style={[styles.typeAddBtn, !typed.trim() && { opacity: 0.4 }]}
                accessibilityLabel="Add typed word"
              >
                <Ionicons name="add" size={18} color="#ffffff" />
              </Pressable>
            </View>
          </View>

          {/* Action buttons matching the tablet photo */}
          <View style={[styles.msgActions, width < 560 && { flexDirection: "column", gap: 6, marginLeft: 6 }]}>
            <Pressable
              onPress={() => {
                if (sentence.length === 0) return;
                tapFeedback();
                stopSentence();
                setSentence([]);
              }}
              disabled={sentence.length === 0}
              style={[styles.trashBtn, width < 560 && { width: 42, height: 38 }, sentence.length === 0 && styles.btnDisabled]}
              accessibilityLabel={t("clearSentence", lang)}
            >
              <Ionicons name="trash" size={20} color="#ffffff" />
            </Pressable>

            <Pressable
              onPress={speakSentence}
              disabled={sentence.length === 0 || speaking}
              style={[
                styles.speakBtn,
                width < 560 && { width: 42, height: 38 },
                sentence.length === 0 && styles.btnDisabled,
                speaking && styles.speakBtnActive,
              ]}
              accessibilityLabel={t("speakSentence", lang)}
            >
              <Ionicons
                name={speaking ? "volume-high" : "volume-medium"}
                size={24}
                color="#ffffff"
              />
            </Pressable>
          </View>
        </View>

        {/* Tala Subcategory Breadcrumb Bar (phones only: on tablets the header already names the folder and has Back) */}
        {path.length > 1 && !tabletBoard && (
          <View style={styles.breadcrumbBar}>
            <Pressable
              onPress={handleBack}
              style={styles.breadcrumbBackBtn}
              accessibilityLabel="Back to previous category"
            >
              <Ionicons
                name={I18nManager.isRTL ? "arrow-forward" : "arrow-back"}
                size={14}
                color={colors.forest}
              />
              <Text style={styles.breadcrumbBackText}>
                {wordLabel(getCategory(path[path.length - 2])?.name ?? t("back", lang), lang)}
              </Text>
            </Pressable>
            <Ionicons
              name={I18nManager.isRTL ? "chevron-back" : "chevron-forward"}
              size={12}
              color="#94a3b8"
            />
            <View style={styles.breadcrumbCurrentPill}>
              <Text style={styles.breadcrumbCurrentText} numberOfLines={1}>
                {current?.icon ? `${current.icon} ` : ""}{wordLabel(current?.name ?? "", lang)}
              </Text>
              {words.length > 0 && (
                <View style={styles.breadcrumbCountBadge}>
                  <Text style={styles.breadcrumbCountText}>{shownWords.length}</Text>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Live search results: pinned right below the search bar (always visible, scrollable & clickable) */}
        {(mainCategorySearchHits.length > 0 || subCategorySearchHits.length > 0 || searchHits.length > 0) && (
          <ScrollView
            style={[styles.searchResultsBox, { maxHeight: Math.max(240, winH - (width < 560 ? 255 : 200)) }]}
            contentContainerStyle={{ paddingBottom: 14 }}
            showsVerticalScrollIndicator
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {mainCategorySearchHits.length > 0 && (
              <View style={[styles.suggestWrap, { marginHorizontal: 0 }]}>
                <View style={styles.suggestHeader}>
                  <Ionicons name="folder-open" size={17} color={colors.forest} />
                  <Text style={styles.suggestHeaderText}>
                    {lang === "ar-SA" ? "الفئات" : lang === "ur-PK" ? "کیٹیگریز" : "Categories"}
                  </Text>
                </View>
                <View style={styles.searchResultGrid}>
                  {mainCategorySearchHits.map((hit) => (
                    <Pressable
                      key={hit.category.id}
                      onPress={() => pickCategorySearchHit(hit)}
                      style={({ pressed }) => [styles.tile, styles.wordTile, styles.suggestTile, { borderColor: hit.category.color || colors.forest }, pressed && styles.tilePressed]}
                      accessibilityRole="button"
                      accessibilityLabel={hit.name}
                    >
                      <View style={styles.wordBody}>
                        <CardPic label={hit.category.name} imageUri={hit.imageUri} exact emoji={hit.category.icon || "📁"} size={80} />
                      </View>
                      <View style={styles.wordLabelBar}>
                        <Text style={styles.wordLabelText} numberOfLines={1}>
                          {hit.name}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            {subCategorySearchHits.length > 0 && (
              <View style={[styles.suggestWrap, { marginHorizontal: 0 }]}>
                <View style={styles.suggestHeader}>
                  <Ionicons name="albums" size={17} color={colors.forest} />
                  <Text style={styles.suggestHeaderText}>
                    {lang === "ar-SA" ? "الفئات الفرعية" : lang === "ur-PK" ? "ذیلی کیٹیگریز" : "Sub-categories"}
                  </Text>
                </View>
                <View style={styles.searchResultGrid}>
                  {subCategorySearchHits.map((hit) => (
                    <Pressable
                      key={hit.category.id}
                      onPress={() => pickCategorySearchHit(hit)}
                      style={({ pressed }) => [styles.tile, styles.wordTile, styles.suggestTile, { borderColor: hit.category.color || colors.forest }, pressed && styles.tilePressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`${hit.name} (${hit.parentName})`}
                    >
                      <View style={styles.wordBody}>
                        <CardPic label={hit.category.name} imageUri={hit.imageUri} exact emoji={hit.category.icon || "📁"} size={80} />
                      </View>
                      <View style={styles.wordLabelBar}>
                        <Text style={styles.wordLabelText} numberOfLines={1}>
                          {hit.name}
                        </Text>
                        <Text style={{ fontSize: 10, color: colors.textLight, fontWeight: "600" }} numberOfLines={1}>
                          {hit.parentName}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            {searchHits.length > 0 && (
              <View style={[styles.suggestWrap, { marginHorizontal: 0, marginBottom: 0 }]}>
                <View style={styles.suggestHeader}>
                  <Ionicons name="search" size={17} color={colors.forest} />
                  <Text style={styles.suggestHeaderText}>{lang === "ar-SA" ? "كلمات" : lang === "ur-PK" ? "الفاظ" : "Words"}</Text>
                </View>
                <View style={styles.searchResultGrid}>
                  {searchHits.map((w) => (
                    <Pressable
                      key={w.id}
                      onPress={() => pickSearchHit(w)}
                      style={({ pressed }) => [styles.tile, styles.wordTile, styles.suggestTile, pressed && styles.tilePressed]}
                      accessibilityRole="button"
                      accessibilityLabel={wordLabel(w.label, lang)}
                    >
                      <View style={styles.wordBody}>
                        <CardPic label={w.label} imageUri={w.imageUri} exact={Boolean(w.isCustom && w.imageUri)} emoji={w.emoji} size={86} />
                      </View>
                      <View style={styles.wordLabelBar}>
                        <Text style={styles.wordLabelText} numberOfLines={1}>
                          {wordLabel(w.label, lang)}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
          </ScrollView>
        )}

        {/* Main Grid: Responsive AAC cards */}
        <ScrollView
          ref={gridScrollRef}
          style={styles.gridScroll}
          contentContainerStyle={[styles.grid, rightAlignedAlphabet && styles.rightToLeftAlphabetGrid]}
          // Android: tiles scrolled off screen are not drawn, so long folders (163 animals) scroll smoothly
          removeClippedSubviews={Platform.OS === "android"}
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== measuredGridW) setMeasuredGridW(w);
            const h = Math.round(e.nativeEvent.layout.height);
            if (h > 0 && h !== measuredGridH) setMeasuredGridH(h);
          }}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
        >

          <SuggestionsPanel
            label={lang === "ar-SA" ? "اقتراحات" : lang === "ur-PK" ? "تجاویز" : "Suggestions"}
            hasSuggestions={phraseRows.length > 0 || suggestions.length > 0}
          >

            {/* Google-style phrase suggestions: the sentence so far + what could come next, all as boxes */}
            {phraseRows.length > 0 && (
              <View style={styles.suggestWrap}>
                {phraseRows.map((row) => (
                  <Pressable
                    key={row.map((w) => w.id).join("|")}
                    onPress={() => pickPhrase(row)}
                    style={({ pressed }) => [styles.phraseRow, pressed && styles.tilePressed]}
                  >
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.phraseRowInner}>
                      {row.map((w) => (
                        <View key={w.id} style={styles.phraseBox}>
                          <CardPic label={w.label} imageUri={w.imageUri} exact={Boolean(w.isCustom && w.imageUri)} emoji={w.emoji} size={52} />
                          <Text style={styles.phraseBoxText} numberOfLines={1}>
                            {wordLabel(w.label, lang)}
                          </Text>
                        </View>
                      ))}
                    </ScrollView>
                    <Ionicons name="add-circle" size={34} color={colors.forest} />
                  </Pressable>
                ))}
              </View>
            )}

            {/* Next-word suggestions, shown as board tiles */}
            {suggestions.length > 0 && (
              <View style={styles.suggestWrap}>
                <View style={styles.suggestHeader}>
                  <Ionicons name="bulb" size={17} color={colors.forest} />
                  <Text style={styles.suggestHeaderText}>{lang === "ar-SA" ? "الكلمة التالية" : lang === "ur-PK" ? "اگلا لفظ" : "Next word"}</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestScroll}>
                  {suggestions.map((w) => (
                    <Pressable
                      key={w.id}
                      onPress={() => tapWord(w)}
                      style={({ pressed }) => [styles.tile, styles.wordTile, styles.suggestTile, pressed && styles.tilePressed]}
                      accessibilityLabel={wordLabel(w.label, lang)}
                    >
                      <View style={styles.wordBody}>
                        <CardPic label={w.label} imageUri={w.imageUri} exact={Boolean(w.isCustom && w.imageUri)} emoji={w.emoji} size={86} />
                      </View>
                      <View style={styles.wordLabelBar}>
                        <Text style={styles.wordLabelText} numberOfLines={1}>
                          {wordLabel(w.label, lang)}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
          </SuggestionsPanel>
          {boardGrid}
        </ScrollView>
      </SafeAreaView>

      {/* Verb forms popup: 1st, s/es, 2nd, 3rd, 4th — each its own picture box */}
      <Modal visible={!!verbOpen && verbGroups.has(verbOpen)} transparent animationType="fade" onRequestClose={() => setVerbOpen(null)}>
        <Pressable style={styles.verbModalBackdrop} onPress={() => setVerbOpen(null)}>
          <Pressable
            style={[styles.verbModalCard, { maxWidth: modalMaxWidth, width: verbPopupWidth(verbOpen ? formRowsFor(verbOpen).length : verbCols) }]}
            onPress={() => {}}
          >
            <View style={styles.verbModalHeader}>
              <Text style={styles.verbModalTitle} numberOfLines={1}>
                {verbOpen ? wordLabel(formRowsFor(verbOpen)[0]?.text ?? "", lang) : ""}
              </Text>
              <Pressable onPress={() => setVerbOpen(null)} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close-circle" size={30} color="#94a3b8" />
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={[
                styles.verbModalGrid,
                { gap: colGap, flexWrap: isDesktop ? "nowrap" : "wrap" },
              ]}
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              bounces={false}
            >
              {verbOpen &&
                formRowsFor(verbOpen).map((r) => {
                  const group = verbGroups.get(verbOpen)!;
                  const base = group.tiles.find((tile) => tile.verbFormTag === "1st")
                    ?? group.tiles.find((tile) => (tile.seedLabel || canonicalWordEn(tile.label) || tile.label).toLowerCase() === group.forms.base.toLowerCase())
                    ?? group.tiles[0];
                  const pic = r.tile ?? base;
                  return (
                    <Pressable
                      key={r.badge}
                      onPress={() => tapVerbForm(verbOpen, r.text, r.tile)}
                      style={({ pressed }) => [
                        styles.verbModalTile,
                        { width: verbTileW, minHeight: Math.round(verbTileW * 1.3) },
                        pressed && styles.tilePressed,
                      ]}
                    >
                      <View
                        style={[
                          styles.verbModalTileBadge,
                          r.badge === "1st" && styles.verbFormBadge1st,
                          r.badge === "2nd" && styles.verbFormBadge2nd,
                          r.badge === "3rd" && styles.verbFormBadge3rd,
                          r.badge === "4th" && styles.verbFormBadge4th,
                          r.badge === "s" && styles.verbFormBadgeS,
                        ]}
                      >
                        <Text
                          style={[
                            styles.verbModalTileBadgeText,
                            r.badge === "1st" && styles.verbFormBadgeText1st,
                            r.badge === "2nd" && styles.verbFormBadgeText2nd,
                            r.badge === "3rd" && styles.verbFormBadgeText3rd,
                            r.badge === "4th" && styles.verbFormBadgeText4th,
                            r.badge === "s" && styles.verbFormBadgeTextS,
                          ]}
                          numberOfLines={1}
                        >
                          {verbFormBadgeTitle(r.badge, lang)}
                        </Text>
                      </View>
                      <View style={styles.verbModalTilePicWrap}>
                        <CardPic
                          label={pic.label}
                          imageUri={pic.imageUri || base.imageUri}
                          exact={Boolean((pic.isCustom && pic.imageUri) || (base.isCustom && base.imageUri))}
                          pictureFolder={base.isCustom ? undefined : folderName}
                          pictureWord={base.verbForms?.base || base.seedLabel || base.label}
                          emoji={pic.emoji}
                          size={Math.round(Math.min(verbTileW * 0.86, 190))}
                          crisp
                          softenRed={true}
                        />
                      </View>
                      <View style={styles.verbModalTileLabelBar}>
                        <Text
                          style={[
                            styles.verbModalTileLabelText,
                            { fontSize: Math.round(Math.min(18, Math.max(13, verbTileW * 0.095))) },
                          ]}
                        >
                          {wordLabel(r.text, lang)}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Noun forms popup: Apple · Apples · Apple's · Apples' — each its own picture box */}
      <Modal visible={!!nounOpen} transparent animationType="fade" onRequestClose={() => setNounOpen(null)}>
        <Pressable style={styles.verbModalBackdrop} onPress={() => setNounOpen(null)}>
          <Pressable
            style={[styles.verbModalCard, { maxWidth: modalMaxWidth, width: verbPopupWidth(nounOpen ? nounRowsFor(nounOpen).length : verbCols) }]}
            onPress={() => {}}
          >
            <View style={styles.verbModalHeader}>
              <Text style={styles.verbModalTitle} numberOfLines={1}>
                {nounOpen ? wordLabel(nounOpen.label, lang) : ""}
              </Text>
              <Pressable onPress={() => setNounOpen(null)} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close-circle" size={30} color="#94a3b8" />
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={[styles.verbModalGrid, { gap: colGap, flexWrap: isDesktop ? "nowrap" : "wrap" }]}
              showsVerticalScrollIndicator={false}
              showsHorizontalScrollIndicator={false}
              bounces={false}
            >
              {nounOpen &&
                nounRowsFor(nounOpen).map((r) => (
                  <Pressable
                    key={r.key}
                    onPress={() => tapNounForm(nounOpen, r.key, r.text)}
                    style={({ pressed }) => [styles.verbModalTile, { width: verbTileW, minHeight: Math.round(verbTileW * 1.3) }, pressed && styles.tilePressed]}
                  >
                    <View
                      style={[
                        styles.verbModalTileBadge,
                        r.key === "one" && styles.verbFormBadge1st,
                        r.key === "many" && styles.verbFormBadgeS,
                        r.key === "ones" && styles.verbFormBadge2nd,
                        r.key === "manys" && styles.verbFormBadge3rd,
                      ]}
                    >
                      <Text
                        style={[
                          styles.verbModalTileBadgeText,
                          r.key === "one" && styles.verbFormBadgeText1st,
                          r.key === "many" && styles.verbFormBadgeTextS,
                          r.key === "ones" && styles.verbFormBadgeText2nd,
                          r.key === "manys" && styles.verbFormBadgeText3rd,
                        ]}
                        numberOfLines={1}
                      >
                        {nounFormBadgeTitle(r.key, lang)}
                      </Text>
                    </View>
                    <View style={styles.verbModalTilePicWrap}>
                      <MultiCountView
                        count={r.key === "many" || r.key === "manys" ? 2 : 1}
                        size={Math.round(Math.min(verbTileW * 0.86, 190))}
                        renderItem={(itemSize) => (
                          <CardPic
                            {...pictureOptions}
                            label={nounOpen.label}
                            imageUri={nounOpen.imageUri}
                            exact={Boolean(nounOpen.isCustom && nounOpen.imageUri)}
                            pictureFolder={nounOpen.isCustom ? undefined : pictureOptions.pictureFolder}
                            pictureWord={nounOpen.verbForms?.base || nounOpen.seedLabel || nounOpen.label}
                            emoji={nounOpen.emoji}
                            size={itemSize}
                          />
                        )}
                      />
                    </View>
                    <View style={styles.verbModalTileLabelBar}>
                      <Text
                        style={[styles.verbModalTileLabelText, { fontSize: Math.round(Math.min(18, Math.max(13, verbTileW * 0.095))) }]}
                      >
                        {wordLabel(r.text, lang)}
                      </Text>
                    </View>
                  </Pressable>
                ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Main navigation TabBar */}
      <TabBar active={tab} onChange={onTabChange} labels={labels} />

      <AddByVoiceScreen
        visible={voiceOpen}
        presetCategoryId={voiceTarget}
        childMode
        onClose={() => setVoiceOpen(false)}
        onSaved={() => setTick((t) => t + 1)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#f4f6f8",
  },
  safeArea: {
    flex: 1,
  },

  // Header
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  headerCompact: { paddingHorizontal: 8, gap: 5 },
  navBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  navBtnGhost: { backgroundColor: "transparent", borderColor: "transparent" },
  headerTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 18,
    fontWeight: "800",
    color: colors.textDark,
    marginLeft: 4,
  },
  headerTitleCompact: { fontSize: 15, marginLeft: 0 },
  mistakeHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: colors.orangeDeep,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  mistakeHeaderBtnText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "800",
  },
  mistakeHeaderBtnCompact: { minHeight: 36, justifyContent: "center" },
  voiceHeaderBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.forest,
    alignItems: "center",
    justifyContent: "center",
  },

  // Sentence Strip
  msgBar: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 14,
    marginBottom: 6,
    paddingHorizontal: 8,
    paddingVertical: 8,
    backgroundColor: "#ffffff",
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
    minHeight: 132,
  },
  msgScroll: {
    alignItems: "center",
    paddingRight: 6,
    paddingLeft: 4,
    flexGrow: 1,
  },
  placeholderWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 14,
    paddingLeft: 6,
  },
  msgPlaceholder: {
    color: colors.textLight,
    fontSize: 14,
    fontWeight: "600",
  },
  liveSentenceTextWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 4,
  },
  liveSentenceText: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.forestDark,
    fontStyle: "italic",
  },

  // Next-word suggestion row
  searchResultsBox: {
    marginHorizontal: 14,
    marginBottom: 6,
    padding: 10,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    zIndex: 50,
    elevation: 6,
  },
  searchResultGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  suggestWrap: {
    marginHorizontal: 10,
    marginBottom: 6,
  },
  suggestHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  suggestHeaderText: {
    fontSize: 15,
    fontWeight: "800",
    color: colors.forestDark,
  },
  suggestScroll: {
    gap: 8,
    paddingRight: 8,
  },
  suggestTile: {
    width: 122,
    aspectRatio: undefined,
    height: 140,
  },

  suggestCollapsed: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginHorizontal: 10,
    marginBottom: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: "#ffffff",
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
  },
  // Type / search box in the sentence strip
  typeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 6,
    marginHorizontal: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  // tablet: one slim row = sentence (left, wider) + search (right) + buttons
  msgBarTablet: { minHeight: 0, paddingVertical: 6, marginBottom: 4 },
  msgInnerTablet: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  typeRowTablet: { flex: 1, marginTop: 0, marginHorizontal: 0, minHeight: 50 },
  typeInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 17,
    fontWeight: "600",
    color: colors.textDark,
  },
  typeAddBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.forest,
    alignItems: "center",
    justifyContent: "center",
  },
  // Google-style phrase suggestion rows
  phraseRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#ffffff",
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginBottom: 6,
  },
  phraseRowInner: {
    gap: 8,
    alignItems: "center",
  },
  phraseBox: {
    width: 92,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.forest,
    backgroundColor: "#ffffff",
  },
  phraseBoxCtx: {
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  phraseBoxText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#0f172a",
    marginTop: 2,
    paddingHorizontal: 2,
  },

  // Mini Card in Sentence Strip
  miniCard: {
    width: 104,
    height: 116,
    borderRadius: 10,
    backgroundColor: "#ffffff",
    borderWidth: 1.5,
    borderColor: "#cbd5e1",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
    paddingHorizontal: 2,
    marginRight: 10,
    position: "relative",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  miniCardMedia: {
    flex: 1,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
  },
  miniCardText: {
    fontSize: 14.5,
    fontWeight: "800",
    color: "#1e293b",
    textAlign: "center",
    width: "100%",
  },
  miniCardClose: {
    position: "absolute",
    top: -5,
    right: -5,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.orangeDeep,
    borderWidth: 1.5,
    borderColor: "#ffffff",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },

  // Strip Action Buttons
  msgActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 6,
  },
  trashBtn: {
    width: 44,
    height: 52,
    borderRadius: 12,
    backgroundColor: colors.orangeDeep,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 3,
  },
  speakBtn: {
    width: 58,
    height: 52,
    borderRadius: 12,
    backgroundColor: "#10b981",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 4,
  },
  speakBtnActive: {
    backgroundColor: "#059669",
    transform: [{ scale: 1.05 }],
  },
  btnDisabled: {
    opacity: 0.35,
  },

  // Grid
  gridScroll: {
    flex: 1,
  },
  // 14 px from the screen edges and 12 px between tiles, in line with the sentence card above
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 20,
  },
  rightToLeftAlphabetGrid: {
    flexDirection: "row-reverse",
  },
  cell: {
    padding: 6,
  },
  tile: {
    aspectRatio: 0.95,
    borderRadius: 20,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    backgroundColor: "#ffffff",
    overflow: "hidden",
    shadowOpacity: 0,
    elevation: 0,
  },
  tilePressed: {
    transform: [{ scale: 0.95 }],
    borderColor: colors.forest,
  },

  // Word card styles
  wordTile: {
    backgroundColor: "#ffffff",
  },
  wordBody: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
    padding: 0,
    overflow: "hidden",
  },
  wordLabelBar: {
    flexShrink: 0,
    paddingVertical: 6,
    paddingHorizontal: 4,
    alignItems: "stretch",
    backgroundColor: "#f8fafc",
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
  },
  wordLabelSecond: { color: "#475569", fontWeight: "700", fontSize: 14, textAlign: "center", marginTop: 1 },
  wordLabelText: {
    color: "#0f172a",
    fontWeight: "800",
    fontSize: 18,
    textAlign: "center",
  },

  // Folder card styles
  folderTile: {
    borderWidth: 2,
  },
  folderTopTab: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    paddingTop: 5,
  },
  folderTabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
  },
  folderTabPillText: {
    color: "#ffffff",
    fontSize: 11.5,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  folderCountPill: {
    minWidth: 26,
    alignItems: "center",
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
    borderWidth: 1.5,
    backgroundColor: "rgba(255,255,255,0.9)",
  },
  folderCountText: {
    fontSize: 14,
    fontWeight: "800",
  },
  letterBadge: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
  },
  letterBadgeText: {
    fontWeight: "900",
  },
  folderBody: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  folderIcon: {
    fontSize: 36,
  },
  folderLabelBar: {
    paddingVertical: 5,
    paddingHorizontal: 3,
    alignItems: "center",
  },
  folderLabelText: {
    color: "#ffffff",
    fontWeight: "800",
    fontSize: 14,
    textAlign: "center",
  },
  emptyBoard: {
    color: colors.textLight,
    fontSize: 14,
    textAlign: "center",
    padding: 36,
    width: "100%",
  },

  // Category Tab Bar at bottom
  bottomBar: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 8,
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 12,
  },
  bottomRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    gap: 6,
  },
  bottomTab: {
    alignItems: "center",
    width: 100,
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 2,
    position: "relative",
  },
  // tablets: a slim chip, icon beside the name on one line
  bottomTabTablet: { width: "auto", flexDirection: "row", gap: 8, paddingVertical: 5, paddingHorizontal: 10 },
  bottomTabActive: {
    backgroundColor: "#f1f5f9",
  },
  bottomTabIcon: {
    width: 58,
    height: 58,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#f1f5f9",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  bottomTabLabel: {
    fontSize: 14.5,
    fontWeight: "700",
    color: colors.textDark,
    textAlign: "center",
  },
  activeIndicator: {
    position: "absolute",
    bottom: 0,
    left: 12,
    right: 12,
    height: 3,
    borderRadius: 2,
  },

  // Verb Form Pill Badge (1st Form, 2nd Form, 3rd Form, 4th Form)
  verbFormBadge: {
    position: "absolute",
    top: 5,
    left: 5,
    zIndex: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
  },
  verbFormBadge1st: {
    backgroundColor: "#ecfdf5",
    borderColor: "#a7f3d0",
  },
  verbFormBadge2nd: {
    backgroundColor: "#f0f9ff",
    borderColor: "#bae6fd",
  },
  verbFormBadge3rd: {
    backgroundColor: "#faf5ff",
    borderColor: "#e9d5ff",
  },
  verbFormBadge4th: {
    backgroundColor: "#fffbeb",
    borderColor: "#fde68a",
  },
  verbFormBadgeText: {
    fontSize: 8.5,
    fontWeight: "800",
    letterSpacing: 0.2,
  },
  verbFormBadgeText1st: {
    color: "#065f46",
  },
  verbFormBadgeText2nd: {
    color: "#0369a1",
  },
  verbFormBadgeText3rd: {
    color: "#6b21a8",
  },
  verbFormBadgeText4th: {
    color: "#b45309",
  },
  verbFormBadgeS: { backgroundColor: "#fdf2f8", borderColor: "#fbcfe8" },
  verbFormBadgeTextS: { color: "#be185d" },
  verbFormsPill: { flexDirection: "row", alignItems: "center", gap: 3 },
  verbModalBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.48)", alignItems: "center", justifyContent: "center", padding: 12 },
  verbModalCard: { width: "100%", backgroundColor: "#f1f5f9", borderRadius: 24, padding: 16, gap: 12, maxHeight: "88%", alignSelf: "center" },
  verbModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4, paddingBottom: 4 },
  verbModalTitle: { flex: 1, fontSize: 26, fontWeight: "900", color: colors.textDark },
  verbPopBadge: { top: 8, left: 8, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  verbPopBadgeText: { fontSize: 13 },
  verbModalGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", paddingVertical: 4 },
  verbModalTile: {
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    backgroundColor: "#ffffff",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 3,
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
  },
  verbModalTileBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: "center",
    marginBottom: 2,
  },
  verbModalTileBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
  },
  verbModalTilePicWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 0,
    overflow: "hidden",
    minHeight: 65,
  },
  verbModalTileLabelBar: {
    width: "100%",
    paddingVertical: 6,
    paddingHorizontal: 4,
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderTopWidth: 1,
    borderTopColor: "#f1f5f9",
  },
  verbModalTileLabelText: {
    color: "#0f172a",
    fontWeight: "800",
    textAlign: "center",
  },

  // Tala Subcategory Breadcrumb Navigation Bar
  breadcrumbBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: "#f8fafc",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
    gap: 8,
  },
  breadcrumbBackBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  breadcrumbBackText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: colors.forest,
  },
  breadcrumbCurrentPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#e0f2fe",
  },
  breadcrumbCurrentText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: "#0369a1",
  },
  breadcrumbCountBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    backgroundColor: "#0284c7",
  },
  breadcrumbCountText: {
    fontSize: 9.5,
    fontWeight: "800",
    color: "#ffffff",
  },

  editCategoriesHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.forest,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    gap: 4,
  },
  editCategoriesHeaderBtnText: {
    color: "#ffffff",
    fontSize: 11.5,
    fontWeight: "700",
  },
  breadcrumbEditBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#bae6fd",
    marginLeft: "auto",
  },
  breadcrumbEditText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#0284c7",
  },
  phraseBadge: {
    position: "absolute",
    top: 4,
    right: 4,
    zIndex: 2,
    backgroundColor: "#e0f2fe",
    borderRadius: 6,
    padding: 2,
  },
  secondaryLabelText: {
    fontSize: 10,
    fontWeight: "600",
    color: colors.forest,
    marginTop: 1,
  },
});
