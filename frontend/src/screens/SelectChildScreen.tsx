import { useEffect, useSyncExternalStore } from "react";
import { View, Pressable, StyleSheet, ScrollView } from "react-native";
import Text from "../components/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ChildProfile } from "../types";
import { loadChildren, subscribeChildren } from "../modules/storage";
import { getSyncNotice, subscribeSyncNotice, syncNow } from "../modules/cloudConnect";
import { useSettings } from "../context/SettingsContext";
import { t } from "../modules/i18n";
import { prepareGreetings, speak } from "../modules/tts";
import BrandHeader from "../components/BrandHeader";
import ChildAvatar from "../components/ChildAvatar";
import SoftBackdrop, { type SoftBackdropShape } from "../components/SoftBackdrop";
import { colors, radiusLg } from "../theme";
import { useScreenScale } from "../modules/responsive";

interface Props {
  onSelect: (child: ChildProfile) => void;
  onParentArea: () => void;
  onEnrollChild: () => void;
  /** The session ended: back to the sign-in screen. */
  onSignInAgain: () => void;
  onOpenSettings: () => void;
}

const SHAPES: SoftBackdropShape[] = [
  { size: 260, top: -90, right: -80, color: "rgba(92,154,88,0.10)" },
  { size: 180, top: 150, left: -100, color: "rgba(201,138,61,0.09)" },
  { size: 240, bottom: -90, left: -60, color: "rgba(102,153,187,0.10)" },
  { size: 140, bottom: 90, right: -60, color: "rgba(138,107,201,0.08)" },
];

