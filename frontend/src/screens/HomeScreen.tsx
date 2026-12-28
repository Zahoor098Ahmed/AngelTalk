import { warmBoardCategory } from "../modules/boardPictureLoading";
import { useMemo, useEffect, useState } from "react";
import { View, Pressable, StyleSheet, ScrollView, Platform } from "react-native";
import Text from "../components/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ChildProfile, TabScreen } from "../types";
import { useSettings } from "../context/SettingsContext";
import { t } from "../modules/i18n";
import { getUsage, getChild, awardChildStars } from "../modules/storage";
import { getPictogramUrl } from "../modules/aacPictograms";
import { tapFeedback } from "../modules/haptics";
import SmartImage from "../components/SmartImage";
import { useResponsive } from "../modules/responsive";
import LangBadge from "../components/LangBadge";
import SoftBackdrop from "../components/SoftBackdrop";
import TabBar from "../components/TabBar";
import { colors } from "../theme";
import { ensureCategoriesLoaded, bottomTabCategories, getCategory, categoryPictureFor, subscribeCategories } from "../modules/customCategories";
import Mascot from "../components/Mascot";
import HomeSentenceBar from "../components/HomeSentenceBar";

// tablets (up to 1099 wide, e.g. iPad Pro 13", Surface Pro) use the full width like an iPad mini;
// only a laptop / desktop window is limited so the cards do not get huge
const HOME_BODY_MAX_WIDTH = 1600; // tablets and normal laptops: the cards fill the whole width, no empty sides
const HOME_PADDING = 18;
const HOME_COMPACT_PADDING = 12;
const HOME_TABLET_PADDING = 28;
const HOME_CARD_GAP = 10;

/** Hand-drawn 3D pictures (Microsoft Fluent Emoji, MIT) for the main categories on the Home screen. */

interface Props {
  child: ChildProfile;
  tab: TabScreen;
  onTabChange: (tab: TabScreen) => void;
  onOpenMore: () => void;
  onOpenSocialStories?: () => void;
  labels: Record<TabScreen, string>;
  onUpdateChild?: (child: ChildProfile) => void;
  /** Opens the Talk board inside this category. */
  onOpenCategory?: (categoryId: string) => void;
}

function homeNameSize(name: string, inner: number): number {
  // never cut: the longest word fits on one line, and the whole name fits in about 3 lines
  const text = (name || "").trim();
  const longest = text.split(/\s+/).reduce((m, p) => Math.max(m, p.length), 1);
  const byWord = inner / (longest * 0.6);
  const byLines = (inner * 3) / (Math.max(1, text.length) * 0.62);
  // bigger cards (tablets) get bigger names, up to 20
  return Math.round(Math.max(inner < 60 ? 9 : 11, Math.min(inner >= 198 ? 20 : 17, byWord, byLines)));
}

const HOME_THEME_PAIRS = [
  { bg: "#ECE6FB", text: "#7C3AED" }, // lavender (Attributes / Computer / Music)
  { bg: "#E4F4E7", text: "#2F855A" }, // soft green (Animals / Food & Drinks)
  { bg: "#E2F1FD", text: "#2563EB" }, // sky blue (Body / Home)
  { bg: "#FDF0E1", text: "#C87D20" }, // warm peach (Clothing / Office / Park)
  { bg: "#FCE7EE", text: "#D65A6D" }, // soft pink (Emotions / Holidays / Money)
  { bg: "#DFF3F0", text: "#0F6B5E" }, // soft teal (Calendar / Hygiene)
];

const DEFAULT_SHELF_COLORS = new Set(["#235e50", "#2f6d62", "#1a5e4b", "#d5e8df"]);

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function themeForCategory(c: { id: string; name: string; color?: string }, fallbackIdx: number): { bg: string; text: string } {
  const pair = HOME_THEME_PAIRS[hashString(`${c.id}:${c.name}`) % HOME_THEME_PAIRS.length] || HOME_THEME_PAIRS[fallbackIdx % HOME_THEME_PAIRS.length];
  const raw = (c.color || "").trim();
  // Default green/empty color -> shuffle across the Home Screen theme colors so new categories don't all look identical
  if (!raw || DEFAULT_SHELF_COLORS.has(raw.toLowerCase())) {
    return pair;
  }
  if (/^#[0-9a-f]{6}$/i.test(raw)) {
    const r = parseInt(raw.slice(1, 3), 16);
    const g = parseInt(raw.slice(3, 5), 16);
    const b = parseInt(raw.slice(5, 7), 16);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum > 195) return { bg: raw, text: pair.text };
    return { bg: raw + "1E", text: raw };
  }
  return pair;
}

