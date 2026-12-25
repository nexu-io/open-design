import { updateRoot, type ClientSource, updateFeedUrl, type UpdateSource } from "@open-design/desktop-adapters";

// Only reviewed builds may change the pin. No environment or renderer overrides.
export const source: UpdateSource = {
  url: updateFeedUrl,
  publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABsyy2ZxeBM/Vqg4ijppNGA/V+2uj6qK5UV8kdgFjeN4=
-----END PUBLIC KEY-----
`,
};

// The reviewed package version is fixed at build time. The reserved local
// rehearsal build cannot discover production releases or fall back to GitHub.
export function packagedSource(version: string): UpdateSource | ClientSource {
  if (version === "1.0.0-beta.1" || version === "1.0.0-beta.2") return source;
  const channel = version.endsWith("-beta.999") ? "test" : "beta";
  return { channel, url: updateRoot(channel), publicKeyPem: source.publicKeyPem };
}
