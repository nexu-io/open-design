import { readFileSync, statSync } from 'node:fs';
import { telemetryConsent } from '../../../packages/opentv-shared/telemetry-consent.ts';

// Multiple writes can share an mtime. Also detect replacements and in-place edits.
export function preferenceVersion(file: string): string {
  try {
    const st = statSync(file, { bigint: true });
    return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw error;
  }
}

interface TelemetryPreferenceSnapshot {
  readonly version: string | null;
  readonly revocation?: number;
  readonly telemetryEnabled: boolean;
  readonly diagnosticsEnabled: boolean;
}

export function readTelemetryPreferenceFileSync(configFilePath: string): TelemetryPreferenceSnapshot {
  try {
    const version = preferenceVersion(configFilePath);
    if (version === 'missing') return { version, ...telemetryConsent(undefined) };
    const parsed = JSON.parse(readFileSync(configFilePath, 'utf8'));
    const unreadable = !parsed || typeof parsed !== 'object' || Array.isArray(parsed);
    const revocation = !unreadable && Number.isSafeInteger(parsed.telemetryRevocation)
      ? parsed.telemetryRevocation : undefined;
    return { version, revocation, ...telemetryConsent(parsed?.settings, unreadable) };
  } catch {
    return { version: null, ...telemetryConsent(undefined, true) };
  }
}
