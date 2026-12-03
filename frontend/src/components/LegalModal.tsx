import { Modal, View, Pressable, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Text from "./AppText";
import { colors } from "../theme";

interface Props {
  visible: boolean;
  onClose: () => void;
  /** "ar-SA" shows the Arabic text */
  lang: string;
  /** optional: the parent ticks "I agree" from here */
  onAgree?: () => void;
}

type Section = { title: string; body: string[] };

/**
 * DRAFT Terms of Use & Privacy Policy shown inside the app.
 * It describes what the app really does today; it must be reviewed (ideally by a lawyer) before release.
 */
const EN: { heading: string; updated: string; sections: Section[] } = {
  heading: "Terms of Use & Privacy Policy",
  updated: "Last updated: December 2026",
  sections: [
    {
      title: "1. About Angel Talk",
      body: [
        "Angel Talk is a picture-based communication (AAC) app that helps children speak using pictures and voice. It is provided by Hope Bridge Digital.",
        "A parent or guardian creates the account and sets up the app for their children. Children use the app under the parent's supervision.",
      ],
    },
    {
      title: "2. Your account",
      body: [
        "You must be an adult (18+) and the child's parent or legal guardian to create an account.",
        "Keep your password private. You are responsible for activity on your account.",
        "Please give correct details. You can change the number of children in Settings.",
      ],
    },
    {
      title: "3. Information we collect",
      body: [
        "Parent account: your name, email address, password (stored encrypted), country, the number of children, and your phone number if you choose to give it.",
        "Child profiles: the child's name, age and needs you enter, so the app can be set up for them.",
        "The child's board (words, pictures, settings) and face data for face sign-in are kept on your device.",
        "We do not sell your information and we do not show advertising.",
      ],
    },
    {
      title: "4. How we use it",
      body: [
        "To create and protect your account, let you sign in on your devices, and restore your child's profile.",
        "To keep the app working and safe, and to answer you if you contact us.",
      ],
    },
    {
      title: "5. Services the app uses",
      body: [
        "Some pictures come from ARASAAC (arasaac.org), and some spoken words in other languages are produced by an online text-to-speech service. Only the word to be spoken is sent, never your account details.",
      ],
    },
    {
      title: "6. Children's privacy",
      body: [
        "The app is made for children but is set up and controlled by the parent. We only collect what is needed for the app to work, and the parent can see, change or delete it at any time.",
      ],
    },
    {
      title: "7. Deleting your account",
      body: [
        "You can delete your account at any time in the app: Parent area → Account → Delete account. This permanently removes your account and your children's profiles from our server.",
      ],
    },
    {
      title: "8. Acceptable use",
      body: [
        "Do not misuse the app, try to access other people's data, or upload content that is harmful or that you do not have the right to use.",
      ],
    },
    {
      title: "9. Changes",
      body: ["We may update these terms. If the changes are important, we will tell you in the app."],
    },
  ],
};

const AR: typeof EN = {
  heading: "شروط الاستخدام وسياسة الخصوصية",
  updated: "آخر تحديث: ديسمبر 2026",
  sections: [
    {
      title: "١. عن Angel Talk",
      body: [
        "Angel Talk تطبيق تواصل بالصور (AAC) يساعد الأطفال على التعبير بالصور والصوت، ويقدّمه Hope Bridge Digital.",
        "ينشئ ولي الأمر الحساب ويُعدّ التطبيق لأطفاله، ويستخدم الأطفال التطبيق تحت إشرافه.",
      ],
    },
    {
      title: "٢. حسابك",
      body: [
        "يجب أن تكون بالغاً (١٨ عاماً فأكثر) وولي أمر الطفل أو الوصي القانوني لإنشاء حساب.",
        "حافظ على سرية كلمة المرور، فأنت مسؤول عن النشاط في حسابك.",
        "يرجى إدخال بيانات صحيحة، ويمكنك تغيير عدد الأطفال من الإعدادات.",
      ],
    },
    {
      title: "٣. المعلومات التي نجمعها",
      body: [
        "حساب ولي الأمر: الاسم، البريد الإلكتروني، كلمة المرور (مشفّرة)، البلد، عدد الأطفال، ورقم الهاتف إن اخترت إدخاله.",
        "ملفات الأطفال: اسم الطفل وعمره واحتياجاته التي تُدخلها لإعداد التطبيق له.",
        "تبقى لوحة الطفل (الكلمات والصور والإعدادات) وبيانات الوجه لتسجيل الدخول بالوجه على جهازك.",
        "لا نبيع معلوماتك ولا نعرض إعلانات.",
      ],
    },
    {
      title: "٤. كيف نستخدمها",
      body: [
        "لإنشاء حسابك وحمايته، وتسجيل دخولك على أجهزتك، واستعادة ملف طفلك.",
        "للحفاظ على عمل التطبيق وأمانه، وللرد عليك عند تواصلك معنا.",
      ],
    },
    {
      title: "٥. خدمات يستخدمها التطبيق",
      body: [
        "بعض الصور من ARASAAC (arasaac.org)، وبعض الكلمات المنطوقة بلغات أخرى تُنتجها خدمة تحويل نص إلى كلام عبر الإنترنت. تُرسَل الكلمة المطلوب نطقها فقط، ولا تُرسَل بيانات حسابك.",
      ],
    },
    {
      title: "٦. خصوصية الأطفال",
      body: [
        "التطبيق مصمَّم للأطفال لكن ولي الأمر هو من يُعدّه ويتحكم فيه. نجمع فقط ما يلزم لعمل التطبيق، ويمكن لولي الأمر الاطلاع عليه أو تغييره أو حذفه في أي وقت.",
      ],
    },
    {
      title: "٧. حذف حسابك",
      body: [
        "يمكنك حذف حسابك في أي وقت من التطبيق: منطقة ولي الأمر ← الحساب ← حذف الحساب. يؤدي ذلك إلى حذف حسابك وملفات أطفالك نهائياً من خادمنا.",
      ],
    },
    {
      title: "٨. الاستخدام المقبول",
      body: ["لا تُسئ استخدام التطبيق، ولا تحاول الوصول إلى بيانات الآخرين، ولا ترفع محتوى ضاراً أو لا تملك حق استخدامه."],
    },
    {
      title: "٩. التغييرات",
      body: ["قد نُحدّث هذه الشروط، وإذا كانت التغييرات مهمة فسنُعلمك داخل التطبيق."],
    },
  ],
};

export default function LegalModal({ visible, onClose, lang, onAgree }: Props) {
  const ar = lang === "ar-SA";
  const doc = ar ? AR : EN;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.header}>
          <View style={styles.headerIcon}>
            <Ionicons name="document-text" size={20} color={colors.forest} />
          </View>
          <Text style={styles.heading} numberOfLines={2}>
            {doc.heading}
          </Text>
          <Pressable onPress={onClose} hitSlop={10} style={styles.close} accessibilityLabel={ar ? "إغلاق" : "Close"}>
            <Ionicons name="close" size={24} color={colors.textDark} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          <Text style={styles.updated}>{doc.updated}</Text>
          {doc.sections.map((s) => (
            <View key={s.title} style={styles.section}>
              <Text style={styles.sectionTitle}>{s.title}</Text>
              {s.body.map((p, i) => (
                <Text key={i} style={styles.paragraph}>
                  {p}
                </Text>
              ))}
            </View>
          ))}
        </ScrollView>
        <View style={styles.footer}>
          <Pressable
            onPress={() => {
              onAgree?.();
              onClose();
            }}
            style={({ pressed }) => [styles.agree, pressed && { opacity: 0.9 }]}
          >
            <Text style={styles.agreeText}>{onAgree ? (ar ? "أوافق" : "I Agree") : ar ? "إغلاق" : "Close"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f6f2ea" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: "#ffffff",
    borderBottomWidth: 1,
    borderBottomColor: "#ece6da",
  },
  headerIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: "#eef6f2", alignItems: "center", justifyContent: "center" },
  heading: { flex: 1, fontSize: 18, fontWeight: "900", color: colors.textDark },
  close: { padding: 4 },
  body: { padding: 20, paddingBottom: 30, maxWidth: 720, width: "100%", alignSelf: "center", gap: 18 },
  updated: { fontSize: 13, fontWeight: "700", color: colors.textMid },
  section: { backgroundColor: "#ffffff", borderRadius: 18, padding: 16, gap: 8, borderWidth: 1, borderColor: "#efe9e1" },
  sectionTitle: { fontSize: 16, fontWeight: "900", color: colors.forest },
  paragraph: { fontSize: 14.5, lineHeight: 22, color: colors.textDark },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: "#ece6da", backgroundColor: "#ffffff" },
  agree: { backgroundColor: colors.forest, borderRadius: 16, paddingVertical: 15, alignItems: "center", maxWidth: 460, width: "100%", alignSelf: "center" },
  agreeText: { color: "#ffffff", fontSize: 16, fontWeight: "900" },
});
