import { View } from "react-native";
import Text from "./AppText";
import Logo from "./Logo";
import { useSettings } from "../context/SettingsContext";
import { t } from "../modules/i18n";
import { colors } from "../theme";

/** The round app logo with the app name under it. `size` is the width of the logo. */
export default function BrandHeader({ size }: { size: number }) {
  const { settings } = useSettings();
  const disc = Math.round(size);
  const scale = disc / 926; // the green circle is 926 px wide in the 1024 px logo picture
  return (
    <View style={{ alignItems: "center", gap: disc * 0.05 }}>
      {/* only the round part of the logo picture, without its square corners */}
      <View style={{ width: disc, height: disc, borderRadius: disc / 2, overflow: "hidden" }}>
        <View style={{ position: "absolute", left: -48 * scale, top: -36 * scale }}>
          <Logo size={1024 * scale} />
        </View>
      </View>
      <Text style={{ color: colors.forest, fontWeight: "900", textAlign: "center", fontSize: disc * 0.27 }}>{t("appName", settings.language)}</Text>
    </View>
  );
}
