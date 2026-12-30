import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { uploadLibraryAsset } from '../motion/assetClient';
import { openEntitlementModal } from '../motion/entitlementModalBus';
import { checkMissedLogout, getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from '../motion/swrCache';
import { AdsPhotoHandoff } from '../scenario/AdsPhotoHandoff';
import { handleAdsMonetizationError } from '../scenario/adsMonetization';
import { isKnownCloudGuest, useIsCloudAuthHydrating, useIsKnownCloudGuest } from '../utils/cloudRuntime';

export function ProductPhotoButton({ active }: { active: boolean }) {
  const { t, locale } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const openAds = useContext(AdsPhotoHandoff);
  const guest = useIsKnownCloudGuest();
  const hydrating = useIsCloudAuthHydrating();
  const [selection, setSelection] = useState<{ file: File; account: number } | null>(null);
  const [error, setError] = useState('');
  const finish = useEffectEvent((assetId: string, versionId: string, name: string) => {
    if (active) openAds?.({ reference: { assetId, versionId }, name });
  });

  const fail = useEffectEvent((name: string) => setError(t('Could not upload {name}', { name })));

  useEffect(() => {
    if (!selection) return;
    if (!active || selection.account !== getPrivateAccountLeaveEpoch()) {
      setSelection(null);
      return;
    }
    if (hydrating || guest) return;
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
        fail(file.name);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSelection(null);
    });
    return () => controller.abort();
  }, [selection, active, guest, hydrating]);

  if (!openAds) return null;
  return <>
    <input ref={input} type="file" accept="image/*" hidden onChange={event => {
      const selected = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (!selected) return;
      if (!selected.type.startsWith('image/')) {
        setError(t('Please drop or paste an image file (JPG, PNG, WebP)'));
        return;
      }
      setError('');
      const account = getPrivateAccountLeaveEpoch();
      const start = () => setSelection({ file: selected, account });
      if (isKnownCloudGuest()) {
        openEntitlementModal({
          mode: 'guest', hookId: 'studio_generate', preferPopup: true,
          attribution: { studioId: 'ads', modality: 'image' },
          onAuthSuccess: start,
        });
      } else {
        start();
      }
    }} />
    {error && <small role="alert">{error}</small>}
    <Button variant="plain" type="button" className="showcase-upload" disabled={!!selection} aria-busy={!!selection}
      onClick={() => input.current?.click()}>
      {selection ? t('Uploading…') : locale.startsWith('zh') ? '上传商品图' : t('Upload product image')}
    </Button>
  </>;
}
