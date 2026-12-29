export interface TelemetryPreferences {
  telemetryEnabled?: boolean;
  diagnosticsEnabled?: boolean;
}

// Older clients saved one preference for both channels. Missing fields
// inherit that choice, while malformed data must never grant consent.
export function telemetryConsent(settings: unknown, unreadable = false) {
  if (unreadable || (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings)))) {
    return { telemetryEnabled: false, diagnosticsEnabled: false };
  }
  const prefs = settings as TelemetryPreferences | undefined;
  if ([prefs?.telemetryEnabled, prefs?.diagnosticsEnabled].some(value => value !== undefined && typeof value !== 'boolean')) {
    return { telemetryEnabled: false, diagnosticsEnabled: false };
  }
  const telemetryEnabled = prefs?.telemetryEnabled ?? true;
  return {
    telemetryEnabled,
    diagnosticsEnabled: prefs?.diagnosticsEnabled ?? telemetryEnabled,
  };
}
