import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serialize } from 'node:v8';
import { NON_ENGLISH_LOCALES } from './src/i18n/manifest.ts';
import { buildLocaleDictionary } from './vite-i18n-plugin.ts';

/**
 * Serialize each merged non-English locale dictionary once per Vitest run using
 * V8's binary format so per-file test setup can hydrate only the locales a test
 * actually reads (~2ms/locale, 0ms for English-only files) instead of eagerly
 * deserializing all 10 languages before every test file.
 */
export default function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'openmotion-vitest-i18n-'));
  for (const locale of NON_ENGLISH_LOCALES) {
    writeFileSync(path.join(dir, `${locale}.v8`), serialize(buildLocaleDictionary(locale)));
  }
  process.env.OM_VITEST_I18N_DIR = dir;
  return () => {
    delete process.env.OM_VITEST_I18N_DIR;
    rmSync(dir, { recursive: true, force: true });
  };
}
