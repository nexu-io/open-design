import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { stageDramaProductPhoto } from '../apps/workflowAppsClient';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { inferUploadMimeType } from '../hooks/cloudDirectUpload';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { uploadLibraryAsset } from '../motion/assetClient';
import { AssetUploadError } from '../motion/assetUploadError';
import { openEntitlementModal } from '../motion/entitlementModalBus';
import { checkMissedLogout, getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import { AdsPhotoHandoff } from '../scenario/AdsPhotoHandoff';
import { handleAdsMonetizationError } from '../scenario/adsMonetization';
import { isKnownCloudGuest, useIsCloudAuthHydrating, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { safeSessionStorage } from '../utils/safeStorage';

const RESELECT_AFTER_LOGIN = 'om-ads-reselect-product-photo';

function rememberPhotoPicker() {
  try { safeSessionStorage()?.setItem(RESELECT_AFTER_LOGIN, String(Date.now() + 15 * 60_000)); }
  catch { /* Private browsing may disable storage. */ }
}

function cancelPhotoRecovery() {
  window.removeEventListener('pagehide', rememberPhotoPicker);
  try { safeSessionStorage()?.removeItem(RESELECT_AFTER_LOGIN); }
  catch { /* Continue with the in-memory selection. */ }
}

function signInForPhoto(onAuthSuccess: () => void) {
  openEntitlementModal({
    mode: 'guest', hookId: 'studio_generate', preferPopup: true,
    attribution: { studioId: 'ads', modality: 'image' },
    onAuthSuccess: () => {
      cancelPhotoRecovery();
      onAuthSuccess();
    },
    onAuthCancel: cancelPhotoRecovery,
    onBeforeAuthRedirect: () => {
      // Embedded auth saves drafts here too. Only a page exit discards the File.
      window.addEventListener('pagehide', rememberPhotoPicker, { once: true });
    },
  });
}

export function ProductPhotoButton({ active }: { active: boolean }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const openAds = useContext(AdsPhotoHandoff);
  const guest = useIsKnownCloudGuest();
  const hydrating = useIsCloudAuthHydrating();
  const [selection, setSelection] = useState<{ file: File; account: number } | null>(null);
  const { showToast, toasts, dismissToast } = useToast();
  const finish = useEffectEvent((assetId: string, versionId: string, name: string) => {
    if (active) openAds?.({ reference: { assetId, versionId }, name });
  });

  const fail = useEffectEvent((name: string, kind: 'auth' | 'network' | 'unknown' | 'failed') => {
    const message = kind === 'auth' ? t('Sign-in timed out.')
      : kind === 'network' ? t('Upload failed: network error')
      : kind === 'unknown' ? t('Check the asset library before uploading unconfirmed files again.')
      : t('Could not upload {name}', { name });
    showToast(message, 'error', 'feedback');
  });

  useEffect(() => {
    if (!active || !openAds || hydrating) return;
    // Full-page sign-in discards the File. Only store the intent, never the photo.
    const storage = safeSessionStorage();
    try {
      const until = Number(storage?.getItem(RESELECT_AFTER_LOGIN));
      if (!until) return;
      storage?.removeItem(RESELECT_AFTER_LOGIN);
      if (guest || until < Date.now()) return;
    } catch { return; }
    showToast(t('Select your product image again to continue.'), 'info', 'feedback', {
      key: RESELECT_AFTER_LOGIN, label: t('Upload product image'), onClick: () => input.current?.click(),
    });
  }, [active, openAds, hydrating, guest, showToast, t]);

  useEffect(() => {
    if (!selection) return;
    if (!active || selection.account !== getPrivateAccountLeaveEpoch()) {
      setSelection(null);
      return;
    }
    if (hydrating) {
      const timer = window.setTimeout(() => {
        setSelection(null);
        fail(selection.file.name, 'auth');
      }, 12_000);
      return () => window.clearTimeout(timer);
    }
    if (guest) {
      setSelection(null);
      // A cold tab can finish checking the session after the picker closes.
      queueMicrotask(() => signInForPhoto(() => setSelection(selection)));
      return;
    }
    const { file } = selection;
    const controller = new AbortController();
    const epoch = getPrivateStorageEpoch();
    const current = () => !controller.signal.aborted && isCurrentPrivateStorageEpoch(epoch);
    // A stalled request can outlive the browser's UI. Release the picker even
    // when a transport ignores abort, and ignore its eventual completion.
    let timer: number;
    const watch = (idleMs: number, confirming = false) => {
      if (!current()) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (current()) fail(file.name, confirming ? 'unknown' : 'network');
        controller.abort();
        setSelection(null);
      }, idleMs);
    };
    watch(15_000);
    // The same-origin staging endpoint only accepts JPEG, PNG and WebP up to 10 MiB.
    const canStage = file.size <= 10 * 1024 * 1024 &&
      ['image/jpeg', 'image/png', 'image/webp'].includes(inferUploadMimeType(file));
    void uploadLibraryAsset(file, {
      signal: controller.signal,
      directTimeoutMs: 20_000,
      onProgress: update => watch(30_000, update.phase === 'processing'),
      stageFallback: canStage ? (photo, mimeType, signal) => {
        watch(25_000);
        return stageDramaProductPhoto(photo, mimeType, signal);
      } : undefined,
    }).then(asset => {
      checkMissedLogout();
      if (current()) finish(asset.id, asset.currentVersionId, asset.name || file.name);
    }).catch(reason => {
      if (!current()) return;
      if (!handleAdsMonetizationError(reason, { modality: 'image' })) {
        fail(file.name, reason instanceof AssetUploadError && reason.outcome === 'unknown' ? 'unknown' : 'failed');
      }
    }).finally(() => {
      window.clearTimeout(timer);
      if (!controller.signal.aborted) setSelection(null);
    });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [selection, active, guest, hydrating]);

  if (!openAds) return null;
  return <>
    <input ref={input} type="file" accept="image/*" hidden disabled={!!selection} onChange={event => {
      const selected = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (!selected || selection) return;
      if (!selected.type.startsWith('image/')) {
        showToast(t('Please drop or paste an image file (JPG, PNG, WebP)'), 'error', 'feedback');
        return;
      }
      const recovery = toasts.find(toast => toast.action?.key === RESELECT_AFTER_LOGIN && !toast.leaving);
      if (recovery) dismissToast(recovery.id);
      const account = getPrivateAccountLeaveEpoch();
      const start = () => setSelection({ file: selected, account });
      // Start known guests' sign-in while the browser still has user activation.
      if (isKnownCloudGuest()) signInForPhoto(start);
      else start();
    }} />
    {active && <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />}
    <Button variant="plain" type="button" className="showcase-upload" disabled={!!selection} aria-busy={!!selection}
      onClick={() => input.current?.click()}>
      {selection ? t('Uploading…') : t('Upload product image')}
    </Button>
  </>;
}