/** First screen after sign-in: tap a child's card to open the app for them. */
export default function SelectChildScreen({ onSelect, onParentArea, onEnrollChild, onSignInAgain, onOpenSettings }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const { s: screenScale, width } = useScreenScale();
  const s = Math.min(1.25, screenScale);
  const children = useSyncExternalStore(subscribeChildren, loadChildren);

  const notice = useSyncExternalStore(subscribeSyncNotice, getSyncNotice);
  const say = (en: string, ar: string, ur: string) => (lang === "ar-SA" ? ar : lang === "ur-PK" ? ur : en);
  const noticeText =
    notice?.kind === "signin"
      ? say(
          "Your sign-in has ended. Tap here to sign in again with the same email.",
          "انتهت جلسة تسجيل الدخول. اضغط هنا لتسجيل الدخول مرة أخرى بنفس البريد الإلكتروني.",
          "آپ کا سائن اِن ختم ہو گیا ہے۔ اسی ای میل سے دوبارہ سائن اِن کرنے کے لیے یہاں دبائیں۔",
        )
      : notice?.kind === "limit"
      ? say(
          `Not on your other devices yet: ${notice.count}. Tap here to raise the number of children in Settings.`,
          `لم يُضف إلى أجهزتك الأخرى بعد: ${notice.count}. اضغط هنا لزيادة عدد الأطفال من الإعدادات.`,
          `ابھی دوسرے آلات پر نہیں: ${notice.count}۔ سیٹنگز میں بچوں کی تعداد بڑھانے کے لیے یہاں دبائیں۔`,
        )
      : null;

  // fetch children added on another device of this account
  useEffect(() => {
    void syncNow();
  }, []);

  // cards: two in a row on phones, up to four on tablets and computers
  const gap = 14 * s;
  const gridWidth = Math.min(width - 40, 860);
  const perRow = Math.min(4, Math.max(2, Math.floor((gridWidth + gap) / (190 + gap))));
  const cardWidth = Math.min(210, Math.floor((gridWidth - gap * (perRow - 1)) / perRow));
  const avatarSize = Math.round(Math.min(92, cardWidth * 0.5));
  const card = { width: cardWidth, minHeight: avatarSize + 92 * s, paddingVertical: 18 * s };

  const greetingFor = (child: ChildProfile) => `${t("hello", lang)}, ${child.name}!`;
  const hour = new Date().getHours();
  const greeting = t(hour < 12 ? "morning" : hour < 17 ? "afternoon" : hour < 21 ? "evening" : "night", lang);

  // "Hello, Ali!" is made ready now so it plays the moment the card is tapped
  useEffect(() => {
    if (settings.soundEnabled) void prepareGreetings(children.map(greetingFor), lang);
  }, [lang, children]);

  function open(child: ChildProfile) {
    speak(greetingFor(child), lang, settings.soundEnabled);
    onSelect(child);
  }

  return (
    <View style={styles.screen}>
      <SoftBackdrop shapes={SHAPES} />
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.body, { gap: 24 * s }]} showsVerticalScrollIndicator={false}>
          <View style={{ alignItems: "center", gap: 6 * s }}>
            <BrandHeader size={112 * s} />
            <Text style={[styles.greeting, { fontSize: 15 * s }]}>{greeting}</Text>
            <Text style={[styles.title, { fontSize: 22 * s }]}>
              {t(children.length > 0 ? "chooseChildProfileTitle" : "noChildEnrolled", lang)}
            </Text>
            {children.length > 0 && <Text style={[styles.sub, { fontSize: 15 * s }]}>{t("tapChildProfileHint", lang)}</Text>}
          </View>

          {noticeText && (
            <Pressable onPress={notice?.kind === "signin" ? onSignInAgain : onOpenSettings} style={styles.notice} accessibilityRole="button">
              <Ionicons name="alert-circle" size={22} color="#8f5a1c" />
              <Text style={styles.noticeText}>{noticeText}</Text>
            </Pressable>
          )}

          <View style={[styles.grid, { gap, maxWidth: gridWidth }]}>
            {children.map((child, i) => (
              <Pressable
                key={child.id}
                onPress={() => open(child)}
                style={({ pressed }) => [styles.card, card, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${child.name}, ${t("ageLabel", lang)} ${child.age}`}
              >
                <ChildAvatar child={child} index={i} size={avatarSize} />
                <Text style={[styles.childName, { fontSize: 18 * s }]} numberOfLines={2}>
                  {child.name}
                </Text>
                <Text style={[styles.childMeta, { fontSize: 14 * s }]}>
                  {t("ageLabel", lang)} {child.age}
                </Text>
              </Pressable>
            ))}
            <Pressable
              onPress={onEnrollChild}
              style={({ pressed }) => [styles.card, styles.addCard, card, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <View style={[styles.addCircle, { width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2 }]}>
                <Ionicons name="add" size={avatarSize * 0.5} color={colors.forest} />
              </View>
              <Text style={[styles.childName, { fontSize: 16 * s, color: colors.forest }]}>{t("addChild", lang)}</Text>
            </Pressable>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Pressable onPress={onParentArea} style={({ pressed }) => [styles.parentBtn, pressed && styles.pressed]} accessibilityRole="button">
            <Ionicons name="lock-closed" size={15 * s} color={colors.forest} />
            <Text style={[styles.parentBtnText, { fontSize: 14 * s }]}>{t("parentPin", lang)}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, overflow: "hidden" },
  body: { flexGrow: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, paddingVertical: 20 },
  greeting: { color: colors.textMid, fontWeight: "700" },
  title: { fontWeight: "900", color: colors.textDark, textAlign: "center" },
  sub: { color: colors.textMid, textAlign: "center" },
  notice: { flexDirection: "row", alignItems: "center", gap: 10, maxWidth: 520, padding: 14, borderRadius: 16, backgroundColor: colors.yellow, borderWidth: 1.5, borderColor: colors.yellowDeep },
  noticeText: { flexShrink: 1, color: "#5f4309", fontSize: 14, fontWeight: "700" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center" },
  card: {
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 12,
    backgroundColor: colors.card,
    borderRadius: radiusLg,
    borderWidth: 2,
    borderColor: "transparent",
    shadowColor: "#7a5c3e",
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  pressed: { transform: [{ scale: 0.97 }], opacity: 0.9 },
  addCard: { backgroundColor: "transparent", borderStyle: "dashed", borderColor: "rgba(45,95,79,0.35)", shadowOpacity: 0, elevation: 0 },
  addCircle: { alignItems: "center", justifyContent: "center", backgroundColor: colors.forestLight },
  childName: { fontWeight: "800", color: colors.textDark, textAlign: "center", marginTop: 8 },
  childMeta: { color: colors.textMid, fontWeight: "600" },
  footer: { paddingTop: 10, paddingBottom: 18, alignItems: "center" },
  parentBtn: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 46, paddingHorizontal: 20, borderRadius: 24, backgroundColor: colors.card, borderWidth: 1.5, borderColor: "rgba(45,95,79,0.25)" },
  parentBtnText: { color: colors.forest, fontWeight: "800" },
});
