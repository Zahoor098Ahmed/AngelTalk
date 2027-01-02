import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { View, Pressable, StyleSheet, ScrollView, ActivityIndicator, Keyboard, Platform, Modal, Linking, useWindowDimensions, type TextInputProps } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import Svg, { Circle, Path } from "react-native-svg";
import Logo from "../components/Logo";
import LegalModal from "../components/LegalModal";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Text from "../components/AppText";
import TextInput from "../components/AppTextInput";
import LangBadge from "../components/LangBadge";
import { useSettings } from "../context/SettingsContext";
import { backendForgotPassword, backendLogin, backendRegister, backendResetPassword, markParentSignedIn } from "../modules/backendSync";
import { restoreAccountChildren } from "../modules/cloudConnect";
import { setActiveAccount } from "../modules/storage";
import { COUNTRIES, COUNTRY_AR } from "../modules/countries";
import { colors, radius } from "../theme";

interface Props {
  /** called once the parent is signed in (new account or existing one) */
  onSignedIn: () => void; returning?: boolean;
}

/** forgot = ask for the emailed code; reset = enter the code and a new password */
type Mode = "signup" | "signin" | "forgot" | "reset";

/** Terms & Privacy Policy page. Put the published URL here; while empty the words are shown without a link. */
const LEGAL_URL = "";
const MAX_CHILDREN = 10;
/** round frame for the logo; the logo's own green circle fills it exactly */
const LOGO_DISC = 114; // at 1x (phones); grows with the screen

