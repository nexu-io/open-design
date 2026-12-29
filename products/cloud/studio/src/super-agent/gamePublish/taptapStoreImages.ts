import type { SuperAgentArtifact, SuperAgentMessage } from '../../../../shared/super-agent';

const storeImageSlots = ['screenshot-1', 'screenshot-2', 'screenshot-3', 'promo-1920x1080'];

export function taptapStoreImages(
  workItems: readonly SuperAgentMessage[],
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact[] | undefined {
  const images = new Map(artifacts.filter(a => a.kind === 'asset-image').map(a => [a.id, a]));
  const bundles = new Map<string, Map<string, SuperAgentArtifact>>();
  for (const { toolEvent } of workItems) {
    if (!toolEvent?.artifactId || toolEvent.status !== 'completed' || !toolEvent.inputPreview) continue;
    const image = images.get(toolEvent.artifactId);
    if (!image) continue;
    // The saved import input also identifies store images in conversations created before this convention.
    let input: { action?: unknown; sourcePath?: unknown } | null;
    try { input = JSON.parse(toolEvent.inputPreview); } catch { continue; }
    if (input?.action !== 'import' || typeof input.sourcePath !== 'string') continue;
    const sourcePath = input.sourcePath.replaceAll('\\', '/');
    const separator = sourcePath.lastIndexOf('/');
    const directory = sourcePath.slice(0, separator);
    if (!/(?:^|\/)taptap-[^/]+(?:\/|$)/.test(directory)) continue;
    const filename = sourcePath.slice(separator + 1);
    const slot = /^(screenshot-[1-3])\.(?:png|jpe?g)$/i.exec(filename)?.[1].toLowerCase()
      ?? (filename === 'promo-1920x1080.jpg' ? 'promo-1920x1080' : undefined);
    if (!slot) continue;
    const bundle = bundles.get(directory) ?? new Map<string, SuperAgentArtifact>();
    bundle.set(slot, image);
    bundles.delete(directory);
    bundles.set(directory, bundle);
  }
  let partial: SuperAgentArtifact[] | undefined;
  for (const [directory, bundle] of [...bundles].reverse()) {
    const ordered = new Map<string, SuperAgentArtifact>();
    for (const slot of storeImageSlots) {
      const image = bundle.get(slot);
      if (image) ordered.set(image.id, image);
    }
    if (ordered.size === storeImageSlots.length) return [...ordered.values()];
    if (!partial && /(?:^|\/)taptap-store-images$/.test(directory)) partial = [...ordered.values()];
  }
  return partial;
}
