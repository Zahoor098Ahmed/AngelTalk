import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Pressable, ScrollView, FlatList, StyleSheet, TextInput, useWindowDimensions } from "react-native";
import Text from "./AppText";
import { Ionicons } from "@expo/vector-icons";
import SmartImage from "./SmartImage";
import MultiCountView from "./MultiCountView";
import { chipImageRepeatCount } from "../modules/nounForms";
import { useSettings } from "../context/SettingsContext";
import { t, wordLabel, canonicalWordEn } from "../modules/i18n";
import { getPictogramUrl } from "../modules/aacPictograms";
import { resolveBoardWordPictureUri } from "../modules/boardPictureLoading";
import { searchCategories, searchWords, tileForText, type CategorySearchHit } from "../modules/wordPrediction";
import { playSentence, playWord, stopSentence, type SpokenWord } from "../modules/audio";
import { selectFeedback, tapFeedback } from "../modules/haptics";
import { formatSentenceChipLabel, getStoredSentence, storeSentence } from "../modules/sentenceStore";
import { areCategoriesLoaded, ensureCategoriesLoaded, subscribeCategories } from "../modules/customCategories";
import type { CustomWord } from "../types";
import { colors } from "../theme";

interface Chip extends SpokenWord {
  id: string;
  emoji: string;
  imageUri?: string;
}

const HomeChipItem = memo(function HomeChipItem({
  chip,
  idx,
  repeatCount,
  imgSize,
  phone,
  tablet,
  short,
  labelText,
  onRemove,
}: {
  chip: Chip;
  idx: number;
  repeatCount: number;
  imgSize: number;
  phone: boolean;
  tablet: boolean;
  short: boolean;
  labelText: string;
  onRemove: (idx: number) => void;
}) {
  const outsideParen = (chip.label || "").trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  const leadSymbol = outsideParen.split(/\s*-\s*/)[0].trim();
  const isLetterOrNum =
    /^([a-zA-Z\u00C0-\u017F\u0621-\u064A\u0679-\u06D3]|\d{1,3}|[\u0660-\u0669\u06F0-\u06F9]{1,3}|\d{1,2}(st|nd|rd|th))$/i.test(leadSymbol) &&
    ["🔡", "🔠", "🔤", "🔢", "🇫🇷", "🇪🇸", "🇩🇪", "🇸🇦", "🇵🇰"].includes(chip.emoji || "");
  const showGlyph = isLetterOrNum || (!chip.imageUri && /^([a-z]|\d{1,3})$/i.test((chip.label || "").trim()));
  const glyphText = isLetterOrNum ? leadSymbol : (chip.label || "").trim();
  const glyphColor =
    chip.emoji === "🇩🇪"
      ? "#b45309"
      : chip.emoji === "🇫🇷"
      ? "#1d4ed8"
      : chip.emoji === "🇪🇸"
      ? "#be123c"
      : chip.emoji === "🇸🇦"
      ? "#047857"
      : chip.emoji === "🇵🇰"
      ? "#166534"
      : "#2f5fb3";

  return (
    <View
      style={[
        styles.card,
        phone && { width: 78, height: 90 },
        tablet && (short ? { width: 60, height: 62, marginRight: 6 } : { width: 72, height: 78, marginRight: 8 }),
      ]}
    >
      <View style={styles.cardMedia}>
        <MultiCountView
          count={repeatCount}
          size={imgSize}
          renderItem={(itemSize) =>
            showGlyph ? (
              <Text
                style={{
                  fontSize: Math.round(itemSize * (glyphText.length >= 3 ? 0.42 : glyphText.length === 2 ? 0.56 : 0.72)),
                  fontWeight: "900",
                  color: glyphColor,
                  textAlign: "center",
                }}
              >
                {glyphText}
              </Text>
            ) : chip.imageUri ? (
              <SmartImage source={{ uri: chip.imageUri }} style={{ width: itemSize, height: itemSize }} resizeMode="contain" />
            ) : (
              <Text style={{ fontSize: itemSize * 0.6 }}>{chip.emoji}</Text>
            )
          }
        />
      </View>
      <Text style={[styles.cardText, (phone || tablet) && { fontSize: 11.5 }]} numberOfLines={1}>{labelText}</Text>
      <Pressable
        onPress={() => onRemove(idx)}
        style={styles.cardClose}
        hitSlop={{ top: 8, left: 8, right: 8, bottom: 8 }}
        accessibilityLabel={`Remove ${labelText}`}
      >
        <Ionicons name="close" size={12} color="#ffffff" />
      </Pressable>
    </View>
  );
});

