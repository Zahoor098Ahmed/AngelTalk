import { useEffect, useMemo, useState } from "react";
import { Image, Platform, StyleSheet, View, type ImageProps } from "react-native";
import { SvgUri, SvgXml } from "react-native-svg";
import { cachedWordImage, normalizeWordImage } from "../modules/normalizeWordImage";
import { cachedSoftRed, softenRedNative } from "../modules/nativeSoftenRed";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** base64 -> text (UTF-8), without relying on atob / TextDecoder being on the phone */
function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  let hex = "";
  for (let i = 0; i < clean.length; i += 4) {
    const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | (B64.indexOf(clean[i + 2] ?? "A") << 6) | B64.indexOf(clean[i + 3] ?? "A");
    const bytes = [(n >> 16) & 255, (n >> 8) & 255, n & 255].slice(0, Math.max(1, Math.min(3, clean.length - i - 1)));
    for (const b of bytes) hex += "%" + b.toString(16).padStart(2, "0");
  }
  return decodeURIComponent(hex);
}

/** Phones' <Image> cannot draw SVG: both "data:image/svg+xml,<svg…>" and "data:image/svg+xml;base64,…" are drawn with SvgXml instead. */
function getInlineSvg(uri?: string): string | undefined {
  const plain = "data:image/svg+xml,";
  const base64 = "data:image/svg+xml;base64,";
  try {
    if (uri?.startsWith(plain)) return decodeURIComponent(uri.slice(plain.length));
    // the web browser already draws these well (as before); only phones need the SVG drawer
    if (Platform.OS !== "web" && uri?.startsWith(base64)) return decodeBase64Utf8(uri.slice(base64.length));
  } catch {
    /* not a readable SVG: falls back to <Image> */
  }
  return undefined;
}

/** Shared, shadow-free picture frame for word images throughout the app. */
export default function SmartImage({ source, style, resizeMode = "contain", crisp = true, softenRed = false, transparentBackground = false, ...rest }: ImageProps & { crisp?: boolean | "detail"; softenRed?: boolean | "all" | "health"; transparentBackground?: boolean }) {
  const uri = (source as { uri?: string } | undefined)?.uri;
  const inlineSvg = getInlineSvg(uri);
  // Lighten reds without washing out the other original colors.
  const colorTreatment = softenRed === "all" ? true : softenRed;
  const cached = useMemo(() => Platform.OS === "web" && uri && !inlineSvg
    ? cachedWordImage(uri, crisp, colorTreatment, transparentBackground)
    : undefined, [uri, crisp, colorTreatment, transparentBackground, inlineSvg]);
  const [normalized, setNormalized] = useState<{ original: string; uri: string; crisp: boolean | "detail"; softenRed: boolean | "all" | "health"; transparentBackground: boolean }>();
  useEffect(() => {
    if (Platform.OS !== "web" || !uri || inlineSvg || cached) return;
    let current = true;
    normalizeWordImage(uri, crisp, colorTreatment, transparentBackground).then((next) => {
      if (current) setNormalized({ original: uri, uri: next, crisp, softenRed: colorTreatment, transparentBackground });
    });
    return () => { current = false; };
  }, [uri, crisp, colorTreatment, inlineSvg, transparentBackground, cached]);
  // Phones: the same red softening as the web (Skia), saved once per picture.
  const nativeSoften = Platform.OS !== "web" && !!uri && !inlineSvg && !!colorTreatment && !/\.svg(\?|$)/i.test(uri);
  const nativeMode = colorTreatment === "health" ? "health" : true;
  const [nativeSoft, setNativeSoft] = useState<{ original: string; uri: string | null }>();
  const [nativeGaveUp, setNativeGaveUp] = useState(false);
  useEffect(() => {
    if (!nativeSoften || !uri) return;
    setNativeGaveUp(false);
    const ready = cachedSoftRed(uri, nativeMode);
    if (ready) {
      setNativeSoft({ original: uri, uri: ready });
      return;
    }
    let current = true;
    // never leave a tile empty for long: only a very slow / failed picture shows its original
    const timer = setTimeout(() => current && setNativeGaveUp(true), 6000);
    softenRedNative(uri, nativeMode).then((out) => {
      if (!current) return;
      clearTimeout(timer);
      setNativeSoft({ original: uri, uri: out });
    });
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [uri, nativeSoften, nativeMode]);
  const nativeDone = nativeSoft?.original === uri;
  const nativeUri = nativeSoften && nativeDone ? nativeSoft?.uri ?? undefined : undefined;

  const finalUri = Platform.OS !== "web"
    ? nativeUri
    : normalized?.original === uri && normalized?.crisp === crisp && normalized?.softenRed === colorTreatment && normalized?.transparentBackground === transparentBackground
      ? normalized.uri
      : cached;
  const displaySource = finalUri ? { ...(source as object), uri: finalUri } : source;
  // Keep the frame in place while the image gets its final crop and colors.
  const preparing = Platform.OS === "web"
    ? !!uri && !inlineSvg && !finalUri
    : nativeSoften && !nativeDone && !nativeGaveUp;
  return (
    <View style={[style as object, styles.frame, transparentBackground && styles.transparent]}>
      <View style={[styles.picture, transparentBackground && styles.transparent]}>
        {inlineSvg ? <SvgXml xml={inlineSvg} width="100%" height="100%" /> : uri && Platform.OS !== "web" && /\.svg(\?|$)/i.test(uri) ? (
          <SvgUri uri={uri} width="100%" height="100%" onError={() => rest.onError?.({} as never)} />
        ) : !preparing ? (
          <Image
            resizeMethod={Platform.OS === "android" ? "auto" : undefined}
            {...rest}
            source={displaySource}
            style={StyleSheet.absoluteFill}
            resizeMode={resizeMode}
            fadeDuration={0}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: "transparent" },
  frame: { backgroundColor: "#ffffff", shadowOpacity: 0, shadowRadius: 0, elevation: 0, boxShadow: "none", overflow: "hidden", alignItems: "center", justifyContent: "center" },
  // Keep subject edges inside the frame even after the white margins are trimmed.
  picture: { width: "96%", height: "96%", backgroundColor: "#ffffff" },
});
