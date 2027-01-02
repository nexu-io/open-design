import { uploadLibraryAsset } from '../motion/assetClient';
import { captureChatSubmission } from '../motion/chatOwner';
import { captureGenerationScope } from '../motion/generationOwner';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { getPrivateStorageEpoch, isVerifyingPrivateOwner, waitForPrivateOwnerVerification } from '../motion/swrCache';

// Keep the whole selection with the owner who picked the files, including through image preparation.
export function captureScenarioUpload(current: () => boolean, signal?: AbortSignal) {
  const submission = captureChatSubmission();
  // A cold owner's first confirmation may resume a batch. A guest sign-in must not.
  const scope = captureGenerationScope(isKnownCloudGuest() ? undefined : submission);
  const epoch = getPrivateStorageEpoch();
  const isCurrent = () => !signal?.aborted && current() && scope.isCurrent();
  return {
    isCurrent,
    async upload(file: File, modality?: 'video') {
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(epoch, signal);
      if (!isCurrent()) return;
      const result = await uploadLibraryAsset(file, { submission, modality, signal }).then(
        asset => ({ asset }),
        error => ({ error }),
      );
      // Even a failure can show a private filename.
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(epoch, signal);
      if (!isCurrent()) return;
      if ('error' in result) {
        if (result.error instanceof DOMException && result.error.name === 'AbortError') return;
        throw result.error;
      }
      return result.asset;
    },
  };
}
