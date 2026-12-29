import { ensureMessageIndex } from './i18n/messageIndex';
import { readFileSync } from "node:fs";
import path from "node:path";
import { deserialize } from "node:v8";
import {
  preloadAllLocales,
  registerTestLocaleSnapshotLoader,
  type Message,
  type NonEnglishLocale,
} from "./i18n/messages";

if (typeof globalThis.CSS === "undefined") {
  (globalThis as Record<string, unknown>).CSS = {};
}
if (typeof CSS.escape !== "function") {
  CSS.escape = (value: string) => value.replace(/([^\w-])/g, "\\$1");
}

// happy-dom does not implement `window.confirm`. Vitest 3 let `vi.spyOn` invent
// a missing property; Vitest 4 refuses with "can only spy on a function", so the
// environment has to supply a real one for the guard tests to replace. Declining
// is the safe default: no test calls it without stubbing a return value first.
if (typeof globalThis.confirm !== "function") {
  (globalThis as Record<string, unknown>).confirm = () => false;
}

// Component tests mount without the browser entry point.
await ensureMessageIndex("en");

// Register a lazy per-locale V8 snapshot loader created once in
// `vitest-i18n-global-setup.ts`, so English-only test files do 0 deserialization
// work and non-English tests hydrate only the locale(s) they actually access.
const preloadedDir = process.env.OM_VITEST_I18N_DIR;
if (preloadedDir) {
  registerTestLocaleSnapshotLoader((locale: NonEnglishLocale) =>
    deserialize(readFileSync(path.join(preloadedDir, `${locale}.v8`))) as Record<string, Message>,
  );
} else {
  await preloadAllLocales();
}
