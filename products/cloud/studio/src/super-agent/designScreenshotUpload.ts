import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

// A local preview can fly into the composer before its chat upload completes.
// Keep upload state off the attachment so it cannot leak into a draft or turn.
const uploads = new WeakMap<SuperAgentResourceAttachment, Promise<SuperAgentResourceAttachment>>();

export function trackDesignScreenshotUpload(
  item: SuperAgentResourceAttachment,
  upload: Promise<{ screenshotUrl: string; screenshotPath: string } | null>,
) {
  uploads.set(item, upload.then(result => {
    if (!result?.screenshotUrl || !item.annotation) return item;
    return {
      ...item,
      previewUrl: result.screenshotUrl,
      annotation: { ...item.annotation, screenshotUrl: result.screenshotUrl, screenshotPath: result.screenshotPath },
    };
  }, () => item));
}

export function pendingDesignScreenshots(items: SuperAgentResourceAttachment[]) {
  if (!items.some(item => uploads.has(item))) return undefined;
  return Promise.all(items.map(item => uploads.get(item) ?? item));
}
