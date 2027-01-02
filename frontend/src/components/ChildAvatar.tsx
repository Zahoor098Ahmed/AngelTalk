import { View } from "react-native";
import Text from "./AppText";
import type { ChildProfile } from "../types";
import { colors } from "../theme";

const TONES = [
  { bg: colors.green, fg: colors.forest },
  { bg: colors.blue, fg: "#3d6a88" },
  { bg: colors.yellow, fg: "#8a6512" },
  { bg: colors.purple, fg: "#6a4fa3" },
  { bg: colors.pink, fg: "#a04848" },
  { bg: colors.orange, fg: "#8f5a1c" },
];

/** Round badge with the first letter of the child's name (never a photo). `index` picks the colour. */
export default function ChildAvatar({ child, index, size }: { child: ChildProfile; index: number; size: number }) {
  const tone = TONES[Math.max(0, index) % TONES.length];
  const shape = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={[shape, { backgroundColor: tone.bg, alignItems: "center", justifyContent: "center" }]}>
      <Text style={{ color: tone.fg, fontSize: size * 0.42, fontWeight: "800" }}>{(Array.from(child.name.trim())[0] ?? "?").toUpperCase()}</Text>
    </View>
  );
}
