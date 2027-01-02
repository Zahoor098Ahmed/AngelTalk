import { useEffect, useRef, useState } from "react";
import { View, Pressable, StyleSheet, ScrollView } from "react-native";
import Text from "../components/AppText";
import TextInput from "../components/AppTextInput";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { ChildProfile, ContentTag } from "../types";
import { addChild, defaultTags, loadChildren } from "../modules/storage";
import { getChildLimit, refreshChildLimit } from "../modules/backendSync";
import { useSettings } from "../context/SettingsContext";
import { t } from "../modules/i18n";
import { speak } from "../modules/tts";
import BrandHeader from "../components/BrandHeader";
import ChildAvatar from "../components/ChildAvatar";
import SoftBackdrop from "../components/SoftBackdrop";
import BigButton from "../components/BigButton";
import { colors, radius, radiusLg } from "../theme";
import { useScreenScale } from "../modules/responsive";

interface Props {
  onDone: (child?: ChildProfile) => void;
  onBack: () => void;
}

type Step = "info" | "done";

const MIN_AGE = 1;
const MAX_AGE = 25; // the server accepts 1 to 25

/** The number of children the parent chose, when that many are already added; otherwise null. */
async function limitIfFull(): Promise<number | null> {
  const limit = await getChildLimit();
  return limit && loadChildren().length >= limit ? limit : null;
}