/** Parent account gate: the app cannot be used without signing up or signing in. */
export default function AuthScreen({ onSignedIn, returning }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const ar = lang === "ar-SA";
  const tr = (en: string, arText: string) => (ar ? arText : en);

  const [mode, setMode] = useState<Mode>(returning ? "signin" : "signup");
  // sign-up is two short steps: 1 = your account, 2 = your family
  const [step, setStep] = useState<1 | 2>(1);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  /** development server: the code came back by itself, so the code box is not shown */
  const [codeHidden, setCodeHidden] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const [country, setCountry] = useState("");
  const [countryOpen, setCountryOpen] = useState(false);
  const [countryQuery, setCountryQuery] = useState("");
  const [children, setChildren] = useState(1);
  const [phone, setPhone] = useState("");
  const [terms, setTerms] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const countryLabel = (c: string) => (ar && COUNTRY_AR[c]) || c;
  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    return q ? COUNTRIES.filter((c) => c.toLowerCase().includes(q) || (COUNTRY_AR[c] ?? "").includes(countryQuery.trim())) : COUNTRIES;
  }, [countryQuery]);

  // same rules as the server, checked here first so the parent sees them at once
  const rules = [
    { ok: password.length >= 8, label: tr("8+ characters", "٨ أحرف على الأقل") },
    { ok: /[A-Z]/.test(password), label: tr("1 capital letter", "حرف كبير واحد") },
    { ok: /[a-z]/.test(password), label: tr("1 small letter", "حرف صغير واحد") },
    { ok: /[0-9]/.test(password), label: tr("1 number", "رقم واحد") },
  ];

  // the server sends at most one code a minute
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function sendCode(cleanEmail: string) {
    const developmentCode = await backendForgotPassword(cleanEmail, lang);
    setCode(developmentCode ?? "");
    setCodeHidden(!!developmentCode);
    setPassword("");
    setConfirmPassword("");
    setMode("reset");
    setResendIn(60);
    setNotice(
      tr(
        `If ${cleanEmail} has an account, a 6-digit code is on its way. Check your spam folder too.`,
        `إذا كان ${cleanEmail} مسجلاً لدينا، فسيصلك رمز من ٦ أرقام. تحقق أيضاً من البريد غير المرغوب فيه.`,
      ),
    );
  }

  async function submit() {
    setError(null);
    const cleanEmail = email.trim().toLowerCase();
    if (mode === "signup" && fullName.trim().length < 2) return setError(tr("Please enter your full name.", "يرجى إدخال اسمك الكامل."));
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) return setError(tr("Please enter a valid email address.", "يرجى إدخال بريد إلكتروني صحيح."));
    if (mode === "signup") {
      if (rules.some((r) => !r.ok)) return setError(tr("Your password does not meet all the rules below.", "كلمة المرور لا تستوفي جميع الشروط."));
      // step 1 (account) is complete: go on to step 2 (family)
      if (step === 1) {
        setStep(2);
        return;
      }
      if (!country) return setError(tr("Please choose your country.", "يرجى اختيار بلدك."));
      if (!terms) return setError(tr("Please accept the Terms and Privacy Policy.", "يرجى الموافقة على الشروط وسياسة الخصوصية."));
    }
    if (mode === "signin" && !password) return setError(tr("Please enter your password.", "يرجى إدخال كلمة المرور."));
    if (mode === "reset") {
      if (code.length !== 6) return setError(tr("Enter the 6-digit code from the email.", "أدخل الرمز المكوّن من ٦ أرقام من البريد."));
      if (rules.some((r) => !r.ok)) return setError(tr("Your password does not meet all the rules.", "كلمة المرور لا تستوفي جميع الشروط."));
      if (password !== confirmPassword) return setError(tr("The two passwords are not the same.", "كلمتا المرور غير متطابقتين."));
    }

    setBusy(true);
    try {
      if (mode === "forgot") {
        await sendCode(cleanEmail);
        return;
      }
      if (mode === "signup") {
        await backendRegister({
          email: cleanEmail,
          password,
          fullName: fullName.trim(),
          role: "parent",
          country,
          childLimit: children,
          phoneNumber: phone.trim() || undefined,
          termsAccepted: true,
        });
      } else {
        if (mode === "reset") {
          await backendResetPassword(cleanEmail, code, password);
          // the code is used up: if signing in fails now, the parent retries from the sign-in form
          setMode("signin");
        }
        await backendLogin(cleanEmail, password);
      }
      await markParentSignedIn(cleanEmail);
      setActiveAccount(cleanEmail); // only this parent's children are shown from here on
      // bring the account's children to this phone; offline or on an error the next sync tries again
      if (mode !== "signup") {
        await Promise.race([restoreAccountChildren().catch(() => undefined), new Promise((r) => setTimeout(r, 8000))]);
      }
      onSignedIn();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("Something went wrong. Please try again.", "حدث خطأ. حاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  }

  // one design for every screen: phones at 1x, tablets (iPad mini … iPad Pro, Surface) up to 1.45x
  const { width: screenW, height: screenH } = useWindowDimensions();
  const scale = Math.max(1, Math.min(1.45, screenW / 430, screenH / 700));
  const styles = useMemo(() => makeStyles(scale), [scale]);
  const insets = useSafeAreaInsets();
  const logoDisc = Math.round(LOGO_DISC * scale);
  const logoScale = (logoDisc - 2) / 927; // 927 px = the green circle's width in the 1024 px logo image

  // hero title: always one line; long titles get a slightly smaller font on narrow phones
  const heroTitle =
    mode === "signup"
      ? tr("Create a Parent Account", "إنشاء حساب ولي الأمر")
      : mode === "signin"
        ? tr("Welcome Back", "مرحباً بعودتك")
        : mode === "forgot"
          ? tr("Forgot Password", "نسيت كلمة المرور")
          : tr("Set a New Password", "كلمة مرور جديدة");
  const titleSize = Math.round(Math.max(18, Math.min(25 * scale, (Math.min(screenW, 480 * scale) - 48) / (heroTitle.length * 0.6))));

  function switchMode(next: Mode) {
    setMode(next);
    setStep(1);
    setError(null);
    setNotice(null);
    // never carry a typed password from one form to another
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
  }

  async function resendCode() {
    if (busy || resendIn > 0) return;
    setError(null);
    setBusy(true);
    try {
      await sendCode(email.trim().toLowerCase());
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("Something went wrong. Please try again.", "حدث خطأ. حاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  }

  // ---- keyboard: the box being typed in always stays visible above the keyboard (like other apps) ----
  // (Android runs edge-to-edge, so the window does not shrink for the keyboard; we measure it ourselves)
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollY = useRef(0);
  const focusedBox = useRef<BoxNode | null>(null);
  const [keyboardH, setKeyboardH] = useState(0);
  const keyboardHRef = useRef(0);
  const revealBox = useCallback(
    (node: BoxNode | null) => {
      focusedBox.current = node;
      if (!node || !keyboardHRef.current) return; // the keyboard's own "show" event reveals it once it is up
      node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        const visibleBottom = screenH - keyboardHRef.current - 16; // just above the keyboard
        const visibleTop = 90;
        let delta = 0;
        if (y + h > visibleBottom) delta = y + h - visibleBottom + 24;
        else if (y < visibleTop) delta = y - visibleTop;
        if (delta) scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current + delta), animated: true });
      });
    },
    [screenH],
  );
  useEffect(() => {
    if (Platform.OS === "web") return;
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const onShow = Keyboard.addListener(showEvent, (e) => {
      keyboardHRef.current = e.endCoordinates.height;
      setKeyboardH(e.endCoordinates.height);
      // wait for the extra bottom space to be laid out, then bring the box into view
      setTimeout(() => revealBox(focusedBox.current), 60);
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      keyboardHRef.current = 0;
      setKeyboardH(0);
    });
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [revealBox]);

  return (
    <RevealContext.Provider value={revealBox}>
    <View style={[styles.safe, { paddingBottom: insets.bottom }]}>
      {/* the phone's status bar (time, battery) sits on plain header green; the page starts below it */}
      {insets.top > 0 && <View style={{ height: insets.top, backgroundColor: "#174d42" }} />}
      {/* white time / battery icons on the green header */}
      <StatusBar style="light" />
        <ScrollView
          ref={scrollRef}
          style={{ backgroundColor: "#f6f2ea" }}
          // room under the form while the keyboard is open, so even the last box can scroll above it
          contentContainerStyle={[styles.scroll, keyboardH ? { paddingBottom: keyboardH + 40 } : null]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={(e) => {
            scrollY.current = e.nativeEvent.contentOffset.y;
          }}
        >
          {/* brand hero: gradient, floating speech bubbles and stars (the app is about talking), the friendly bear, a soft wave */}
          <View style={styles.hero}>
            <LinearGradient colors={["#174d42", colors.forest, "#3d8f74"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            {/* decorations start below the phone's status bar (time, battery), so nothing sits on top of it */}
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width="100%" height="100%" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" style={StyleSheet.absoluteFill}>
              {/* speech bubbles */}
              <Path d="M28 58h66a14 14 0 0 1 14 14v26a14 14 0 0 1-14 14H56l-14 12v-12h-14a14 14 0 0 1-14-14V72a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.1} />
              <Path d="M300 150h70a14 14 0 0 1 14 14v24a14 14 0 0 1-14 14h-14v12l-14-12h-42a14 14 0 0 1-14-14v-24a14 14 0 0 1 14-14z" fill="#ffffff" opacity={0.09} />
              <Circle cx={44} cy={85} r={4} fill="#ffffff" opacity={0.35} />
              <Circle cx={60} cy={85} r={4} fill="#ffffff" opacity={0.35} />
              <Circle cx={76} cy={85} r={4} fill="#ffffff" opacity={0.35} />
              {/* stars and dots */}
              {/* big star on the right, below the language button */}
              <Path d="M352 118l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" fill="#ffd56b" opacity={0.85} />
              {/* small star in the top-left corner, clear of the title and the text */}
              <Path d="M24 22l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z" fill="#ffd56b" opacity={0.6} />
              <Circle cx={372} cy={108} r={5} fill="#ffb4a2" opacity={0.7} />
              <Circle cx={30} cy={160} r={6} fill="#9be3c6" opacity={0.5} />
              <Circle cx={330} cy={250} r={70} fill="#ffffff" opacity={0.05} />
            </Svg>
            </View>
            <View style={styles.heroInner}>
              <View style={styles.langRow}>
                <LangBadge dark />
              </View>
              {/* the Angel Talk logo in a soft glass ring */}
              <View style={styles.mascotRing}>
                <View style={styles.logoDisc}>
                  {/* The logo's green circle is 927 px wide in the 1024 px image and its centre sits at (510, 498),
                      a little above the middle. Scale it so the circle is the disc's size and line its centre up. */}
                  <View style={{ position: "absolute", left: logoDisc / 2 - 510.5 * logoScale, top: logoDisc / 2 - 498 * logoScale }}>
                    <Logo size={1024 * logoScale} />
                  </View>
                </View>
              </View>
              {/* one line, same height on Sign up and Sign in, so the hero (and its bubbles and stars) never moves */}
              <Text style={[styles.title, { fontSize: titleSize }]} numberOfLines={1}>
                {heroTitle}
              </Text>
              <Text style={styles.subtitle} numberOfLines={2}>
                {mode === "signup"
                  ? tr("One account for your family. Sign in on any device.", "حساب واحد لعائلتك، سجّل الدخول من أي جهاز.")
                  : mode === "signin"
                    ? tr("Sign in to continue to your child's board.", "سجّل الدخول للمتابعة إلى لوحة طفلك.")
                    : mode === "forgot"
                      ? tr("We will email you a 6-digit code.", "سنرسل إليك رمزاً من ٦ أرقام عبر البريد.")
                      : codeHidden
                        ? tr("Choose a new password for your account.", "اختر كلمة مرور جديدة لحسابك.")
                        : tr("Enter the code and choose a new password.", "أدخل الرمز واختر كلمة مرور جديدة.")}
              </Text>
            </View>
            {/* soft wave into the page */}
            <Svg width="100%" height={46} viewBox="0 0 400 46" preserveAspectRatio="none" style={styles.wave}>
              <Path d="M0 22 C 80 52, 150 0, 230 18 S 350 40, 400 14 L 400 46 L 0 46 Z" fill="#f6f2ea" />
            </Svg>
          </View>

          <View style={styles.card}>
            {mode === "forgot" || mode === "reset" ? (
              <Pressable onPress={() => switchMode("signin")} style={styles.backStep} hitSlop={8} accessibilityRole="button">
                <Ionicons name={ar ? "arrow-forward" : "arrow-back"} size={16} color={colors.forest} />
                <Text style={styles.backStepText}>{tr("Back to sign in", "العودة إلى تسجيل الدخول")}</Text>
              </Pressable>
            ) : (
              /* Sign up / Sign in switch */
            <View style={styles.switchRow}>
              {(["signup", "signin"] as Mode[]).map((m) => (
                <Pressable
                  key={m}
                  onPress={() => switchMode(m)}
                  style={[styles.switchBtn, mode === m && styles.switchBtnOn]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === m }}
                >
                  <Text style={[styles.switchText, mode === m && styles.switchTextOn]}>
                    {m === "signup" ? tr("Sign up", "إنشاء حساب") : tr("Sign in", "تسجيل الدخول")}
                  </Text>
                </Pressable>
              ))}
            </View>
            )}

            {/* sign-up progress: 1 Your account -> 2 Your family */}
            {mode === "signup" && (
              <View style={styles.stepsWrap}>
                {[1, 2].map((n) => {
                  const done = step > n;
                  const current = step === n;
                  return (
                    <View key={n} style={styles.stepItem}>
                      <View style={[styles.stepDot, (done || current) && styles.stepDotOn]}>
                        {done ? <Ionicons name="checkmark" size={14} color="#ffffff" /> : <Text style={[styles.stepNum, current && { color: "#ffffff" }]}>{n}</Text>}
                      </View>
                      <Text style={[styles.stepLabel, (done || current) && { color: colors.forest }]}>
                        {n === 1 ? tr("Your account", "حسابك") : tr("Your family", "عائلتك")}
                      </Text>
                      {n === 1 && <View style={[styles.stepLine, step > 1 && { backgroundColor: colors.forest }]} />}
                    </View>
                  );
                })}
              </View>
            )}

            {mode === "signup" && step === 2 && (
              <Pressable onPress={() => { setStep(1); setError(null); }} style={styles.backStep} hitSlop={8}>
                <Ionicons name={ar ? "arrow-forward" : "arrow-back"} size={16} color={colors.forest} />
                <Text style={styles.backStepText}>{tr("Back to your account", "العودة إلى حسابك")}</Text>
              </Pressable>
            )}

            {mode === "signup" && step === 1 && (
              <IconField
                st={styles}
                label={tr("Full name", "الاسم الكامل")}
                icon="person-outline"
                value={fullName}
                onChangeText={setFullName}
                placeholder={tr("e.g. Sara Ahmed", "مثال: سارة أحمد")}
                autoCapitalize="words"
                textContentType="name"
              />
            )}

            {(mode === "signin" || step === 1) && (
            <>
            {mode === "reset" ? (
            codeHidden ? null : <>
            {notice && (
              <View style={styles.noticeBox}>
                <Ionicons name="mail-unread-outline" size={18} color={colors.forest} />
                <Text style={styles.noticeText}>{notice}</Text>
              </View>
            )}
            <IconField
              st={styles}
              label={tr("6-digit code", "الرمز (٦ أرقام)")}
              icon="keypad-outline"
              value={code}
              // Arabic keyboards type ٠-٩: the server expects 0-9
              onChangeText={(v) => setCode(v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\D/g, "").slice(0, 6))}
              placeholder="000000"
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
            />
            </>
            ) : (
            <IconField
                st={styles}
              label={tr("Email", "البريد الإلكتروني")}
              icon="mail-outline"
              value={email}
              onChangeText={setEmail}
              placeholder="name@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              autoComplete="email"
            />
            )}

            {mode !== "forgot" && (
            <View style={styles.field}>
              <IconField
                st={styles}
                label={mode === "reset" ? tr("New password", "كلمة المرور الجديدة") : tr("Password", "كلمة المرور")}
                icon="lock-closed-outline"
                value={password}
                onChangeText={setPassword}
                placeholder={mode !== "signin" ? tr("Create a password", "أنشئ كلمة مرور") : tr("Your password", "كلمة المرور")}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType={mode !== "signin" ? "newPassword" : "password"}
                onSubmitEditing={mode === "signin" ? submit : undefined}
                right={
                  <Pressable onPress={() => setShowPassword((v) => !v)} hitSlop={10} style={styles.eye} accessibilityLabel={tr("Show password", "إظهار كلمة المرور")}>
                    <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={21} color={colors.textMid} />
                  </Pressable>
                }
              />
              {mode === "signin" && (
                <Pressable onPress={() => switchMode("forgot")} style={styles.forgotLink} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.backStepText}>{tr("Forgot password?", "نسيت كلمة المرور؟")}</Text>
                </Pressable>
              )}
              {mode !== "signin" && (
                <View style={styles.rules}>
                  {rules.map((r) => (
                    <View key={r.label} style={styles.rule}>
                      <Ionicons name={r.ok ? "checkmark-circle" : "ellipse-outline"} size={15} color={r.ok ? colors.forest : colors.textLight} />
                      <Text style={[styles.ruleText, r.ok && { color: colors.forest }]}>{r.label}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
            )}
            {mode === "reset" && (
              <IconField
                st={styles}
                label={tr("Confirm new password", "تأكيد كلمة المرور الجديدة")}
                icon={confirmPassword && confirmPassword === password ? "checkmark-circle-outline" : "lock-closed-outline"}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                placeholder={tr("Type it again", "اكتبها مرة أخرى")}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                onSubmitEditing={submit}
              />
            )}
            </>
            )}

            {mode === "signup" && step === 2 && (
              <>
                <View style={styles.field}>
                  <Text style={styles.label}>{tr("Country", "البلد")}</Text>
                  <Pressable onPress={() => setCountryOpen(true)} style={styles.inputBox} accessibilityRole="button">
                    <Ionicons name="globe-outline" size={20} color={country ? colors.forest : colors.textLight} />
                    <Text style={[styles.selectText, !country && { color: "#8a8475" }]} numberOfLines={1}>
                      {country ? countryLabel(country) : tr("Choose your country", "اختر بلدك")}
                    </Text>
                    <Ionicons name="chevron-down" size={20} color={colors.textMid} />
                  </Pressable>
                </View>

                {/* how many children will use the app (the account can add this many; changeable later in Settings) */}
                <View style={styles.childrenBox}>
                  <View style={styles.childrenIcon}>
                    <Ionicons name="happy-outline" size={24} color={colors.forest} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.childrenTitle}>{tr("Children using the app", "الأطفال المستخدمون")}</Text>
                    <Text style={styles.hint}>{tr("You can change this later in Settings.", "يمكنك تغييره لاحقاً من الإعدادات.")}</Text>
                  </View>
                  <View style={styles.stepperRow}>
                    <Pressable
                      onPress={() => setChildren((n) => Math.max(1, n - 1))}
                      disabled={children <= 1}
                      style={[styles.stepBtn, children <= 1 && styles.stepBtnOff]}
                      accessibilityLabel={tr("Fewer children", "عدد أقل")}
                    >
                      <Ionicons name="remove" size={20} color={children <= 1 ? colors.textLight : "#ffffff"} />
                    </Pressable>
                    <Text style={styles.stepValue}>{children}</Text>
                    <Pressable
                      onPress={() => setChildren((n) => Math.min(MAX_CHILDREN, n + 1))}
                      disabled={children >= MAX_CHILDREN}
                      style={[styles.stepBtn, children >= MAX_CHILDREN && styles.stepBtnOff]}
                      accessibilityLabel={tr("More children", "عدد أكثر")}
                    >
                      <Ionicons name="add" size={20} color={children >= MAX_CHILDREN ? colors.textLight : "#ffffff"} />
                    </Pressable>
                  </View>
                </View>

                <IconField
                st={styles}
                  label={tr("Phone number", "رقم الهاتف")}
                  optionalLabel={tr("optional", "اختياري")}
                  icon="call-outline"
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="+966 5x xxx xxxx"
                  keyboardType="phone-pad"
                  textContentType="telephoneNumber"
                />

                <Pressable
                  onPress={() => {
                    setTerms((v) => !v);
                    setError(null);
                  }}
                  style={styles.termsRow} accessibilityRole="checkbox" accessibilityState={{ checked: terms }}>
                  <View style={[styles.checkbox, terms && styles.checkboxOn]}>
                    {terms && <Ionicons name="checkmark" size={16} color="#ffffff" />}
                  </View>
                  <Text style={styles.termsText}>
                    {tr("I agree to the ", "أوافق على ")}
                    <Text
                      style={styles.termsLink}
                      // a published web page when there is one, otherwise the in-app Terms & Privacy page
                      onPress={() => (LEGAL_URL ? void Linking.openURL(LEGAL_URL) : setLegalOpen(true))}
                      accessibilityRole="link"
                    >
                      {tr("Terms and Privacy Policy", "الشروط وسياسة الخصوصية")}
                    </Text>
                  </Text>
                </Pressable>
              </>
            )}

            {error && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={18} color="#b42318" />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <Pressable onPress={submit} disabled={busy} style={({ pressed }) => [styles.primary, pressed && { transform: [{ scale: 0.985 }] }, busy && { opacity: 0.85 }]}>
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <>
                  <Text style={styles.primaryText}>
                    {mode === "signin"
                      ? tr("Sign In", "تسجيل الدخول")
                      : mode === "forgot"
                        ? tr("Continue", "متابعة")
                        : mode === "reset"
                          ? tr("Save Password", "حفظ كلمة المرور")
                          : step === 1 ? tr("Continue", "متابعة") : tr("Create Account", "إنشاء الحساب")}
                  </Text>
                  <Ionicons name={ar ? "arrow-back" : "arrow-forward"} size={20} color="#ffffff" />
                </>
              )}
            </Pressable>

            {mode === "reset" && !codeHidden && (
              <Pressable onPress={resendCode} disabled={busy || resendIn > 0} style={styles.altLink} accessibilityRole="button">
                <Text style={[styles.altText, resendIn <= 0 && styles.altTextStrong]}>
                  {resendIn > 0
                    ? tr(`Send a new code in ${resendIn}s`, `إرسال رمز جديد بعد ${resendIn} ث`)
                    : tr("Send a new code", "إرسال رمز جديد")}
                </Text>
              </Pressable>
            )}
            {(mode === "signup" || mode === "signin") && (
            <Pressable onPress={() => switchMode(mode === "signup" ? "signin" : "signup")} style={styles.altLink}>
              <Text style={styles.altText}>
                {mode === "signup" ? tr("Already have an account? ", "لديك حساب؟ ") : tr("New to Angel Talk? ", "جديد في Angel Talk؟ ")}
                <Text style={styles.altTextStrong}>{mode === "signup" ? tr("Sign in", "تسجيل الدخول") : tr("Create an account", "أنشئ حساباً")}</Text>
              </Text>
            </Pressable>
            )}
          </View>

          {/* trust row */}
          <View style={styles.trustRow}>
            {[
              { icon: "shield-checkmark-outline" as const, label: tr("Secure", "آمن") },
              { icon: "eye-off-outline" as const, label: tr("Private", "خاص") },
              { icon: "cloud-done-outline" as const, label: tr("Backed up", "نسخ احتياطي") },
            ].map((b) => (
              <View key={b.label} style={styles.trustItem}>
                <Ionicons name={b.icon} size={16} color={colors.forest} />
                <Text style={styles.trustText}>{b.label}</Text>
              </View>
            ))}
          </View>
        </ScrollView>


      <LegalModal
        visible={legalOpen}
        onClose={() => setLegalOpen(false)}
        lang={lang}
        onAgree={() => {
          setTerms(true);
          setError(null);
        }}
      />

      {/* country picker with search */}
      <Modal visible={countryOpen} animationType="slide" transparent onRequestClose={() => setCountryOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{tr("Choose your country", "اختر بلدك")}</Text>
              <Pressable onPress={() => setCountryOpen(false)} hitSlop={10} accessibilityLabel={tr("Close", "إغلاق")}>
                <Ionicons name="close" size={26} color={colors.textDark} />
              </Pressable>
            </View>
            <View style={styles.searchWrap}>
              <Ionicons name="search" size={18} color={colors.textMid} />
              <TextInput
                value={countryQuery}
                onChangeText={setCountryQuery}
                placeholder={tr("Search country", "ابحث عن بلد")}
                autoCorrect={false}
                style={styles.searchInput}
              />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
              {filteredCountries.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => {
                    setCountry(c);
                    setError(null);
                    setCountryOpen(false);
                    setCountryQuery("");
                  }}
                  style={({ pressed }) => [styles.countryRow, pressed && { backgroundColor: "#f3efe7" }]}
                >
                  <Text style={[styles.countryText, c === country && { color: colors.forest, fontWeight: "900" }]}>{countryLabel(c)}</Text>
                  {c === country && <Ionicons name="checkmark" size={20} color={colors.forest} />}
                </Pressable>
              ))}
              {filteredCountries.length === 0 && <Text style={styles.noResult}>{tr("No country found", "لا توجد نتائج")}</Text>}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
    </RevealContext.Provider>
  );
}

/** A focused text box asks the form to scroll it into view above the keyboard. */
type BoxNode = ComponentRef<typeof View>;
const RevealContext = createContext<(node: BoxNode | null) => void>(() => {});

/** A labelled text box with a leading icon; its border turns green while typing. */
function IconField({
  label,
  optionalLabel,
  icon,
  right,
  st: styles,
  ...input
}: TextInputProps & {
  label: string;
  optionalLabel?: string;
  icon: keyof typeof Ionicons.glyphMap;
  right?: ReactNode;
  /** the screen-scaled styles */
  st: ReturnType<typeof makeStyles>;
}) {
  const [focused, setFocused] = useState(false);
  const filled = !!input.value;
  const reveal = useContext(RevealContext);
  const boxRef = useRef<BoxNode>(null);
  return (
    <View style={styles.field} ref={boxRef} collapsable={false}>
      <Text style={styles.label}>
        {label}
        {optionalLabel ? <Text style={styles.optional}>{`  (${optionalLabel})`}</Text> : null}
      </Text>
      <View style={[styles.inputBox, focused && styles.inputBoxFocused]}>
        <Ionicons name={icon} size={Math.round(Number(styles.inputText.fontSize ?? 16) * 1.25)} color={focused || filled ? colors.forest : colors.textLight} />
        <TextInput
          {...input}
          onFocus={(e) => {
            setFocused(true);
            // keep this box above the phone's keyboard
            reveal(boxRef.current);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={styles.inputText}
        />
        {right}
      </View>
    </View>
  );
}

/** every size grows with the screen (1x phone, up to 1.45x tablet) */
function makeStyles(scale: number) {
  const z = (n: number) => Math.round(n * scale * 10) / 10;
  return StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f6f2ea" },
  scroll: { flexGrow: 1, paddingBottom: z(36), alignItems: "center" },

  /* hero */
  hero: {
    width: "100%",
    paddingBottom: z(92),
    overflow: "hidden",
    alignItems: "center",
  },
  heroInner: { width: "100%", maxWidth: z(480), alignItems: "center", paddingHorizontal: z(22), paddingTop: z(8) },
  langRow: { width: "100%", flexDirection: "row", justifyContent: "flex-end", marginTop: z(14) },
  wave: { position: "absolute", left: 0, right: 0, bottom: -1 },
  // only the logo's own circle (its green ring) is shown: no extra ring around it
  mascotRing: {
    width: z(116),
    height: z(116),
    borderRadius: z(58),
    alignItems: "center",
    justifyContent: "center",
    marginBottom: z(12),
    shadowColor: "#000",
    shadowOffset: { width: z(0), height: z(6) },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 6,
  },
  // the logo image is square with cream corners: clip it exactly at its own green circle (~90% of the image)
  logoDisc: {
    width: z(114),
    height: z(114),
    borderRadius: z(57),
    backgroundColor: "#FDF8E4",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  /* sign-up steps */
  stepsWrap: { flexDirection: "row", alignItems: "flex-start", justifyContent: "center", gap: z(0), marginTop: z(2) },
  stepItem: { flex: 1, alignItems: "center", gap: z(6), position: "relative" },
  stepDot: {
    width: z(28),
    height: z(28),
    borderRadius: z(14),
    backgroundColor: "#ece6da",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  stepDotOn: { backgroundColor: colors.forest },
  stepNum: { fontSize: z(13), fontWeight: "900", color: colors.textMid },
  stepLabel: { fontSize: z(12.5), fontWeight: "800", color: colors.textLight },
  stepLine: { position: "absolute", top: 13, left: "62%", right: "-38%", height: z(2), borderRadius: z(1), backgroundColor: "#ece6da" },
  backStep: { flexDirection: "row", alignItems: "center", gap: z(6), alignSelf: "flex-start" },
  backStepText: { fontSize: z(13.5), fontWeight: "800", color: colors.forest },
  title: { fontSize: z(25), lineHeight: z(32), height: z(40), fontWeight: "900", color: "#ffffff", textAlign: "center", letterSpacing: 0.2 },
  // always the height of two lines, so Sign up and Sign in have the same hero
  subtitle: { fontSize: z(14.5), lineHeight: z(21), height: z(46), color: "rgba(255,255,255,0.86)", textAlign: "center", marginTop: z(0), maxWidth: z(340) },

  /* form card, lifted over the hero */
  card: {
    width: "92%",
    maxWidth: z(460),
    marginTop: z(-58),
    backgroundColor: "#ffffff",
    borderRadius: z(26),
    padding: z(20),
    gap: z(16),
    shadowColor: "#1f3b33",
    shadowOffset: { width: z(0), height: z(10) },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
  },
  switchRow: {
    flexDirection: "row",
    backgroundColor: "#f1ece2",
    borderRadius: z(16),
    padding: z(4),
  },
  switchBtn: { flex: 1, paddingVertical: z(11), borderRadius: z(12), alignItems: "center" },
  switchBtnOn: { backgroundColor: colors.forest },
  switchText: { fontSize: z(15), fontWeight: "800", color: colors.textMid },
  switchTextOn: { color: "#ffffff", fontWeight: "900" },

  field: { gap: z(7) },
  label: { fontSize: z(13.5), fontWeight: "800", color: colors.textDark, letterSpacing: 0.2 },
  optional: { fontSize: z(12.5), fontWeight: "600", color: colors.textLight },
  hint: { fontSize: z(12), color: colors.textMid },
  inputBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: z(10),
    minHeight: z(52),
    paddingHorizontal: z(14),
    borderRadius: z(14),
    borderWidth: 1.5,
    borderColor: "#e6dfd2",
    backgroundColor: "#faf8f4",
  },
  inputBoxFocused: { borderColor: colors.forest, backgroundColor: "#ffffff" },
  inputText: { flex: 1, paddingVertical: z(12), fontSize: z(16), color: colors.textDark },
  selectText: { flex: 1, fontSize: z(16), color: colors.textDark },
  eye: { paddingLeft: z(6), paddingVertical: z(6) },

  /* children */
  childrenBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: z(12),
    padding: z(14),
    borderRadius: z(18),
    backgroundColor: "#eef6f2",
    borderWidth: 1,
    borderColor: "#d5eadf",
  },
  childrenIcon: { width: z(42), height: z(42), borderRadius: z(14), backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center" },
  childrenTitle: { fontSize: z(14.5), fontWeight: "800", color: colors.textDark },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: z(8) },
  stepBtn: {
    width: z(36),
    height: z(36),
    borderRadius: z(18),
    backgroundColor: colors.forest,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnOff: { backgroundColor: "#dfe7e3" },
  stepValue: { minWidth: z(26), textAlign: "center", fontSize: z(21), fontWeight: "900", color: colors.textDark },

  /* trust row */
  trustRow: { flexDirection: "row", justifyContent: "center", gap: z(18), marginTop: z(20), flexWrap: "wrap", paddingHorizontal: z(16) },
  trustItem: { flexDirection: "row", alignItems: "center", gap: z(5) },
  trustText: { fontSize: z(12.5), fontWeight: "700", color: colors.textMid },
  rules: { flexDirection: "row", flexWrap: "wrap", gap: z(10), marginTop: z(2) },
  rule: { flexDirection: "row", alignItems: "center", gap: z(4) },
  ruleText: { fontSize: z(12.5), color: colors.textMid, fontWeight: "600" },
  termsRow: { flexDirection: "row", alignItems: "center", gap: z(10) },
  checkbox: {
    width: z(24),
    height: z(24),
    borderRadius: z(7),
    borderWidth: 2,
    borderColor: "#c9bfab",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#ffffff",
  },
  checkboxOn: { backgroundColor: colors.forest, borderColor: colors.forest },
  termsText: { flex: 1, fontSize: z(14), color: colors.textDark },
  termsLink: { color: colors.forest, fontWeight: "800", textDecorationLine: "underline" },
  forgotLink: { alignSelf: "flex-end", paddingVertical: z(2) },
  noticeBox: { flexDirection: "row", gap: z(8), alignItems: "flex-start", backgroundColor: "#eef6f2", borderRadius: z(12), padding: z(12), borderWidth: 1, borderColor: "#d5eadf" },
  noticeText: { flex: 1, color: colors.textDark, fontSize: z(13.5), lineHeight: z(19) },
  errorBox: { flexDirection: "row", gap: z(8), alignItems: "flex-start", backgroundColor: "#fef3f2", borderRadius: z(12), padding: z(12), borderWidth: 1, borderColor: "#fecdca" },
  errorText: { flex: 1, color: "#b42318", fontSize: z(14), fontWeight: "600" },
  primary: {
    flexDirection: "row",
    gap: z(8),
    backgroundColor: colors.forest,
    borderRadius: z(16),
    paddingVertical: z(16),
    alignItems: "center",
    justifyContent: "center",
    marginTop: z(2),
    shadowColor: colors.forest,
    shadowOffset: { width: z(0), height: z(6) },
    shadowOpacity: 0.28,
    shadowRadius: 12,
    elevation: 4,
  },
  primaryText: { color: "#ffffff", fontSize: z(16.5), fontWeight: "900", letterSpacing: 0.3 },
  altLink: { alignSelf: "center", padding: z(4) },
  altText: { fontSize: z(14.5), color: colors.textMid, textAlign: "center" },
  altTextStrong: { color: colors.forest, fontWeight: "900" },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", justifyContent: "flex-end", alignItems: "center" },
  sheet: {
    width: "100%",
    maxWidth: z(520),
    maxHeight: "80%",
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: z(18),
    paddingTop: z(16),
    paddingBottom: z(24),
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: z(12) },
  sheetTitle: { fontSize: z(19), fontWeight: "900", color: colors.textDark },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: z(8),
    borderWidth: 1.5,
    borderColor: "#d6cdbb",
    borderRadius: radius,
    paddingHorizontal: z(12),
    marginBottom: z(8),
  },
  searchInput: { flex: 1, paddingVertical: z(11), fontSize: z(16), color: colors.textDark },
  countryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: z(13),
    paddingHorizontal: z(6),
    borderBottomWidth: 1,
    borderBottomColor: "#f1ede4",
  },
  countryText: { fontSize: z(16), color: colors.textDark },
  noResult: { textAlign: "center", color: colors.textMid, padding: z(20) },
});
}