function isPictogramOrSymbolUri(uri: string, isCustomPic: boolean): boolean {
  const u = uri.toLowerCase();
  // Real photos keep their own full background
  if (/^data:image\/jpe?g/i.test(u)) return false;
  if (/\.(jpe?g)(\?|$)/i.test(u)) return false;
  if (/(pixabay\.com|unsplash\.com|pexels\.com|wikimedia\.org)/i.test(u)) return false;
  // Pictograms & vector symbols sit inside the Home Screen pastel box
  if (/(arasaac\.org|opensymbols|globalsymbols|mulberry|sclera)/i.test(u)) return true;
  if (/^data:image\/svg/i.test(u) || /\.svg(\?|$)/i.test(u)) return true;
  if (isCustomPic && (/^data:image\/png/i.test(u) || /\.png(\?|$)/i.test(u))) return true;
  return false;
}

export default function HomeScreen(props: Props) {
  const { child: propChild, tab, onTabChange, onOpenMore, labels, onUpdateChild, onOpenCategory } = props;
  const { settings } = useSettings();
  // the main categories of the Talk board; tapping one opens the board inside it
  const [catTick, setCatTick] = useState(0);
  useEffect(() => {
    let alive = true;
    ensureCategoriesLoaded().then(() => alive && setCatTick((n) => n + 1));
    const unsub = subscribeCategories(() => setCatTick((n) => n + 1));
    return () => {
      alive = false;
      unsub();
    };
  }, []);
  // exactly the Talk board's list: same names and order, and a category the parent hides or deletes leaves both
  const categories = useMemo(
    () =>
      bottomTabCategories(settings.language)
        .map((t) => ({ tab: t, cat: getCategory(t.id) }))
        .filter((x): x is { tab: typeof x.tab; cat: NonNullable<typeof x.cat> } => !!x.cat && !x.cat.hidden),
    [catTick, settings.language],
  );
  const child = getChild(propChild.id) ?? propChild;
  const { width, isTablet, isSmallPhone } = useResponsive();
  // categories per row chosen in Settings (0 = automatic); the card width follows the grid width
  // Auto follows the real window width (a narrow browser window gets phone-like big cards)
  // (web: the browser window's real size, so zooming the page out does not shrink the cards and their names)
  const windowW = Platform.OS === "web" && typeof window !== "undefined" && window.outerWidth > 0 ? Math.min(width, window.outerWidth) : width;
  // phones 2, every iPad / tablet (768–1099, incl. iPad Pro 12.9") 3, laptop / desktop 4
  const autoColumns = windowW >= 1100 ? 4 : windowW >= 560 ? 3 : 2;
  const selectedColumns = settings.tilesPerRow ?? 0;
  const bodyWidth = isTablet ? Math.min(width, HOME_BODY_MAX_WIDTH) : width;
  const bodyPadding = isTablet ? HOME_TABLET_PADDING : isSmallPhone ? HOME_COMPACT_PADDING : HOME_PADDING;
  const gridW = Math.max(0, bodyWidth - 2 * bodyPadding);
  const columns = selectedColumns > 0
    ? Math.min(selectedColumns, 7)
    : Math.max(1, Math.min(autoColumns, Math.floor((gridW + HOME_CARD_GAP) / (120 + HOME_CARD_GAP))));
  const cardGap = selectedColumns > 0 && gridW / columns < 80 ? 4 : HOME_CARD_GAP;
  const cardW = Math.max(0, Math.floor((gridW - cardGap * (columns - 1)) / columns));
  const cardPadding = cardW < 80 ? 3 : 10;
  const pictureTextSize = Math.min(26, Math.max(10, Math.floor(cardW / 2)));
  const categoryRows = Array.from({ length: Math.ceil(categories.length / columns) }, (_, row) =>
    categories.slice(row * columns, (row + 1) * columns),
  );
  const lang = settings.language;
  const tr = (en: string, ar: string, ur: string) => (lang === "ar-SA" ? ar : lang === "ur-PK" ? ur : en);

  const usage = useMemo(() => getUsage(child.id), [child.id]);
  const weekWords = usage.wordsByDay.reduce((sum, v) => sum + v, 0);

  // If child has 0 stars but has already played games, restore baseline stars right away
  useEffect(() => {
    if ((!child.stars || child.stars === 0) && ((usage.consecutiveDays ?? 0) > 0 || (usage.gameStreak ?? 0) > 0 || usage.lastPlayedDate)) {
      const updated = awardChildStars(child.id, 8);
      if (updated && onUpdateChild) {
        onUpdateChild(updated);
      }
    }
  }, [child.id, child.stars, usage.consecutiveDays, usage.gameStreak, usage.lastPlayedDate, onUpdateChild]);

  const STATS: { icon: keyof typeof Ionicons.glyphMap; tint: string; bg: string; value: number; label: string }[] = [
    // Stars card: hidden for now
    // { icon: "star", tint: "#d97706", bg: "#fef3c7", value: child.stars ?? 0, label: tr("Stars", "نجوم", "ستارے") },
    { icon: "chatbubbles", tint: "#2563eb", bg: "#dbeafe", value: weekWords, label: tr("Words this week", "كلمات هذا الأسبوع", "اس ہفتے کے الفاظ") },
    { icon: "flame", tint: "#ea580c", bg: "#ffedd5", value: usage.consecutiveDays ?? 0, label: tr("Days in a row", "أيام متتالية", "لگاتار دن") },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView style={{ flex: 1 }} edges={["top"]}>
        <SoftBackdrop
          shapes={[
            { size: 90, top: -20, right: -20, color: "rgba(45,95,79,0.06)" },
            { size: 60, top: 120, left: -20, color: "rgba(201,138,61,0.05)" },
          ]}
        />

        {/* 1. Header Banner */}
        <View style={styles.header}>
          <View style={[styles.headerInner, isTablet && styles.headerInnerTablet]}>
            <View style={styles.headerTop}>
              <View style={styles.profileSummary}>
                <Mascot mood="happy" size={isSmallPhone ? 44 : 58} animate={!settings.reduceMotion} />
                <View style={styles.profileText}>
                  <Text style={[styles.name, isSmallPhone && styles.compactName]} numberOfLines={2}>{child.name}</Text>
                </View>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {/* star count badge: hidden for now
                <View style={styles.starBadgeHeader}>
                  <Ionicons name="star" size={17} color="#fbbf24" />
                  <Text style={styles.starBadgeHeaderText}>{child.stars ?? 0}</Text>
                </View>
                */}
                <LangBadge dark />
                <Pressable
                  onPress={onOpenMore}
                  style={styles.settingsBtn}
                  hitSlop={8}
                  accessibilityLabel="Settings and Menu"
                >
                  <Ionicons name="grid-outline" size={23} color="white" />
                </Pressable>
              </View>
            </View>
          </View>
        </View>

        <HomeSentenceBar
          onOpenCategory={(catId) => {
            if (onOpenCategory) onOpenCategory(catId);
            else onTabChange("speak");
          }}
        />

        <ScrollView
          contentContainerStyle={[styles.body, isSmallPhone && styles.bodyCompact, isTablet && styles.bodyTablet]}
          showsVerticalScrollIndicator={false}
        >
          {/* Start talking — the main thing a child comes here to do */}
          {/* Talk Board card (Start Talking): hidden for now */}
          {false && (
          <Pressable
            onPress={() => {
              tapFeedback();
              onTabChange("speak");
            }}
            style={({ pressed }) => [styles.heroCard, pressed && { transform: [{ scale: 0.99 }] }]}
            accessibilityLabel="Start talking"
          >
            <View style={styles.heroAccent} />
            <View style={{ flex: 1, gap: 8 }}>
              <Text style={styles.heroKicker}>{tr("TALK BOARD", "لوحة الكلام", "بات چیت بورڈ")}</Text>
              <Text style={[styles.heroTitle, isTablet && { fontSize: 24, lineHeight: 31 }]}>
                {tr("What do you want to say today?", "ماذا تريد أن تقول اليوم؟", "آج آپ کیا کہنا چاہتے ہیں؟")}
              </Text>
              <View style={styles.heroBtn}>
                <Ionicons name="chatbubble-ellipses" size={18} color="#ffffff" />
                <Text style={styles.heroBtnText}>{tr("Start Talking", "ابدأ الكلام", "بات شروع کریں")}</Text>
                <Ionicons name="arrow-forward" size={16} color="#ffffff" />
              </View>
            </View>
            <View style={[styles.heroPicBox, isTablet && styles.heroPicBoxTablet]}>
              {getPictogramUrl("talk") ? (
                <SmartImage source={{ uri: getPictogramUrl("talk")! }} style={styles.heroPic} />
              ) : (
                <Ionicons name="chatbubbles" size={48} color={colors.forest} />
              )}
            </View>
          </Pressable>
          )}

          {/* Little progress strip: hidden for now */}
          {false && <View style={styles.statsRow}>
            {STATS.map((st) => (
              <View key={st.icon} style={[styles.statCard, isTablet && styles.statCardTablet]}>
                <View style={[styles.statIcon, { backgroundColor: st.bg }]}>
                  <Ionicons name={st.icon} size={20} color={st.tint} />
                </View>
                <View style={{ flexShrink: 1 }}>
                  <Text style={styles.statValue}>{st.value}</Text>
                  <Text style={styles.statLabel} numberOfLines={2}>{st.label}</Text>
                </View>
              </View>
            ))}
          </View>}

          {/* Main categories: tap one to open it on the Talk board */}
          {categories.length > 0 && (
            <>
              <Text style={styles.catTitle}>{tr("Categories", "الفئات", "زمرے")}</Text>
              <View style={{ gap: cardGap }}>
                {categoryRows.map((row) => (
                  <View key={row[0].cat.id} style={[styles.catRow, { gap: cardGap }]}>
                    {row.map(({ tab, cat: c }, colIdx) => {
                        const pic = categoryPictureFor(c);
                        const fontSize = homeNameSize(tab.name, cardW - 2 * (cardPadding + 1));
                        const needsPastelBg = !pic.uri || isPictogramOrSymbolUri(pic.uri, Boolean(c.pictureChosen || c.isCustom));
                        const catTheme = themeForCategory(c, colIdx);
                        const pastelBg = needsPastelBg ? catTheme.bg : undefined;
                        return (
                          <Pressable
                            key={c.id}
                            onPressIn={() => warmBoardCategory(c)}
                            onPress={() => {
                              tapFeedback();
                              if (onOpenCategory) onOpenCategory(c.id);
                              else onTabChange("speak");
                            }}
                            style={({ pressed }) => [styles.catSlot, styles.catCard, { padding: cardPadding }, pressed && { transform: [{ scale: 0.97 }] }]}
                            accessibilityLabel={tab.name}
                          >
                            <View
                              style={[
                                styles.catPicBox,
                                needsPastelBg && { backgroundColor: pastelBg, padding: pic.uri ? 10 : 0 },
                              ]}
                            >
                              {pic.uri ? (
                                <SmartImage source={{ uri: pic.uri }} style={styles.catPic} transparentBackground={needsPastelBg} />
                              ) : pic.text ? (
                                <Text style={[styles.catPicText, { color: catTheme.text, fontSize: pictureTextSize }]}>{pic.text}</Text>
                              ) : (
                                <Text style={{ fontSize: cardW < 80 ? pictureTextSize : 34 }}>{tab.icon || "📁"}</Text>
                              )}
                            </View>
                            <Text
                              style={[
                                styles.catName,
                                { color: settings.categoryNameColors?.[c.id] || (needsPastelBg ? catTheme.text : (c.color || colors.textDark)) },
                                // a long single word ("Transportation") shrinks to fit its card instead of breaking
                                { fontSize, lineHeight: Math.round(fontSize * 1.25) },
                              ]}
                            >
                              {tab.name}
                            </Text>
                          </Pressable>
                        );
                    })}
                    {Array.from({ length: columns - row.length }, (_, slot) => (
                      <View key={slot} style={[styles.catSlot, styles.catPlaceholder, { padding: cardPadding }]} />
                    ))}
                  </View>
                ))}
              </View>
            </>
          )}

          <View style={{ height: 20 }} />
        </ScrollView>
      </SafeAreaView>

      {/* Main 5-Tab Navigation Bar: hidden on Home for now
      <TabBar active={tab} onChange={onTabChange} labels={labels} />
      */}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.forest,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 20,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    width: "100%",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  headerInner: {
    width: "100%",
  },
  headerInnerTablet: {
    maxWidth: HOME_BODY_MAX_WIDTH,
    alignSelf: "center",
  },
  headerTop: { flexDirection: "row", alignItems: "center", gap: 8 },
  profileSummary: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  profileText: { flex: 1, minWidth: 0 },
  compactName: { fontSize: 23 },
  greeting: { color: "rgba(255,255,255,0.85)", fontSize: 16, fontWeight: "600" },
  name: { color: "white", fontSize: 28, fontWeight: "900", marginTop: 2 },
  settingsBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  starBadgeHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "rgba(255,255,255,0.2)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 18,
  },
  starBadgeHeaderText: { color: "white", fontSize: 16, fontWeight: "800" },

  body: { paddingHorizontal: HOME_PADDING, paddingTop: 16, paddingBottom: 28, gap: 14 },
  bodyCompact: { paddingHorizontal: HOME_COMPACT_PADDING },
  bodyTablet: { maxWidth: HOME_BODY_MAX_WIDTH, alignSelf: "center", width: "100%", paddingHorizontal: HOME_TABLET_PADDING },

  /* Start Talking card */
  heroCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    backgroundColor: "#ffffff",
    borderRadius: 24,
    paddingVertical: 20,
    paddingLeft: 24,
    paddingRight: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#e8edf2",
    shadowColor: "#0f172a",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.07,
    shadowRadius: 12,
    elevation: 3,
  },
  heroAccent: { position: "absolute", left: 0, top: 0, bottom: 0, width: 6, backgroundColor: colors.forest },
  heroKicker: { color: colors.forest, fontSize: 12, fontWeight: "900", letterSpacing: 1.2 },
  heroTitle: { color: colors.textDark, fontSize: 20, fontWeight: "900", lineHeight: 26 },
  heroBtn: {
    marginTop: 6,
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.forest,
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 14,
  },
  heroBtnText: { color: "#ffffff", fontSize: 15, fontWeight: "800" },
  heroPicBox: {
    width: 96,
    height: 96,
    borderRadius: 22,
    backgroundColor: "#eef6f1",
    alignItems: "center",
    justifyContent: "center",
  },
  heroPicBoxTablet: { width: 124, height: 124, borderRadius: 26 },
  heroPic: { width: "78%", height: "78%" },

  /* stats strip */
  statsRow: { flexDirection: "row", gap: 12 },
  logoWrap: {
    width: 60, height: 60, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center", justifyContent: "center",
  },
  catTitle: { fontSize: 18, fontWeight: "800", color: colors.textDark, marginTop: 18, marginBottom: 10 },
  catRow: { flexDirection: "row" },
  catSlot: { flex: 1, minWidth: 0 },
  catPlaceholder: { borderWidth: 1, borderColor: "transparent" },
  catCard: {
    backgroundColor: "#ffffff", borderRadius: 20,
    borderWidth: 1, borderColor: "#efe9e1", alignItems: "center", gap: 8,
    shadowOpacity: 0, elevation: 0,
  },
  catPicBox: { width: "100%", aspectRatio: 1.295, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  catPic: { width: "100%", height: "100%", resizeMode: "contain" },
  catPicText: { fontWeight: "800" },
  catName: { fontSize: 16, lineHeight: 21, fontWeight: "800", textAlign: "center" },
  statCard: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: "#e8edf2",
  },
  statCardTablet: { flexDirection: "row", alignItems: "center", padding: 16, gap: 12 },
  statIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  statValue: { fontSize: 22, fontWeight: "900", color: colors.textDark },
  statLabel: { fontSize: 12, fontWeight: "600", color: colors.textMid },
});
