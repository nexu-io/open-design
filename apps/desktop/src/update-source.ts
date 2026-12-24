import { updateFeedUrl, type UpdateSource } from "@open-design/desktop-adapters";

// Only reviewed builds may change the pin. No environment or renderer overrides.
export const source: UpdateSource = {
  url: updateFeedUrl,
  publicKeyPem: `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABsyy2ZxeBM/Vqg4ijppNGA/V+2uj6qK5UV8kdgFjeN4=
-----END PUBLIC KEY-----
`,
};
