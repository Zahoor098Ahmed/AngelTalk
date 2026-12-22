import { useEffect, useRef, useState } from "react";
import { View, Pressable, StyleSheet, Animated, Easing, Modal, ScrollView, Image } from "react-native";
import Text from "../components/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Ionicons } from "@expo/vector-icons";
import type { ChildProfile } from "../types";
import { loadChildren, deleteChild, updateChild } from "../modules/storage";
import { describeFace, ensureFaceAI, hasFaceProfile, learnFace, matchFace, LEARN_DISTANCE } from "../modules/faceAI";
import { useSettings } from "../context/SettingsContext";
import { t } from "../modules/i18n";
import { prepareGreetings, speak } from "../modules/tts";
import Mascot from "../components/Mascot";
import BigButton from "../components/BigButton";
import { colors, radius, radiusSm } from "../theme";
import { useScreenScale } from "../modules/responsive";

interface Props {
  onMatch: (child: ChildProfile) => void;
  onNoMatch: () => void;
  onParentArea: () => void;
  onAdminPortal?: () => void;
  onEnrollChild?: () => void;
}

type Phase = "scanning" | "found" | "nomatch" | "error";

export default function FaceScanScreen({ onMatch, onNoMatch, onParentArea, onAdminPortal, onEnrollChild }: Props) {
  const { settings } = useSettings();
  const lang = settings.language;
  const { s, camSize: scanCameraSize, width, height } = useScreenScale();
  // Wide enough: put the action buttons side by side so nothing needs scrolling
  const sideBySide = width >= 560;
  const actionRowStyle = {
    width: "100%" as const,
    maxWidth: sideBySide ? 640 * Math.min(s, 1.2) : 360 * s,
    flexDirection: sideBySide ? ("row" as const) : ("column" as const),
    gap: 10 * s,
    paddingHorizontal: 20,
  };
  const actionBtn = sideBySide ? { flex: 1 } : { width: "100%" as const };
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [phase, setPhase] = useState<Phase>("scanning");
  const noMatch = phase === "nomatch";
  const camSize = noMatch ? Math.min(scanCameraSize, Math.max(150, Math.round(height * 0.28))) : scanCameraSize;
  const [statusMsg, setStatusMsg] = useState<string>(() => t("positionFaceHint", lang));
  const [foundName, setFoundName] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [childSelectModal, setChildSelectModal] = useState(false);
  const [childrenList, setChildrenList] = useState<ChildProfile[]>([]);
  const [scanAttempt, setScanAttempt] = useState(1);

  // Scan line animation
  const scanAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const kids = loadChildren();
    setChildrenList(kids);
    // the welcome ("Hello, Ali!") is made ready while the camera starts, so it plays the moment the child is found
    if (settings.soundEnabled) {
      void prepareGreetings(
        [...kids.map((c) => `${t("hello", lang)}, ${c.name}!`), t("noMatch", lang), t("scanning", lang)],
        lang,
      );
    }
  }, []);

  useEffect(() => {
    if (phase === "scanning" && !settings.reduceMotion) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(scanAnim, {
            toValue: 1,
            duration: 1600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(scanAnim, {
            toValue: 0,
            duration: 1600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ])
      ).start();
    } else {
      scanAnim.stopAnimation();
    }
  }, [phase, settings.reduceMotion]);

  useEffect(() => {
    if (!permission) return;
    if (!permission.granted) {
      requestPermission();
      return;
    }
    if (!streaming) return;

    let cancelled = false;

    async function runMultiPassScan() {
      setPhase("scanning");
      setStatusMsg(t("holdSteadyHint", lang));
      speak(t("scanning", lang), lang, settings.soundEnabled);

      await new Promise((r) => setTimeout(r, 1000));
      if (cancelled || !cameraRef.current) return;

      const children = loadChildren();
      setChildrenList(children);
      if (children.length === 0) {
        // No enrolled children yet
        setPhase("nomatch");
        setStatusMsg(t("noChildEnrolled", lang));
        return;
      }

      const hasCompatibleEmbeddings = children.some(hasFaceProfile);
      if (!hasCompatibleEmbeddings) {
        console.warn("[FaceScan] Enrolled profiles have legacy face embeddings. Re-enrollment required.");
        setPhase("nomatch");
        setStatusMsg(lang === "ar-SA" ? "افتح ملف الطفل من منطقة ولي الأمر" : lang === "ur-PK" ? "بچے کا پروفائل والدین کے حصے سے کھولیں" : "Open your child from the Parent / Doctor Area");
        return;
      }

      // Load the face AI (a few seconds on first launch)
      try {
        setStatusMsg(lang === "ar-SA" ? "جارٍ تجهيز التعرف على الوجه…" : lang === "ur-PK" ? "چہرہ پہچاننے کا نظام تیار ہو رہا ہے…" : "Getting face recognition ready…");
        await ensureFaceAI();
      } catch (err) {
        console.warn("[FaceScan] face AI failed to load:", err);
        if (!cancelled) {
          setPhase("error");
          setStatusMsg(t("cameraUnavailableMsg", lang));
        }
        return;
      }
      if (cancelled) return;

      // A login needs two shots in a row that match the same child
      let pending: { id: string; distance: number } | null = null;
      let sawFace = false;

      // Perform up to 4 scanning passes (total ~7 seconds)
      for (let pass = 1; pass <= 4; pass++) {
        if (cancelled || !cameraRef.current) return;
        setScanAttempt(pass);
        setStatusMsg(pass === 1 ? t("checkingFaceEllipsis", lang) : t("adjustingLighting", lang).replace("{n}", String(pass)));

        try {
          // Take 2 quick shots per pass; each one is checked on its own
          for (let shot = 0; shot < 2; shot++) {
            if (cancelled || !cameraRef.current) return;
            const photo = await cameraRef.current.takePictureAsync({
              quality: 0.6,
              skipProcessing: true,
            });
            if (cancelled) return;
            if (!photo?.uri) continue;

            const result = await describeFace(photo.uri);
            if (cancelled) return;
            const descriptor = "descriptor" in result ? result.descriptor : null;
            if (descriptor) sawFace = true;
            const match = descriptor ? matchFace(descriptor, children) : null;
            if (!match || !pending || pending.id !== match.child.id) {
              // no face / no match / first sighting: wait for a confirming shot
              pending = match ? { id: match.child.id, distance: match.distance } : null;
              if (shot < 1) await new Promise((r) => setTimeout(r, 180));
              continue;
            }
            // Confirmed by two shots; only learn from a clearly certain match
            if (descriptor && Math.max(pending.distance, match.distance) <= LEARN_DISTANCE) {
              updateChild(learnFace(match.child, descriptor));
            }
            setFoundName(match.child.name);
            setPhase("found");
            setStatusMsg(t("welcomeBack", lang).replace("{name}", match.child.name));
            speak(`${t("hello", lang)}, ${match.child.name}!`, lang, settings.soundEnabled);
            await new Promise((r) => setTimeout(r, 1100));
            if (!cancelled) onMatch(match.child);
            return;
          }
        } catch (err) {
          console.warn("[FaceScan] pass error:", err);
        }

        // Brief pause before next pass
        if (pass < 4) await new Promise((r) => setTimeout(r, 500));
      }

      if (!cancelled) {
        setPhase("nomatch");
        // No face at all in any shot: ask to come into the circle instead of "no match"
        setStatusMsg(sawFace ? t("noMatch", lang) : t("positionFaceHint", lang));
        speak(t("noMatch", lang), lang, settings.soundEnabled);
      }
    }

    runMultiPassScan();

    return () => {
      cancelled = true;
    };
  }, [permission?.granted, streaming, facing]);

  function restartScan() {
    setChildrenList(loadChildren());
    setPhase("scanning");
    setStreaming(false);
    setTimeout(() => setStreaming(true), 200);
  }

  function handleManualSelect(child: ChildProfile) {
    setChildSelectModal(false);
    speak(`${t("hello", lang)}, ${child.name}!`, lang, settings.soundEnabled);
    onMatch(child);
  }

  function handleDeleteChild(e: any, childId: string) {
    e?.stopPropagation?.();
    deleteChild(childId);
    setChildrenList(loadChildren());
  }

  const hour = new Date().getHours();
  const greeting =
    hour < 12
      ? t("morning", lang)
      : hour < 17
      ? t("afternoon", lang)
      : hour < 21
      ? t("evening", lang)
      : t("night", lang);

  const cameraReady = permission?.granted === true;
  const cameraUnavailable = permission?.granted === false;

  const scanTranslateY = scanAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-(camSize / 2 - 20), camSize / 2 - 20],
  });

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        style={{ flex: 1, width: "100%" }}
        contentContainerStyle={[styles.body, { gap: (noMatch ? 10 : 20) * s }, noMatch && styles.noMatchBody]}
      >
      <View style={{ alignItems: "center" }}>
        <Text style={[styles.greeting, { fontSize: 15 * s }]}>{greeting}</Text>
        <Text style={[styles.title, { fontSize: 32 * s }]}>{t("appName", lang)}</Text>
      </View>

      {/* Camera circular frame */}
      <View
        style={[
          styles.cameraWrap,
          { width: camSize, height: camSize, borderRadius: camSize / 2 },
          phase === "found" && { borderColor: colors.greenDeep },
        ]}
      >
        {cameraReady ? (
          <CameraView
            ref={cameraRef}
            style={styles.camera}
            facing={facing}
            onCameraReady={() => setStreaming(true)}
          />
        ) : (
          <View style={[styles.camera, { backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" }]}>
            <Ionicons name="camera-outline" size={48} color="#94a3b8" />
          </View>
        )}

        {/* Dynamic scanning laser / reticle */}
        {phase === "scanning" && !settings.reduceMotion && (
          <Animated.View
            style={[
              styles.scanLine,
              {
                transform: [{ translateY: scanTranslateY }],
              },
            ]}
          />
        )}

        {/* Circular reticle guide */}
        <View style={[styles.reticleGuide, { borderRadius: camSize / 2 }]} pointerEvents="none" />

        {phase === "found" && (
          <View style={[styles.overlay, { backgroundColor: "rgba(45,95,79,0.88)" }]}>
            <View style={styles.checkCircle}>
              <Ionicons name="checkmark" size={38} color="white" />
            </View>
            <Text style={styles.overlayName}>{foundName}</Text>
          </View>
        )}

        {phase === "nomatch" && (
          <View style={[styles.overlay, { backgroundColor: "rgba(30,41,59,0.85)" }]}>
            <Ionicons name="happy-outline" size={42 * s} color="white" />
            <Text style={[styles.overlayText, { fontSize: 14 * s }]}>{t("didntCatchFace", lang)}</Text>
          </View>
        )}

        {(phase === "error" || cameraUnavailable) && (
          <View style={[styles.overlay, { backgroundColor: "rgba(239,68,68,0.85)" }]}>
            <Ionicons name="alert-circle-outline" size={38} color="white" />
            <Text style={styles.overlayText}>{t("cameraNotAvailable", lang)}</Text>
          </View>
        )}

        {/* Flip camera button */}
        {cameraReady && phase === "scanning" && (
          <Pressable
            onPress={() => setFacing((prev) => (prev === "front" ? "back" : "front"))}
            style={styles.flipBtn}
            hitSlop={8}
          >
            <Ionicons name="camera-reverse-outline" size={20} color="white" />
          </Pressable>
        )}
      </View>

      <Mascot mood={phase === "found" ? "excited" : noMatch ? "love" : "thinking"} size={Math.round((noMatch ? 60 : 84) * s)} />

      <View style={[styles.statusCard, noMatch && styles.noMatchStatusCard]}>
        <Text style={[styles.statusText, { fontSize: 20 * s }]}>
          {phase === "scanning"
            ? t("scanningFaceEllipsis", lang)
            : phase === "found"
            ? t("matchFound", lang)
            : phase === "nomatch"
            ? t("lookedEverywhere", lang)
            : t("cameraUnavailableMsg", lang)}
        </Text>
        <Text style={[styles.statusSub, { fontSize: 14 * s }]}>{statusMsg}</Text>

        {phase === "scanning" && (
          <View style={{ flexDirection: "row", gap: 10, marginTop: 10, flexWrap: "wrap", justifyContent: "center" }}>
            {/* {childrenList.length > 0 && (
              <Pressable
                onPress={() => {
                  setChildrenList(loadChildren());
                  setChildSelectModal(true);
                }}
                style={styles.pillBtn}
              >
                <Ionicons name="people-circle" size={18} color={colors.forest} />
                <Text style={{ color: colors.forest, fontSize: 13, fontWeight: "700" }}>
                  {t("selectChildProfileBtn", lang)}
                </Text>
              </Pressable>
            )} */}
            <Pressable
              onPress={() => (onEnrollChild ? onEnrollChild() : onParentArea())}
              style={[styles.pillBtnPrimary, { paddingVertical: 8 * s, paddingHorizontal: 16 * s, borderRadius: 20 * s }]}
            >
              <Ionicons name="person-add" size={16 * s} color="white" />
              <Text style={{ color: "white", fontSize: 13 * s, fontWeight: "700" }}>
                {t("addChild", lang)}
              </Text>
            </Pressable>
          </View>
        )}
      </View>

      {/* Action buttons on nomatch or error */}
      {phase === "nomatch" && (
        <View style={actionRowStyle}>
          {childrenList.length === 0 ? (
            <>
              <BigButton variant="mint" onPress={onEnrollChild ?? onParentArea} style={actionBtn}>
                <Ionicons name="person-add" size={18} color="white" style={{ marginRight: 6 }} />
                <Text style={styles.btnText}>{t("addChild", lang)}</Text>
              </BigButton>
              <BigButton variant="ghost" onPress={restartScan} style={actionBtn}>
                <Ionicons name="refresh" size={16} color={colors.forest} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.forest, fontWeight: "700" }}>{t("scanAgainBtn", lang)}</Text>
              </BigButton>
            </>
          ) : (
            <>
              <BigButton variant="mint" onPress={restartScan} style={actionBtn}>
                <Ionicons name="refresh" size={18} color="white" style={{ marginRight: 6 }} />
                <Text style={styles.btnText}>{t("scanAgainBtn", lang)}</Text>
              </BigButton>
              {/* <BigButton
                variant="primary"
                onPress={() => {
                  setChildrenList(loadChildren());
                  setChildSelectModal(true);
                }}
                style={{ flex: 1 }}
              >
                <Ionicons name="person" size={18} color="white" style={{ marginRight: 6 }} />
                <Text style={styles.btnText}>{t("selectChildBtn", lang)}</Text>
              </BigButton> */}
              <BigButton
                variant="ghost"
                onPress={onEnrollChild ?? onParentArea}
                style={{ ...actionBtn, borderWidth: 1.5, borderColor: colors.forest }}
              >
                <Ionicons name="person-add" size={18} color={colors.forest} style={{ marginRight: 6 }} />
                <Text style={{ color: colors.forest, fontWeight: "700", fontSize: 15 }}>{t("addChild", lang)}</Text>
              </BigButton>
            </>
          )}
        </View>
      )}

      {(phase === "error" || cameraUnavailable) && (
        <View style={actionRowStyle}>
          {/* {childrenList.length > 0 && (
            <BigButton
              variant="primary"
              onPress={() => {
                setChildrenList(loadChildren());
                setChildSelectModal(true);
              }}
              style={actionBtn}
            >
              <Ionicons name="person" size={18} color="white" style={{ marginRight: 6 }} />
              <Text style={styles.btnText}>{t("selectChildBtn", lang)}</Text>
            </BigButton>
          )} */}
          <BigButton variant="mint" onPress={onEnrollChild ?? onParentArea} style={actionBtn}>
            <Ionicons name="person-add" size={18} color="white" style={{ marginRight: 6 }} />
            <Text style={styles.btnText}>{t("addChild", lang)}</Text>
          </BigButton>
          <BigButton variant="ghost" onPress={onNoMatch} style={actionBtn}>
            <Text style={{ color: colors.forest, fontWeight: "700" }}>{t("continueWithoutCamera", lang)}</Text>
          </BigButton>
        </View>
      )}

      </ScrollView>

      {/* Footer controls */}
      <View style={[styles.footer, noMatch && styles.noMatchFooter]}>
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
          {false && (
            <Pressable onPress={onEnrollChild ?? onParentArea} style={styles.parentBtn}>
              <Text style={[styles.parentBtnText, { fontSize: 13 * s }]}>{t("addChild", lang)}</Text>
            </Pressable>
          )}
          {/* {childrenList.length > 0 && (
            <Pressable
              onPress={() => {
                setChildrenList(loadChildren());
                setChildSelectModal(true);
              }}
              style={styles.parentBtn}
            >
              <Text style={styles.parentBtnText}>{t("selectChildProfileBtn", lang)}</Text>
            </Pressable>
          )} */}
          <Pressable onPress={onParentArea} style={styles.parentBtn}>
            <Ionicons name="lock-closed" size={15 * s} color={colors.forest} />
            <Text style={[styles.parentBtnText, { fontSize: 14 * s }]}>{t("parentPin", lang)}</Text>
          </Pressable>
          {onAdminPortal && (
            <Pressable
              onPress={onAdminPortal}
              style={[
                styles.parentBtn,
                { backgroundColor: "#0f172a", borderWidth: 1, borderColor: "#334155" },
              ]}
            >
              <Text style={[styles.parentBtnText, { color: "#10b981", fontWeight: "800" }]}>
                {t("adminPortalBtn", lang)}
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Manual Child Profile Selection Modal */}
      {/*
      <Modal visible={childSelectModal} animationType="slide" transparent>
        <View style={styles.modalBg}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{t("chooseChildProfileTitle", lang)}</Text>
              <Pressable onPress={() => setChildSelectModal(false)} hitSlop={10}>
                <Ionicons name="close-circle" size={26} color={colors.textLight} />
              </Pressable>
            </View>
            <Text style={styles.modalSub}>{t("tapChildProfileHint", lang)}</Text>

            <ScrollView contentContainerStyle={styles.childGrid} showsVerticalScrollIndicator={false}>
              {childrenList.map((child) => (
                <View key={child.id} style={styles.childCard}>
                  <Pressable
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 14 }}
                    onPress={() => handleManualSelect(child)}
                  >
                    {child.photoUrl ? (
                      <Image source={{ uri: child.photoUrl }} style={styles.childAvatar} />
                    ) : (
                      <View style={[styles.childAvatar, styles.avatarPlaceholder]}>
                        <Ionicons name="person" size={28} color={colors.forest} />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.childName}>{child.name}</Text>
                      <Text style={styles.childMeta}>
                        {t("ageLabel", lang)} {child.age} · ⭐ {child.stars ?? 0}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={(e) => handleDeleteChild(e, child.id)}
                    hitSlop={10}
                    style={{ padding: 8, borderRadius: 8, backgroundColor: "rgba(239, 68, 68, 0.08)" }}
                  >
                    <Ionicons name="trash-outline" size={18} color="#ef4444" />
                  </Pressable>
                </View>
              ))}
              {childrenList.length === 0 && (
                <View style={{ alignItems: "center", paddingVertical: 18, gap: 8 }}>
                  <Ionicons name="person-add" size={30} color={colors.forest} />
                  <Text style={{ color: colors.textLight, fontSize: 14 }}>{t("noChildEnrolled", lang)}</Text>
                </View>
              )}
            </ScrollView>

            <View style={{ marginTop: 14, gap: 8 }}>
              <BigButton
                variant="mint"
                onPress={() => {
                  setChildSelectModal(false);
                  if (onEnrollChild) {
                    onEnrollChild();
                  } else {
                    onParentArea();
                  }
                }}
                style={{ width: "100%" }}
              >
                <Ionicons name="person-add" size={18} color="white" style={{ marginRight: 6 }} />
                <Text style={styles.btnText}>+ {t("addChild", lang)}</Text>
              </BigButton>

              <BigButton variant="ghost" onPress={() => setChildSelectModal(false)} style={{ width: "100%" }}>
                <Text style={{ color: colors.textLight, fontWeight: "700" }}>{t("cancel", lang)}</Text>
              </BigButton>
            </View>
          </View>
        </View>
      </Modal>
      */}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: "center",
    paddingHorizontal: 24,
    paddingTop: 16,
  },
  body: {
    flexGrow: 1,
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
  },
  noMatchBody: { paddingVertical: 8 },
  noMatchStatusCard: { paddingVertical: 12 },
  noMatchFooter: { paddingTop: 8, paddingBottom: 12 },
  greeting: { fontSize: 15, color: colors.forest, fontWeight: "700", backgroundColor: "rgba(45,95,79,0.08)", paddingHorizontal: 14, paddingVertical: 5, borderRadius: 14, overflow: "hidden" },
  title: { fontSize: 32, fontWeight: "900", color: colors.forest, marginTop: 8, letterSpacing: 0.5 },
  cameraWrap: {
    width: 260,
    height: 260,
    borderRadius: 130,
    overflow: "hidden",
    borderWidth: 5,
    borderColor: colors.forest,
    backgroundColor: "#1e293b",
    position: "relative",
  },
  camera: { width: "100%", height: "100%" },
  scanLine: {
    position: "absolute",
    left: 10,
    right: 10,
    top: "50%",
    height: 3,
    backgroundColor: "#10b981",
    shadowColor: "#10b981",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
    borderRadius: 2,
    zIndex: 10,
  },
  reticleGuide: {
    position: "absolute",
    top: 20,
    left: 20,
    right: 20,
    bottom: 20,
    borderRadius: 110,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.3)",
    borderStyle: "dashed",
  },
  flipBtn: {
    position: "absolute",
    top: 14,
    right: 14,
    backgroundColor: "rgba(0,0,0,0.5)",
    borderRadius: 20,
    padding: 8,
    zIndex: 12,
  },
  checkCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#10b981",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    zIndex: 20,
  },
  overlayName: { color: "white", fontSize: 22, fontWeight: "800" },
  overlayText: { color: "white", fontSize: 14, textAlign: "center", paddingHorizontal: 16 },
  statusCard: { alignItems: "center", backgroundColor: "white", borderRadius: 24, paddingVertical: 18, paddingHorizontal: 26, width: "88%", maxWidth: 380, shadowColor: "#7a5c3e", shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  statusText: { fontSize: 20, color: colors.textDark, fontWeight: "800", textAlign: "center" },
  statusSub: { color: colors.textLight, fontSize: 14, marginTop: 4, textAlign: "center" },
  actionRow: {
    flexDirection: "row",
    gap: 12,
    width: "100%",
    maxWidth: 340,
    marginTop: 8,
  },
  btnText: { color: "white", fontWeight: "700", fontSize: 15 },
  footer: { paddingTop: 12, paddingBottom: 20, width: "100%", alignItems: "center" },
  parentBtn: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 11, paddingHorizontal: 20, borderRadius: 24, backgroundColor: "white", borderWidth: 1.5, borderColor: "rgba(45,95,79,0.25)", shadowColor: "#2d5f4f", shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  parentBtnText: { color: colors.forest, fontSize: 14, fontWeight: "800" },
  modalBg: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: "white",
    borderRadius: radius,
    padding: 20,
    width: "100%",
    maxWidth: 400,
    maxHeight: "80%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  modalTitle: { fontSize: 20, fontWeight: "800", color: colors.textDark },
  modalSub: { fontSize: 13, color: colors.textLight, marginTop: 4, marginBottom: 16 },
  childGrid: { gap: 12 },
  childCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#f8fafc",
    borderWidth: 1.5,
    borderColor: "#e2e8f0",
    borderRadius: radiusSm,
    padding: 12,
    gap: 14,
  },
  childAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#e2e8f0",
  },
  avatarPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  childName: { fontSize: 17, fontWeight: "800", color: colors.textDark, flex: 1 },
  childMeta: { fontSize: 13, color: colors.textLight, fontWeight: "600" },
  pillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(45,95,79,0.1)",
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
  },
  pillBtnPrimary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.forest,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
  },
});
