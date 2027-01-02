import { uploadLibraryAsset } from '../motion/assetClient';
import { captureChatSubmission } from '../motion/chatOwner';
import { captureGenerationScope } from '../motion/generationOwner';
import { getPrivateStorageEpoch, isVerifyingPrivateOwner, waitForPrivateOwnerVerification } from '../motion/swrCache';

// Keep the whole selection with the owner who picked the files, including through image preparation.
export function captureScenarioUpload() {
  const submission = captureChatSubmission();
  const scope = captureGenerationScope(submission);
  const epoch = getPrivateStorageEpoch();
  return {
    isCurrent: scope.isCurrent,
    async upload(file: File, modality?: 'video') {
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(epoch);
      if (!scope.isCurrent()) return;
      const result = await uploadLibraryAsset(file, { submission, modality }).then(
        asset => ({ asset }),
        error => ({ error }),
      );
      // Even a failure can show a private filename.
      if (isVerifyingPrivateOwner()) await waitForPrivateOwnerVerification(epoch);
      if (!scope.isCurrent()) return;
      if ('error' in result) throw result.error;
      return result.asset;
    },
  };
}
