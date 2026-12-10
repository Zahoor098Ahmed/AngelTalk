import { useEffect, useMemo, useState } from "react";
import { View, Pressable, StyleSheet, ScrollView, Alert, Platform, ActivityIndicator, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import Svg, { Circle, Path } from "react-native-svg";
import Text from "../components/AppText";
import { useSettings } from "../context/SettingsContext";
import { backendDeleteAccount, backendLogout, signedInParentEmail } from "../modules/backendSync";
import { forgetActiveAccountChildren, loadChildren, setActiveAccount } from "../modules/storage";
import { colors } from "../theme";

interface Props {
  onBack: () => void;
  /** after Sign out / Delete account: back to the sign-in screen */
  onSignedOut: () => void;
}

/** Parent account: who is signed in, sign out, delete (Google Play requires in-app account deletion). Shown behind the parent passcode. */
export default function AccountScreen({ onBack, onSignedOut }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const tr = (en: string, ar: string, ur: string) => (lang === "ar-SA" ? ar : lang === "ur-PK" ? ur : en);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [children] = useState(loadChildren);

  // phones and upright tablets: green header on top; tablets and phones on their side: green panel on the left
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width > height && width >= 640;
  const scale = Math.max(1, Math.min(1.45, wide ? Math.min(width / 900, height / 560) : Math.min(width / 430, height / 700)));
  const styles = useMemo(() => makeStyles(scale, wide), [scale, wide]);
  const px = (n: number) => Math.round(n * scale);

  useEffect(() => {
    let alive = true;
    signedInParentEmail().then((v) => alive && setEmail(v));
    return () => {
      alive = false;
    };
  }, []);

  /** a yes / cancel question that also works in the web browser (Alert buttons do not) */
  function ask(title: string, message: string, okLabel: string, run: () => Promise<void>) {
    const go = async () => {
      setBusy(true);
      try {
        await run();
        onSignedOut();
      } catch (e) {
        setBusy(false);
        const text = e instanceof Error ? e.message : tr("Something went wrong. Please try again.", "حدث خطأ. حاول مرة أخرى.", "کچھ غلط ہو گیا۔ دوبارہ کوشش کریں۔");
        if (Platform.OS === "web") window.alert(text);
        else Alert.alert("", text);
      }
    };
    if (Platform.OS === "web") {
      if (window.confirm(`${title}\n\n${message}`)) void go();
      return;
    }
    Alert.alert(title, message, [
      { text: tr("Cancel", "إلغاء", "منسوخ"), style: "cancel" },
      { text: okLabel, style: "destructive", onPress: () => void go() },
    ]);
  }

  const signOut = () =>
    ask(
      tr("Sign out?", "تسجيل الخروج؟", "سائن آؤٹ کریں؟"),
      tr("You will need your email and password to use the app again.", "ستحتاج إلى بريدك وكلمة المرور لاستخدام التطبيق مرة أخرى.", "ایپ دوبارہ استعمال کرنے کے لیے ای میل اور پاس ورڈ درکار ہوگا۔"),
      tr("Sign out", "تسجيل الخروج", "سائن آؤٹ"),
      async () => {
        await backendLogout();
        setActiveAccount(null); // the children stay saved for this email, hidden from the next one
      },
    );

  const deleteAccount = () =>
    ask(
      tr("Delete account permanently?", "حذف الحساب نهائياً؟", "اکاؤنٹ ہمیشہ کے لیے حذف کریں؟"),
      tr(
        "Your account and your children's data will be deleted from our server and from this phone. This cannot be undone.",
        "سيتم حذف حسابك وبيانات أطفالك من الخادم ومن هذا الهاتف. لا يمكن التراجع عن ذلك.",
        "آپ کا اکاؤنٹ اور بچوں کا ڈیٹا ہمارے سرور اور اس فون سے حذف ہو جائے گا۔ یہ واپس نہیں ہو سکتا۔",
      ),
      tr("Delete", "حذف", "حذف کریں"),
      async () => {
        await backendDeleteAccount();
        forgetActiveAccountChildren();
      },
    );

  const hero = (
    <View style={[styles.hero, wide && { paddingTop: insets.top, paddingLeft: insets.left }]}>
      <LinearGradient colors={["#174d42", colors.forest, "#3d8f74"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {wide ? (
          // the tall side panel: everything stays inside the middle 300 units, so no edge cuts it
          <Svg width="100%" height="100%" viewBox="0 0 400 600" preserveAspectRatio="xMidYMid slice">
            <Circle cx={330} cy={560} r={120} fill="#ffffff" opacity={0.05} />
            {height >= 500 && <Path d="M84 112h58a14 14 0 0 1 14 14v22a14 14 0 0 1-14 14h-34l-14 12v-12H84a14 14 0 0 1-14-14v-22a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.08} />}
            <Path d="M256 462h62a14 14 0 0 1 14 14v24a14 14 0 0 1-14 14h-12v12l-14-12h-36a14 14 0 0 1-14-14v-24a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.09} />
            {height >= 500 && <Path d="M300 124l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1z" fill="#ffd56b" opacity={0.85} />}
            <Circle cx={96} cy={486} r={7} fill="#9be3c6" opacity={0.55} />
          </Svg>
        ) : (
          <Svg width="100%" height="100%" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">
            <Path d="M34 92h62a14 14 0 0 1 14 14v24a14 14 0 0 1-14 14H60l-14 12v-12H34a14 14 0 0 1-14-14v-24a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.08} />
            <Path d="M306 130h66a14 14 0 0 1 14 14v24a14 14 0 0 1-14 14h-12v12l-14-12h-40a14 14 0 0 1-14-14v-24a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.08} />
            <Path d="M322 66l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" fill="#ffd56b" opacity={0.85} />
            <Circle cx={86} cy={196} r={5} fill="#9be3c6" opacity={0.55} />
            <Circle cx={318} cy={236} r={76} fill="#ffffff" opacity={0.05} />
          </Svg>
        )}
      </View>
      <View style={styles.topBar}>
        <Pressable onPress={onBack} hitSlop={8} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={tr("Back", "رجوع", "واپس")}>
          <Ionicons name="arrow-back" size={px(21)} color="#ffffff" />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {tr("Parent account", "حساب ولي الأمر", "والدین کا اکاؤنٹ")}
        </Text>
        {/* same width as the back button, so the title stays in the middle */}
        <View style={styles.backSpace} />
      </View>
      <View style={styles.profile}>
        <View style={styles.avatarRing}>
          <View style={styles.avatar}>
            {email ? <Text style={styles.initial}>{email[0].toUpperCase()}</Text> : <Ionicons name="person" size={px(38)} color={colors.forest} />}
          </View>
        </View>
        <Text style={styles.small}>{tr("Signed in as", "مسجّل الدخول باسم", "سائن اِن ہے")}</Text>
        <Text style={styles.email} numberOfLines={2}>
          {email ?? ""}
        </Text>
      </View>
      {!wide && (
        <Svg width="100%" height={46} viewBox="0 0 400 46" preserveAspectRatio="none" style={styles.wave}>
          <Path d="M0 22 C 80 52, 150 0, 230 18 S 350 40, 400 14 L 400 46 L 0 46 Z" fill={PAGE} />
        </Svg>
      )}
    </View>
  );

  const cards = (
    <View style={styles.cards}>
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>{tr("Your children", "أطفالك", "آپ کے بچے")}</Text>
          <View style={styles.count}>
            <Text style={styles.countText}>{children.length}</Text>
          </View>
        </View>
        {children.length ? (
          <View style={styles.kids}>
            {children.map((c, i) => (
              <View key={c.id} style={styles.kid}>
                <View style={[styles.kidDot, { backgroundColor: KID_COLORS[i % KID_COLORS.length] }]}>
                  <Text style={styles.kidInitial}>{(c.name.trim()[0] ?? "?").toUpperCase()}</Text>
                </View>
                <Text style={styles.kidName} numberOfLines={1}>
                  {c.name}
                </Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.hint}>{tr("No child added to this account yet.", "لم تتم إضافة أي طفل إلى هذا الحساب بعد.", "اس اکاؤنٹ میں ابھی کوئی بچہ شامل نہیں۔")}</Text>
        )}
      </View>

      <View style={styles.card}>
        <Pressable onPress={signOut} disabled={busy} style={({ pressed }) => [styles.signOut, (pressed || busy) && { opacity: 0.85 }]} accessibilityRole="button">
          {busy ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <>
              <Ionicons name="log-out-outline" size={px(22)} color="#ffffff" />
              <Text style={styles.signOutText}>{tr("Sign out", "تسجيل الخروج", "سائن آؤٹ")}</Text>
            </>
          )}
        </Pressable>
        <Pressable onPress={deleteAccount} disabled={busy} style={({ pressed }) => [styles.delete, (pressed || busy) && { opacity: 0.7 }]} accessibilityRole="button">
          <Ionicons name="trash-outline" size={px(19)} color={RED} />
          <Text style={styles.deleteText}>{tr("Delete account", "حذف الحساب", "اکاؤنٹ حذف کریں")}</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />
      {wide ? (
        <View style={styles.row}>
          {hero}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.wideBody, { paddingTop: insets.top + px(24), paddingBottom: insets.bottom + px(24), paddingRight: insets.right + px(28) }]} showsVerticalScrollIndicator={false}>
            {cards}
          </ScrollView>
        </View>
      ) : (
        <>
          {insets.top > 0 && <View style={{ height: insets.top, backgroundColor: "#174d42" }} />}
          <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + px(28) }} showsVerticalScrollIndicator={false}>
            {hero}
            {cards}
          </ScrollView>
        </>
      )}
    </View>
  );
}

const PAGE = "#f6f2ea";
const RED = "#b42318";
const KID_COLORS = [colors.green, colors.blue, colors.yellow, colors.pink, colors.purple, colors.orange];

/** scale: 1 on phones, up to 1.45 on big tablets; wide: the green panel is on the left */
function makeStyles(scale: number, wide: boolean) {
  const z = (n: number) => Math.round(n * scale * 10) / 10;
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: PAGE },
    row: { flex: 1, flexDirection: "row" },

    /* green header / side panel */
    hero: wide ? { width: "40%", overflow: "hidden" } : { width: "100%", overflow: "hidden", paddingBottom: z(88) },
    topBar: { flexDirection: "row", alignItems: "center", gap: z(10), paddingHorizontal: z(16), paddingTop: z(14) },
    back: { width: z(42), height: z(42), borderRadius: z(21), backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" },
    backSpace: { width: z(42) },
    title: { flex: 1, fontSize: z(19), fontWeight: "900", color: "#ffffff", textAlign: "center" },
    profile: wide
      ? { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: z(20), paddingBottom: z(40) }
      : { alignItems: "center", paddingHorizontal: z(24), paddingTop: z(20) },
    avatarRing: { padding: z(6), borderRadius: z(60), backgroundColor: "rgba(255,255,255,0.2)", marginBottom: z(14) },
    avatar: { width: z(92), height: z(92), borderRadius: z(46), backgroundColor: "#FDF8E4", alignItems: "center", justifyContent: "center" },
    initial: { fontSize: z(42), lineHeight: z(52), fontWeight: "900", color: colors.forest },
    small: { fontSize: z(13.5), color: "rgba(255,255,255,0.8)", marginBottom: z(3) },
    email: { fontSize: z(19), fontWeight: "900", color: "#ffffff", textAlign: "center" },
    wave: { position: "absolute", left: 0, right: 0, bottom: -1 },

    /* white cards */
    wideBody: { flexGrow: 1, justifyContent: "center", paddingLeft: z(28) },
    cards: { width: wide ? "100%" : "92%", maxWidth: z(wide ? 500 : 460), alignSelf: "center", gap: z(16), marginTop: wide ? 0 : z(-54) },
    card: {
      backgroundColor: "#ffffff",
      borderRadius: z(24),
      padding: z(18),
      gap: z(12),
      shadowColor: "#1f3b33",
      shadowOffset: { width: 0, height: z(8) },
      shadowOpacity: 0.1,
      shadowRadius: 20,
      elevation: 5,
    },
    cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    cardTitle: { fontSize: z(17), fontWeight: "900", color: colors.textDark },
    count: { minWidth: z(30), paddingHorizontal: z(9), paddingVertical: z(3), borderRadius: z(15), backgroundColor: colors.forestLight, alignItems: "center" },
    countText: { fontSize: z(14), fontWeight: "900", color: colors.forest },
    kids: { flexDirection: "row", flexWrap: "wrap", gap: z(10) },
    kid: { flexDirection: "row", alignItems: "center", gap: z(8), maxWidth: "100%", backgroundColor: PAGE, borderRadius: z(24), padding: z(5), paddingRight: z(15) },
    kidDot: { width: z(36), height: z(36), borderRadius: z(18), alignItems: "center", justifyContent: "center" },
    kidInitial: { fontSize: z(16), fontWeight: "900", color: colors.textDark },
    kidName: { flexShrink: 1, fontSize: z(15), fontWeight: "800", color: colors.textDark },
    hint: { fontSize: z(14), color: colors.textMid },

    signOut: { minHeight: z(54), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: z(10), backgroundColor: colors.forest, borderRadius: z(16), paddingVertical: z(12) },
    signOutText: { color: "#ffffff", fontSize: z(17), fontWeight: "900" },
    delete: { minHeight: z(50), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: z(8), borderRadius: z(16), backgroundColor: "#fdf1ef", paddingVertical: z(10) },
    deleteText: { color: RED, fontSize: z(15.5), fontWeight: "800" },
  });
}
