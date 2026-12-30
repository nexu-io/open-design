import { hasFreeWalletMediaAccess } from '../../../shared/gateway';
import { usesHostedStudioAccount } from '../utils/cloudFeatures';
import { activeSignupGrant, defaultSignupGrantImageModel, signupGrantImageModel, signupGrantSupportsImage } from '../../../shared/signup-grant';
import type { useAccountSummary } from './AccountSettings';
import type { AssetDraft } from './AssetComposer';
import type { StudioCreation } from './CreativeWorkspace';
import { creationModels } from './creationModels';
import { guestMediaCatalog, withGuestSignupGrantModels } from './guestMediaCatalog';
import { hasIncludedMediaAccess, isUnifiedCloudGateway } from './imageMenuModels';
import { useSignupGrantOffer } from './useSignupGrantOffer';

// Keep the scene guide, attachment limits and generation controls on the same model.
export function useCreationModels(
  catalog: Parameters<typeof creationModels>[0],
  draft: AssetDraft,
  studio: Pick<StudioCreation, 'destination' | 'homeMediaControls'> | undefined,
  account: ReturnType<typeof useAccountSummary>['account'],
  cloudWeb: boolean,
  hostedGuest: boolean,
) {
  const destination = studio?.destination;
  const modelId = destination?.model ?? draft.model;
  const grantScene = cloudWeb && destination?.scene.id === 'text-to-image' && destination.studio.id === 'design'
    && draft.modality === 'image' && !draft.target;
  const grant = grantScene && account?.state === 'signed-in' && !account.billingUnavailable ? account.signupGrantUsage : undefined;
  // Included media uses ordinary authorization even when an earlier signup grant is still active.
  const active = hasIncludedMediaAccess(catalog?.status.providers) ? undefined : activeSignupGrant(grant);
  // A text-only gift must not take over an ordinary edit or mark it as free.
  const activeGrant = active && draft.references.length
    ? { ...active, models: active.models.filter(rule => rule.imageToImage === true) }
    : active;
  const guestOffer = useSignupGrantOffer(Boolean(grantScene && hostedGuest));
  const guestGrantSignup = Boolean(defaultSignupGrantImageModel(guestOffer));
  // The status request already supplies the workspace plan. Supplement only the
  // picker, without another billing read or writes to the executable catalog.
  const provider = catalog?.status.providers[0];
  const previewCatalog = usesHostedStudioAccount(cloudWeb) && !hostedGuest
    && catalog?.mode === 'opendesign' && isUnifiedCloudGateway(catalog.status.providers)
    && provider?.mediaEntitlement === 'not-included' && !hasFreeWalletMediaAccess(provider)
    && (provider.plan === 'free' || provider.plan === 'go')
    && ((destination?.studio.id === 'design' && draft.modality === 'image')
      || (destination?.studio.id === 'cinema' && draft.modality === 'video'));
  let gateway = catalog;
  if (catalog && guestGrantSignup) {
    gateway = { ...catalog, models: withGuestSignupGrantModels(catalog.models, guestOffer) };
  } else if (catalog && (previewCatalog || activeGrant)) {
    const liveIds = new Set(catalog.models.map(model => model.id));
    const modality = previewCatalog ? draft.modality : 'image';
    const previews = guestMediaCatalog.models.filter(model => model.modality === modality && !liveIds.has(model.id));
    if (previews.length) gateway = { ...catalog, models: [...catalog.models, ...previews] };
  }
  // Project grant-only capabilities into the signed-in composer without
  // changing the shared catalog used for ordinary paid requests.
  if (gateway && activeGrant && gateway.models.some(model => model.supportsSignupGrantReference)) {
    gateway = { ...gateway, models: gateway.models.map(model => {
      if (!model.supportsSignupGrantReference || model.provider !== 'opendesign' || model.source !== 'live') return model;
      const rule = signupGrantImageModel(activeGrant, model.modelId);
      return rule && signupGrantSupportsImage(rule, 1)
        ? { ...model, supportsImageReference: true, maxInputImages: 1 }
        : model;
    }) };
  }
  const resolvedModels = creationModels(
    gateway, draft.modality, modelId, destination, draft.references.length, draft.preferredModel, activeGrant, guestOffer,
    Boolean(studio?.homeMediaControls),
  );
  return { gateway, resolvedModels, grant, activeGrant, guestOffer, guestGrantSignup, previewCatalog };
}
