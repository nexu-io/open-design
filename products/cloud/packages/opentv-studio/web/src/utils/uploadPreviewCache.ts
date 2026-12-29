const previewUrls = new Map<string, string>();

export function setUploadPreviewUrl(nodeId: string, blobUrl: string): void {
  const prev = previewUrls.get(nodeId);
  if (prev && prev !== blobUrl) {
    try {
      URL.revokeObjectURL(prev);
    } catch {
      // Ignore revoke failures in non-browser or already-revoked environments
    }
  }
  previewUrls.set(nodeId, blobUrl);
}

export function getUploadPreviewUrl(nodeId: string): string | undefined {
  return previewUrls.get(nodeId);
}

export function clearUploadPreviewUrl(nodeId: string): void {
  const prev = previewUrls.get(nodeId);
  if (!prev) return;
  previewUrls.delete(nodeId);
  try {
    URL.revokeObjectURL(prev);
  } catch {
    // Ignore revoke failures
  }
}
