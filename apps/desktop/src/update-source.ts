import { compareBetaVersions } from "@open-design/desktop-core";
import { isUpdateVersion, updateRoot, type ClientSource, updateFeedUrl, type UpdateSource } from "@open-design/desktop-adapters";

// Only reviewed builds may change the pin. No environment or renderer overrides.
export const source: UpdateSource = {
  url: updateFeedUrl,
  publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABsyy2ZxeBM/Vqg4ijppNGA/V+2uj6qK5UV8kdgFjeN4=
-----END PUBLIC KEY-----
`,
};

// The reviewed package version is fixed at build time. Keep both reserved
// signing rehearsals isolated, including the second Mac build.
export function packagedSource(version: string): UpdateSource | ClientSource {
  if (!isUpdateVersion(version) || compareBetaVersions(version, "1.0.0-beta.5") < 0) return source;
  const channel = version === "1.0.0-beta.999" || version === "1.0.0-beta.1000" ? "test" : "beta";
  return { channel, url: updateRoot(channel), publicKeyPem: source.publicKeyPem };
}
