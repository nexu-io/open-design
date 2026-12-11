import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { atomicJson, readJson, type Paths } from "./fixture.js";

const locales = ["en", "zh-CN", "ja", "ko", "de", "fr", "ru", "es", "pt-BR", "it", "tr"] as const;
const themes = ["light", "dark", "system"] as const;
export type LocalPreferences = { locale?: typeof locales[number]; theme?: typeof themes[number] };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// This is a *synthetic projection* of the historical localStorage values,
// never a raw profile, SQLite/LevelDB read, general file export or credential
// transfer. Only two validated values leave this local fixture source.
export function projectLocalPreferences(value: unknown): LocalPreferences {
  if (!record(value)) throw new Error("Malformed local preference fixture");
  const result: LocalPreferences = {};
  const rawLocale = value["open-design:locale"];
  const source = value["open-design:locale-source"];
  const locale = rawLocale === "es-ES" ? "es" : rawLocale;
  // Untagged values are authoritative only in the pre-source-marker
  // historical fixtures. The adapter explicitly records that old schema;
  // newer untagged/auto-detected caches must not pin a new language.
  if ((source === "manual" || (source === undefined && value.legacyStoredLocale === true)) &&
      typeof locale === "string" && locales.includes(locale as typeof locales[number])) {
    result.locale = locale as typeof locales[number];
  }
  const rawConfig = value["open-design:config"];
  if (typeof rawConfig === "string") {
    let config: unknown;
    try { config = JSON.parse(rawConfig); } catch { return result; }
    if (record(config) && typeof config.theme === "string" && themes.includes(config.theme as typeof themes[number])) {
      result.theme = config.theme as typeof themes[number];
    }
  }
  return result;
}

export function snapshotLocalPreferences(paths: Paths): LocalPreferences {
  let preferences: LocalPreferences = {};
  if (existsSync(paths.preferenceSource)) {
    const stat = lstatSync(paths.preferenceSource);
    if (!stat.isFile() || realpathSync(paths.preferenceSource) !== paths.preferenceSource ||
        stat.uid !== process.getuid?.() || stat.size > 64 * 1024) throw new Error("Unsafe local preference fixture");
    let source: unknown;
    try { source = JSON.parse(readFileSync(paths.preferenceSource, "utf8")); }
    catch { throw new Error("Malformed local preference fixture"); }
    preferences = projectLocalPreferences(source);
  }
  atomicJson(paths.localPreferences, preferences);
  return preferences;
}

// Strict validation of the *separate local* handoff and receipt: no extra
// fields (particularly no old account, telemetry, config, file or project data).
export function validLocalPreferences(value: unknown): value is LocalPreferences {
  return record(value) && Object.keys(value).every(key => key === "locale" || key === "theme") &&
    (!Object.hasOwn(value, "locale") || locales.includes(value.locale as typeof locales[number])) &&
    (!Object.hasOwn(value, "theme") || themes.includes(value.theme as typeof themes[number]));
}

export function verifyLocalPreferencesReceipt(paths: Paths, jobId: string, expected: LocalPreferences): void {
  const receipt = paths.localPreferencesReceipt;
  const stat = lstatSync(receipt);
  if (!stat.isFile() || realpathSync(receipt) !== receipt || stat.uid !== process.getuid?.() || stat.size > 4096) throw new Error("Unsafe local preference receipt");
  let value: unknown;
  try { value = readJson<unknown>(receipt); }
  catch { throw new Error("Malformed local preference receipt"); }
  if (!record(value) || Object.keys(value).sort().join(",") !== "jobId,preferences,state" ||
      value.jobId !== jobId || value.state !== "applied" || !validLocalPreferences(value.preferences) ||
      value.preferences.locale !== expected.locale || value.preferences.theme !== expected.theme) {
    throw new Error("Local preference application receipt mismatch");
  }
}
