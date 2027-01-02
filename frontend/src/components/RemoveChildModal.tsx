import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Text from "./AppText";
import ChildAvatar from "./ChildAvatar";
import PinGate from "./PinGate";
import { useSettings } from "../context/SettingsContext";
import { deleteChild, loadChildren } from "../modules/storage";
import { tapFeedback } from "../modules/haptics";
import type { ChildProfile, LanguageCode } from "../types";
import { colors } from "../theme";

const pick = (lang: LanguageCode, en: string, ar: string, ur: string) => (lang === "ar-SA" ? ar : lang === "ur-PK" ? ur : en);

/** The bin next to a child's name. */
export function RemoveChildButton({ child, onPress }: { child: ChildProfile; onPress: () => void }) {
  const { settings } = useSettings();
  return (
    <Pressable
      onPress={() => {
        tapFeedback();
        onPress();
      }}
      hitSlop={6}
      style={({ pressed }) => [styles.bin, pressed && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel={pick(settings.language, `Remove ${child.name}`, `حذف ${child.name}`, `${child.name} کو ہٹائیں`)}
    >
      <Ionicons name="trash-outline" size={19} color="#b42318" />
    </Pressable>
  );
}

/**
 * Asks before a child is removed from the account (on every device).
 * `askPasscode`: for screens a child can reach, the parent passcode comes first.
 */
export default function RemoveChildModal({ child, askPasscode, onClose }: { child: ChildProfile | null; askPasscode?: boolean; onClose: () => void }) {
  if (!child) return null;
  const confirm = <Confirm key={child.id} child={child} onClose={onClose} />;
  return (
    <Modal visible transparent={!askPasscode} animationType="fade" onRequestClose={onClose}>
      {askPasscode ? (
        <SafeAreaProvider>
          <PinGate onCancel={onClose}>{confirm}</PinGate>
        </SafeAreaProvider>
      ) : (
        confirm
      )}
    </Modal>
  );
}

function Confirm({ child, onClose }: { child: ChildProfile; onClose: () => void }) {
  const { settings } = useSettings();
  const lang = settings.language;
  const [index] = useState(() => loadChildren().findIndex((c) => c.id === child.id));
  return (
    <View style={styles.backdrop}>
      <View style={styles.card}>
        <ChildAvatar child={child} index={index} size={64} />
        <Text style={styles.title}>{pick(lang, `Remove ${child.name}?`, `حذف ${child.name}؟`, `${child.name} کو ہٹائیں؟`)}</Text>
        <Text style={styles.age}>{pick(lang, `Age ${child.age}`, `العمر ${child.age}`, `عمر ${child.age}`)}</Text>
        <View style={styles.warning}>
          <Ionicons name="warning" size={20} color="#b42318" />
          <Text style={styles.warningText}>
            {pick(lang, "Warning: this cannot be undone", "تحذير: لا يمكن التراجع عن ذلك", "خبردار: یہ واپس نہیں ہو سکتا")}
          </Text>
        </View>
        <Text style={styles.text}>
          {pick(
            lang,
            "This child's profile and progress will be removed from all your devices. The words and pictures on the board stay.",
            "سيتم حذف ملف هذا الطفل وتقدّمه من جميع أجهزتك. تبقى الكلمات والصور على اللوحة.",
            "اس بچے کا پروفائل اور پیش رفت آپ کے تمام آلات سے ہٹا دی جائے گی۔ بورڈ کے الفاظ اور تصاویر باقی رہیں گی۔",
          )}
        </Text>
        <View style={styles.buttons}>
          <Pressable onPress={onClose} style={[styles.btn, styles.cancel]} accessibilityRole="button">
            <Text style={[styles.btnText, { color: colors.textDark }]}>{pick(lang, "Cancel", "إلغاء", "منسوخ کریں")}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              tapFeedback();
              deleteChild(child.id);
              onClose();
            }}
            style={[styles.btn, styles.remove]}
            accessibilityRole="button"
          >
            <Text style={[styles.btnText, { color: "#ffffff" }]}>{pick(lang, "Remove", "حذف", "ہٹائیں")}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bin: { width: 40, height: 40, borderRadius: 12, backgroundColor: "#fdecea", alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.45)", alignItems: "center", justifyContent: "center", padding: 20 },
  card: { width: "100%", maxWidth: 400, backgroundColor: "#ffffff", borderRadius: 22, padding: 22, alignItems: "center", gap: 6 },
  title: { fontSize: 20, fontWeight: "800", color: colors.textDark, textAlign: "center", marginTop: 8 },
  age: { fontSize: 14, fontWeight: "600", color: colors.textMid },
  warning: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, alignSelf: "stretch", backgroundColor: "#fdecea", borderRadius: 12, paddingVertical: 10, paddingHorizontal: 12, marginTop: 8 },
  warningText: { flexShrink: 1, fontSize: 14, fontWeight: "800", color: "#b42318" },
  text: { fontSize: 14, lineHeight: 21, color: colors.textMid, textAlign: "center", marginTop: 6 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 16, alignSelf: "stretch" },
  btn: { flex: 1, minHeight: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  cancel: { backgroundColor: "#eef2f0" },
  remove: { backgroundColor: "#b42318" },
  btnText: { fontSize: 15, fontWeight: "800" },
});