interface Props {
  onOpenCategory?: (categoryId: string) => void;
}

/** The same sentence bar as on the Talk board, shown on Home too. Both share one stored sentence. */
export default function HomeSentenceBar({ onOpenCategory }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const { width, height } = useWindowDimensions();
  const phone = width < 560;
  // same rule as the Talk board: on tablets and computers the sentence and the search box sit side by side in one slim row
  const tablet = Math.min(width, height) >= 600;
  const short = tablet && height < 700;
  const [ready, setReady] = useState(areCategoriesLoaded);
  const [tick, setTick] = useState(0);
  const [sentence, setSentence] = useState<Chip[]>(() => getStoredSentence<Chip>());
  const [typed, setTyped] = useState("");
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    const unsub = subscribeCategories(() => {
      setReady(true);
      setTick((n) => n + 1);
    });
    void ensureCategoriesLoaded().then(() => {
      setReady(true);
      setTick((n) => n + 1);
    });
    return unsub;
  }, []);

  useEffect(() => { storeSentence(sentence); }, [sentence]);

  const categoryHits: CategorySearchHit[] = useMemo(
    () => (ready && typed.trim() ? searchCategories(typed, lang) : []),
    [ready, typed, lang, tick],
  );
  const mainCategoryHits = useMemo(() => categoryHits.filter((h) => !h.parentName), [categoryHits]);
  const subCategoryHits = useMemo(() => categoryHits.filter((h) => !!h.parentName), [categoryHits]);
  const wordHits: CustomWord[] = useMemo(
    () => (ready && typed.trim() ? searchWords(typed, lang) : []),
    [ready, typed, lang, tick],
  );

  function toChip(w: CustomWord, idx: number): Chip {
    const rawText = w.phrase || w.label;
    return {
      id: `${w.id}-${idx}-${Date.now().toString(36).slice(-4)}`,
      label: wordLabel(rawText, lang),
      phrase: rawText,
      emoji: w.emoji,
      imageUri: resolveBoardWordPictureUri(w) || w.imageUri || getPictogramUrl(canonicalWordEn(rawText)) || undefined,
      audioUri: w.audioUri,
      useTextToSpeech: w.useTextToSpeech,
    };
  }

  function addWords(words: CustomWord[]) {
    if (words.length === 0) return;
    setSentence((prev) => [...prev, ...words.map((w, i) => toChip(w, prev.length + i))]);
    if (words.length === 1) {
      const w = words[0];
      void playWord(
        { label: w.label, phrase: w.phrase, emoji: w.emoji, audioUri: w.audioUri, useTextToSpeech: w.useTextToSpeech },
        lang,
        settings.speechRate,
        settings.voiceType || "boy",
      );
    } else {
      void playSentence(
        words.map((w) => ({ label: w.label, phrase: w.phrase, audioUri: w.audioUri, useTextToSpeech: w.useTextToSpeech })),
        lang,
        settings.speechRate,
        settings.voiceType || "boy",
      );
    }
  }

  function onTypeChange(v: string) {
    if (/\s/.test(v)) {
      const parts = v.split(/\s+/);
      const rest = parts.pop() ?? "";
      const done = parts.filter(Boolean);
      if (done.length) {
        tapFeedback();
        addWords(done.map((p) => tileForText(p, lang)));
      }
      setTyped(rest);
    } else setTyped(v);
  }

  function submitTyped() {
    const v = typed.trim();
    if (!v) return;
    tapFeedback();
    addWords(v.split(/\s+/).map((p) => tileForText(p, lang)));
    setTyped("");
  }

  async function speak() {
    if (sentence.length === 0 || speaking) return;
    tapFeedback();
    setSpeaking(true);
    try {
      const hasOwnAudio = sentence.some((c) => c.audioUri && c.useTextToSpeech !== true);
      const words: SpokenWord[] = hasOwnAudio
        ? sentence
        : [{ label: sentence.map((c) => wordLabel(c.label, lang)).join(" "), useTextToSpeech: true }];
      await playSentence(words, lang, settings.speechRate, settings.voiceType || "boy");
    } finally {
      setSpeaking(false);
    }
  }

  const listRef = useRef<FlatList<Chip>>(null);
  const prevLenRef = useRef(sentence.length);
  useEffect(() => {
    if (sentence.length > prevLenRef.current) {
      listRef.current?.scrollToEnd({ animated: false });
    }
    prevLenRef.current = sentence.length;
  }, [sentence.length]);

  const handleRemoveChip = useCallback((idx: number) => {
    tapFeedback();
    setSentence((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const empty = sentence.length === 0;
  const imgSize = phone ? 54 : short ? 36 : tablet ? 48 : 76;
  const placeholder =
    lang === "ar-SA" ? "اكتب كلمة أو ابحث…" : lang === "ur-PK" ? "لفظ لکھیں یا تلاش کریں…" : "Type or search a word…";

  return (
    <View>
      <View style={[styles.bar, phone && { minHeight: 96, paddingVertical: 6 }, tablet && styles.barTablet]}>
      <View style={tablet ? styles.innerTablet : { flex: 1 }}>
        {empty ? (
          <View style={[styles.scroll, tablet && { flex: 1.5 }]}>
            <View style={[styles.placeholderWrap, tablet && { paddingVertical: 8 }]}>
              <Ionicons name="chatbubbles-outline" size={20} color={colors.textLight} />
              <Text style={styles.placeholder}>{t("buildSentence", lang)}</Text>
            </View>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={sentence}
            horizontal
            keyExtractor={(item) => item.id}
            showsHorizontalScrollIndicator={false}
            style={tablet ? { flex: 1.5 } : undefined}
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={5}
            removeClippedSubviews
            getItemLayout={(_data, index) => {
              const slotW = phone ? 88 : tablet ? (short ? 66 : 80) : 114;
              return { length: slotW, offset: slotW * index, index };
            }}
            renderItem={({ item: c, index: idx }) => (
              <HomeChipItem
                chip={c}
                idx={idx}
                repeatCount={chipImageRepeatCount(sentence, idx)}
                imgSize={imgSize}
                phone={phone}
                tablet={tablet}
                short={short}
                labelText={formatSentenceChipLabel(wordLabel(c.label, lang), idx)}
                onRemove={handleRemoveChip}
              />
            )}
          />
        )}
        <View style={[styles.typeRow, phone && { paddingVertical: 4, minHeight: 40 }, tablet && styles.typeRowTablet]}>
          <Ionicons name="search" size={20} color={colors.textLight} />
          <TextInput
            value={typed}
            onChangeText={onTypeChange}
            onSubmitEditing={submitTyped}
            placeholder={placeholder}
            placeholderTextColor={colors.textLight}
            style={[styles.typeInput, phone && { fontSize: 14 }]}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            blurOnSubmit={false}
          />
          <Pressable
            onPress={submitTyped}
            disabled={!typed.trim()}
            style={[styles.addBtn, !typed.trim() && { opacity: 0.4 }]}
            accessibilityLabel="Add typed word"
          >
            <Ionicons name="add" size={18} color="#ffffff" />
          </Pressable>
        </View>
      </View>
      <View style={[styles.actions, phone && { flexDirection: "column", gap: 6, marginLeft: 6 }]}>
        <Pressable
          onPress={() => { if (empty) return; tapFeedback(); stopSentence(); setSentence([]); }}
          disabled={empty}
          style={[styles.trash, phone && { width: 42, height: 38 }, empty && styles.disabled]}
          accessibilityLabel={t("clearSentence", lang)}
        >
          <Ionicons name="trash" size={20} color="#ffffff" />
        </Pressable>
        <Pressable
          onPress={speak}
          disabled={empty || speaking}
          style={[styles.speak, phone && { width: 42, height: 38 }, empty && styles.disabled, speaking && styles.speakActive]}
          accessibilityLabel={t("speakSentence", lang)}
        >
          <Ionicons name={speaking ? "volume-high" : "volume-medium"} size={24} color="#ffffff" />
        </Pressable>
      </View>
      </View>

      {(mainCategoryHits.length > 0 || subCategoryHits.length > 0 || wordHits.length > 0) && (
        <ScrollView
          style={[styles.resultsBox, { maxHeight: Math.max(240, height - (phone ? 245 : 200)) }]}
          contentContainerStyle={{ paddingBottom: 14 }}
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {mainCategoryHits.length > 0 && (
            <View style={{ marginBottom: subCategoryHits.length > 0 || wordHits.length > 0 ? 8 : 0 }}>
              <View style={styles.resultHeader}>
                <Ionicons name="folder-open" size={16} color={colors.forest} />
                <Text style={styles.resultHeaderText}>
                  {lang === "ar-SA" ? "الفئات" : lang === "ur-PK" ? "کیٹیگریز" : "Categories"}
                </Text>
              </View>
              <View style={styles.resultGrid}>
                {mainCategoryHits.map((hit) => (
                  <Pressable
                    key={hit.category.id}
                    onPress={() => {
                      selectFeedback();
                      onOpenCategory?.(hit.category.id);
                      setTyped("");
                    }}
                    style={({ pressed }) => [styles.resultTile, { borderColor: hit.category.color || colors.forest }, pressed && { opacity: 0.75, transform: [{ scale: 0.97 }] }]}
                    accessibilityRole="button"
                    accessibilityLabel={hit.name}
                  >
                    <View style={styles.resultMedia}>
                      {hit.imageUri ? (
                        <SmartImage source={{ uri: hit.imageUri }} style={{ width: 62, height: 62 }} resizeMode="contain" />
                      ) : (
                        <Text style={{ fontSize: 38 }}>{hit.category.icon || "📁"}</Text>
                      )}
                    </View>
                    <Text style={styles.resultTitle} numberOfLines={1}>{hit.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
          {subCategoryHits.length > 0 && (
            <View style={{ marginBottom: wordHits.length > 0 ? 8 : 0 }}>
              <View style={styles.resultHeader}>
                <Ionicons name="albums" size={16} color={colors.forest} />
                <Text style={styles.resultHeaderText}>
                  {lang === "ar-SA" ? "الفئات الفرعية" : lang === "ur-PK" ? "ذیلی کیٹیگریز" : "Sub-categories"}
                </Text>
              </View>
              <View style={styles.resultGrid}>
                {subCategoryHits.map((hit) => (
                  <Pressable
                    key={hit.category.id}
                    onPress={() => {
                      selectFeedback();
                      onOpenCategory?.(hit.category.id);
                      setTyped("");
                    }}
                    style={({ pressed }) => [styles.resultTile, { borderColor: hit.category.color || colors.forest }, pressed && { opacity: 0.75, transform: [{ scale: 0.97 }] }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${hit.name} (${hit.parentName})`}
                  >
                    <View style={styles.resultMedia}>
                      {hit.imageUri ? (
                        <SmartImage source={{ uri: hit.imageUri }} style={{ width: 62, height: 62 }} resizeMode="contain" />
                      ) : (
                        <Text style={{ fontSize: 38 }}>{hit.category.icon || "📁"}</Text>
                      )}
                    </View>
                    <Text style={styles.resultTitle} numberOfLines={1}>{hit.name}</Text>
                    <Text style={styles.resultSub} numberOfLines={1}>{hit.parentName}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
          {wordHits.length > 0 && (
            <View>
              <View style={styles.resultHeader}>
                <Ionicons name="search" size={16} color={colors.forest} />
                <Text style={styles.resultHeaderText}>
                  {lang === "ar-SA" ? "كلمات" : lang === "ur-PK" ? "الفاظ" : "Words"}
                </Text>
              </View>
              <View style={styles.resultGrid}>
                {wordHits.map((w) => {
                  const uri = resolveBoardWordPictureUri(w) || w.imageUri || getPictogramUrl(canonicalWordEn(w.phrase || w.label)) || undefined;
                  return (
                    <Pressable
                      key={w.id}
                      onPress={() => {
                        tapFeedback();
                        addWords([w]);
                        setTyped("");
                      }}
                      style={({ pressed }) => [styles.resultTile, pressed && { opacity: 0.75, transform: [{ scale: 0.97 }] }]}
                      accessibilityRole="button"
                      accessibilityLabel={wordLabel(w.label, lang)}
                    >
                      <View style={styles.resultMedia}>
                        {uri ? (
                          <SmartImage source={{ uri }} style={{ width: 62, height: 62 }} resizeMode="contain" />
                        ) : (
                          <Text style={{ fontSize: 38 }}>{w.emoji}</Text>
                        )}
                      </View>
                      <Text style={styles.resultTitle} numberOfLines={1}>{wordLabel(w.label, lang)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row", alignItems: "center", marginHorizontal: 14, marginTop: 8, marginBottom: 4,
    paddingHorizontal: 8, paddingVertical: 8, backgroundColor: "#ffffff", borderRadius: 16,
    borderWidth: 1.5, borderColor: "#e2e8f0", shadowColor: "#000", shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05, shadowRadius: 4, elevation: 2, minHeight: 132,
  },
  barTablet: { minHeight: 0, paddingVertical: 6, marginBottom: 4 },
  innerTablet: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  typeRowTablet: { flex: 1, marginTop: 0, marginHorizontal: 0, minHeight: 50 },
  scroll: { alignItems: "center", paddingRight: 6, paddingLeft: 4, flexGrow: 1 },
  placeholderWrap: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 14, paddingLeft: 6 },
  placeholder: { color: colors.textLight, fontSize: 14, fontWeight: "600" },
  typeRow: {
    flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, marginHorizontal: 4, paddingHorizontal: 10,
    borderRadius: 12, borderWidth: 1, borderColor: "#e2e8f0", backgroundColor: "#f8fafc",
  },
  typeInput: { flex: 1, paddingVertical: 10, fontSize: 17, fontWeight: "600", color: colors.textDark },
  addBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.forest, alignItems: "center", justifyContent: "center" },
  card: {
    width: 104, height: 116, borderRadius: 10, backgroundColor: "#ffffff", borderWidth: 1.5, borderColor: "#cbd5e1",
    alignItems: "center", justifyContent: "space-between", paddingVertical: 4, paddingHorizontal: 2, marginRight: 10,
    position: "relative", shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2, elevation: 2,
  },
  cardMedia: { flex: 1, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
  cardText: { fontSize: 14.5, fontWeight: "800", color: "#1e293b", textAlign: "center", width: "100%" },
  cardClose: {
    position: "absolute", top: -5, right: -5, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.orangeDeep,
    borderWidth: 1.5, borderColor: "#ffffff", alignItems: "center", justifyContent: "center", zIndex: 10,
  },
  actions: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 6 },
  trash: {
    width: 44, height: 52, borderRadius: 12, backgroundColor: colors.orangeDeep, alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 3, elevation: 3,
  },
  speak: {
    width: 58, height: 52, borderRadius: 12, backgroundColor: "#10b981", alignItems: "center", justifyContent: "center",
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.18, shadowRadius: 4, elevation: 4,
  },
  speakActive: { backgroundColor: "#059669", transform: [{ scale: 1.05 }] },
  disabled: { opacity: 0.35 },
  resultsBox: {
    marginHorizontal: 14, marginTop: 4, marginBottom: 6, padding: 10,
    backgroundColor: "#ffffff", borderRadius: 14, borderWidth: 1.5, borderColor: "#e2e8f0",
    zIndex: 50, elevation: 6,
  },
  resultHeader: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  resultHeaderText: { fontSize: 13, fontWeight: "800", color: colors.forest },
  resultGrid: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  resultTile: {
    width: 92, height: 106, borderRadius: 12, backgroundColor: "#ffffff", borderWidth: 1.5, borderColor: "#cbd5e1",
    alignItems: "center", justifyContent: "space-between", padding: 6,
  },
  resultMedia: { flex: 1, alignItems: "center", justifyContent: "center" },
  resultTitle: { fontSize: 12.5, fontWeight: "800", color: "#1e293b", textAlign: "center", width: "100%" },
  resultSub: { fontSize: 10, fontWeight: "600", color: colors.textLight, textAlign: "center", width: "100%" },
});
