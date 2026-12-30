import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { StudioToastViewport } from '../components/StudioToastViewport';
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

  const fail = useEffectEvent((name: string, reason: unknown) => {
    const message = reason instanceof AssetUploadError && reason.outcome === 'unknown'
      ? t('Check the asset library before uploading unconfirmed files again.')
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
    if (hydrating) return;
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
    void uploadLibraryAsset(file, { signal: controller.signal }).then(asset => {
      checkMissedLogout();
      if (current()) finish(asset.id, asset.currentVersionId, asset.name || file.name);
    }).catch(reason => {
      if (!current()) return;
      if (!handleAdsMonetizationError(reason, { modality: 'image' })) {
        fail(file.name, reason);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSelection(null);
    });
    return () => controller.abort();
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
