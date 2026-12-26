import type { UploadTarget } from "./upload.js";

// No runtime override. Enabling an external receiver needs a separate review.
export const supportTarget: (UploadTarget & { includeSentry: boolean }) | undefined = undefined;
