const fs = require("fs");
const path = require("path");
const { withAndroidManifest, withDangerousMod, AndroidConfig } = require("expo/config-plugins");

/**
 * Android release apps refuse plain http:// addresses. While EXPO_PUBLIC_BACKEND_URL is http:// this allows it
 * for that one server only; every other address still needs https. With an https:// address it does nothing.
 */
module.exports = function withHttpBackend(config) {
  const match = /^http:\/\/([A-Za-z0-9.-]+)/.exec(process.env.EXPO_PUBLIC_BACKEND_URL || "");
  if (!match) return config;
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">${match[1]}</domain>
  </domain-config>
</network-security-config>
`;
  config = withAndroidManifest(config, (c) => {
    AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults).$["android:networkSecurityConfig"] = "@xml/network_security_config";
    return c;
  });
  return withDangerousMod(config, [
    "android",
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "network_security_config.xml"), xml);
      return c;
    },
  ]);
};
