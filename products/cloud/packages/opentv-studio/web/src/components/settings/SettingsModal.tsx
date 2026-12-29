import { useEffect } from 'react';
import { normalizeSettingsSection, useAppStore } from '../../store/useAppStore';

/**
 * Compatibility redirect wrapper for legacy callers that open `modal: { kind: 'settings' }`.
 * Immediately transitions to the full-page `/settings/:section` route so Settings never
 * renders as a half-screen split below the active workspace outlet.
 */
export function SettingsModal({ initialSection }: { initialSection?: string }) {
  const closeModal = useAppStore((s) => s.closeModal);
  const openSettings = useAppStore((s) => s.openSettings);

  useEffect(() => {
    const targetSection = normalizeSettingsSection(initialSection ?? 'account');
    closeModal();
    openSettings(targetSection);
  }, [initialSection, closeModal, openSettings]);

  return null;
}
