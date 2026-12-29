# Historical maintainer media merge smoke sample

This generated 0.5-second, 64 × 64 video was a fixture for verifying the retired **Prepare and merge PR** workflow. It contains a synthetic test pattern and no third-party material. New contributions follow [automatic publication after merging](../repository-storage.md#automatic-publication-after-merging).

[Download the smoke sample](https://releases.open-design.ai/open-motion/media/sha256/eb700b816ed952525efe786e10b0a18f1349bfd7dddd60061d2e306110425466.webm).

The original rehearsal started with this sample in the contribution branch. Preparation uploaded and verified its exact bytes, replaced this link with the public URL, registered its original path and SHA-256 in `repository-media.json`, and removed the video from the PR's final Git tree. That workflow waited for CI and review before Squash merging the prepared head. This pre-merge cleanup procedure is no longer required: new large files enter main through LFS before automatic R2 publication and cleanup.

The registered sample can still be restored locally using the existing scoped media download command described in [repository storage](../repository-storage.md#read-and-package-transferred-media).
