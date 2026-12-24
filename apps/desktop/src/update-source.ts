import { updateFeedUrl, type UpdateSource } from "@open-design/desktop-adapters";

// Only reviewed builds may change the pin. No environment or renderer overrides.
export const source: UpdateSource = {
  url: updateFeedUrl,
  publicKeyPem: "",
};
