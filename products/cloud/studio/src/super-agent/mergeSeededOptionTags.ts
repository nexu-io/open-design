import type { SuperAgentContextTag } from '../../../shared/super-agent';

export function mergeSeededOptionTags(
  saved: SuperAgentContextTag[] | undefined,
  current: SuperAgentContextTag[],
  edited: ReadonlySet<string>,
  editingQueue: boolean,
): SuperAgentContextTag[] | undefined {
  if (!saved?.length) return current.length ? current : undefined;
  if (!edited.size && (editingQueue || !current.length)) return saved;
  // A module/engine change can hide fields from the original turn. Its still-visible choices survive.
  const keyOf = (tag: SuperAgentContextTag) => tag.optionKey ?? (tag.kind === 'mode' ? 'mode' : undefined);
  const groupChanged = ['mode', 'designFormat', 'designScenario', 'motionEngine', 'mediaSubMode', 'audioType', 'imageModelId', 'videoModelId', 'audioModelId']
    .some(key => edited.has(key));
  const visible = new Set(current.map(keyOf));
  const retained = saved.filter(tag => {
    if (tag.kind === 'skill') return true;
    const key = keyOf(tag);
    if (key && edited.has(key)) return false;
    return !groupChanged || (tag.kind !== 'mode' && visible.has(key));
  });
  const additions = current.filter(tag => {
    const key = keyOf(tag);
    if (editingQueue && !groupChanged && !(key && edited.has(key))) return false;
    return !retained.some(savedTag => key && keyOf(savedTag) ? keyOf(savedTag) === key : savedTag.kind === tag.kind && savedTag.label === tag.label);
  });
  return [...retained, ...additions];
}
