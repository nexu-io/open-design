/** A direct composer surface. This hint never grants access or selects a billing identity. */
export function mediaWorkbench(studio: unknown, modality: unknown): 'design' | 'cinema' | 'sound' | undefined {
  if (studio === 'design' && modality === 'image') return studio;
  if (studio === 'cinema' && modality === 'video') return studio;
  if (studio === 'sound' && modality === 'audio') return studio;
  return undefined;
}

export type MediaWorkbench = 'game' | NonNullable<ReturnType<typeof mediaWorkbench>>;

/** Server dispatch can explicitly exclude a request from both product rollouts. */
export type MediaWorkbenchRoute = MediaWorkbench | 'legacy';