export default function EnrollChildScreen({ onDone, onBack }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const [step, setStep] = useState<Step>("info");
  const saving = useRef(false);
  // { limit } when this account already has as many children as the parent chose
  const [limitReached, setLimitReached] = useState<{ limit: number } | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      await refreshChildLimit();
      const limit = await limitIfFull();
      if (alive && limit) setLimitReached({ limit });
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [newChild, setNewChild] = useState<ChildProfile | null>(null);

  const ageNumber = parseInt(age, 10) || 0;
  const canSave = name.trim().length > 0 && ageNumber >= MIN_AGE && ageNumber <= MAX_AGE;

  function stepAge(by: number) {
    setAge(String(ageNumber ? Math.min(MAX_AGE, Math.max(MIN_AGE, ageNumber + by)) : 5));
  }

  async function saveChild() {
    if (!canSave || saving.current) return;
    saving.current = true;
    try {
      // checked again for every child, also after "Add another child"
      const limit = await limitIfFull();
      if (limit) setLimitReached({ limit });
      else addNewChild();
    } finally {
      saving.current = false;
    }
  }

  function addNewChild() {
    const allowedTags: ContentTag[] = defaultTags;
    const child: ChildProfile = {
      id: Date.now().toString(),
      name: name.trim(),
      age: ageNumber,
      diagnoses: [],
      allowedTags,
      enrolledAt: Date.now(),
      stars: 0,
      badges: [],
      generalConsent: true,
    };
    addChild(child);
    setNewChild(child);
    speak(t("childAdded", lang), lang, settings.soundEnabled);
    setStep("done");
  }

  async function handleAddAnother() {
    const limit = await limitIfFull();
    if (limit) setLimitReached({ limit });
    setStep("info");
    setName("");
    setAge("");
    setNewChild(null);
  }

  const { s: screenScale } = useScreenScale();
  const s = Math.min(1.25, screenScale);
  const contentMax = 460 * s;

  // the parent chose at sign-up how many children use the app; one more cannot be added here
  if (limitReached && step === "info") {
    const ar = lang === "ar-SA";
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <SafeAreaView style={{ flex: 1 }} edges={["top"]}>
          <ScrollView contentContainerStyle={styles.container}>
            <View style={{ width: "100%", maxWidth: contentMax }}>
              <Pressable onPress={onBack}>
                <Text style={[styles.backText, { fontSize: 16 * s }]}>← {t("back", lang)}</Text>
              </Pressable>
            </View>
            <View style={[styles.body, { gap: 16 * s }]}>
              <BrandHeader size={100 * s} />
              <Text style={[styles.title, { fontSize: 22 * s }]}>{ar ? "اكتمل عدد الأطفال" : "Children limit reached"}</Text>
              <Text style={[styles.stepLabel, { fontSize: 16 * s, maxWidth: contentMax }]}>
                {ar
                  ? `لقد اخترت ${limitReached.limit} ${limitReached.limit === 1 ? "طفلاً" : "أطفال"} عند إنشاء الحساب. لإضافة طفل آخر، غيّر "عدد الأطفال" من الإعدادات.`
                  : `You chose ${limitReached.limit} ${limitReached.limit === 1 ? "child" : "children"} when you created your account. To add another child, change "Number of children" in Settings.`}
              </Text>
              <BigButton onPress={onBack}>{t("back", lang)}</BigButton>
            </View>
          </ScrollView>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, overflow: "hidden" }}>
      <SoftBackdrop
        shapes={[
          { size: 260, top: -90, right: -80, color: "rgba(92,154,88,0.10)" },
          { size: 200, top: 180, left: -110, color: "rgba(201,138,61,0.09)" },
          { size: 240, bottom: -100, right: -60, color: "rgba(102,153,187,0.10)" },
        ]}
      />
      <SafeAreaView style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <Pressable onPress={onBack} style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]} hitSlop={6} accessibilityRole="button">
            <Ionicons name="arrow-back" size={18} color={colors.forest} />
            <Text style={styles.backBtnText}>{t("back", lang)}</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={[styles.panel, { maxWidth: contentMax, padding: 24 * s, gap: 20 * s }]}>
            {step === "info" ? (
              <>
                <View style={{ alignItems: "center", gap: 6 * s }}>
                  <BrandHeader size={100 * s} />
                  <Text style={[styles.title, { fontSize: 22 * s }]}>{t("addChild", lang)}</Text>
                  <Text style={[styles.sub, { fontSize: 15 * s }]}>{t("psEnrollSubtitle", lang)}</Text>
                </View>

                <View>
                  <Text style={[styles.label, { fontSize: 15 * s }]}>{t("childName", lang)}</Text>
                  <View style={styles.field}>
                    <Ionicons name="person-outline" size={20 * s} color={colors.forest} />
                    <TextInput
                      value={name}
                      onChangeText={setName}
                      placeholder={t("namePlaceholder", lang)}
                      maxLength={60}
                      autoCapitalize="words"
                      style={[styles.fieldInput, { fontSize: 17 * s, paddingVertical: 15 * s }]}
                    />
                  </View>
                </View>

                <View>
                  <Text style={[styles.label, { fontSize: 15 * s }]}>{t("childAge", lang)}</Text>
                  <View style={styles.ageRow}>
                    <Pressable
                      onPress={() => stepAge(-1)}
                      disabled={ageNumber <= MIN_AGE}
                      style={({ pressed }) => [styles.stepBtn, (pressed || ageNumber <= MIN_AGE) && { opacity: 0.45 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${t("childAge", lang)} −`}
                    >
                      <Ionicons name="remove" size={24} color={colors.forest} />
                    </Pressable>
                    <View style={[styles.field, { flex: 1 }]}>
                      <TextInput
                        value={age}
                        onChangeText={(v) => setAge(v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/\D/g, ""))}
                        keyboardType="number-pad"
                        maxLength={2}
                        placeholder={t("agePlaceholder", lang)}
                        style={[styles.fieldInput, { fontSize: 19 * s, paddingVertical: 14 * s, textAlign: "center", fontWeight: "700" }]}
                      />
                    </View>
                    <Pressable
                      onPress={() => stepAge(1)}
                      disabled={ageNumber >= MAX_AGE}
                      style={({ pressed }) => [styles.stepBtn, (pressed || ageNumber >= MAX_AGE) && { opacity: 0.45 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${t("childAge", lang)} +`}
                    >
                      <Ionicons name="add" size={24} color={colors.forest} />
                    </Pressable>
                  </View>
                </View>

                <BigButton variant="primary" disabled={!canSave} onPress={saveChild} style={{ width: "100%", minHeight: 60 * s }} textStyle={{ fontSize: 18 * s }}>
                  {t("addChild", lang)}
                </BigButton>
              </>
            ) : (
              <>
                <View style={{ alignItems: "center", gap: 12 * s }}>
                  {newChild && <ChildAvatar child={newChild} index={loadChildren().length - 1} size={Math.round(104 * s)} />}
                  <Text style={[styles.title, { fontSize: 24 * s }]}>{t("childAdded", lang)}</Text>
                  <Text style={[styles.sub, { fontSize: 17 * s }]}>
                    <Text style={{ fontWeight: "800", color: colors.textDark }}>{name.trim()}</Text> {t("hasBeenAdded", lang)}
                  </Text>
                </View>
                <BigButton variant="primary" onPress={() => onDone(newChild ?? undefined)} style={{ width: "100%", minHeight: 60 * s }} textStyle={{ fontSize: 18 * s }}>
                  {newChild ? `${t("startWithChild", lang)} ${newChild.name} →` : t("doneCheck", lang)}
                </BigButton>
                <Pressable onPress={handleAddAnother} style={styles.linkBtn} accessibilityRole="button">
                  <Text style={{ color: colors.forest, fontWeight: "700", fontSize: 15 * s }}>{t("addAnotherChild", lang)}</Text>
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, alignItems: "center", padding: 20 },
  body: { flex: 1, width: "100%", alignItems: "center", justifyContent: "center", paddingVertical: 12 },
  backText: { color: colors.textMid },
  stepLabel: { color: colors.textMid, textAlign: "center" },
  topBar: { flexDirection: "row", paddingHorizontal: 16, paddingTop: 12 },
  backBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.border },
  backBtnText: { color: colors.forest, fontWeight: "700", fontSize: 15 },
  page: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 20 },
  panel: {
    width: "100%",
    backgroundColor: colors.card,
    borderRadius: radiusLg,
    shadowColor: "#7a5c3e",
    shadowOpacity: 0.1,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  title: { fontWeight: "900", color: colors.textDark, textAlign: "center" },
  sub: { color: colors.textMid, textAlign: "center" },
  label: { fontWeight: "700", color: colors.textDark, marginBottom: 8 },
  field: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, borderRadius: radius, borderWidth: 1.5, borderColor: "#d6cdbb", backgroundColor: "#fdfbf7" },
  fieldInput: { flex: 1, minWidth: 0, color: colors.textDark },
  ageRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepBtn: { width: 54, height: 54, borderRadius: radius, alignItems: "center", justifyContent: "center", backgroundColor: colors.forestLight },
  linkBtn: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
