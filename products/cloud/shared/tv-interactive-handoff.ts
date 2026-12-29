const PREFIX = 'tv:interactive_drama:v1 ';
type Selection = { aspectRatio?: '9:16' | '16:9'; aspectRatioSource?: 'default' | 'explicit' };

export function tvInteractiveHandoff(options: { aspectRatio?: string; aspectRatioSource?: Selection['aspectRatioSource'] } = {}): string {
  const { aspectRatio, aspectRatioSource } = options;
  return PREFIX + JSON.stringify({
    ...(aspectRatio === '9:16' || aspectRatio === '16:9' ? { aspectRatio } : {}),
    ...(aspectRatioSource === 'default' || aspectRatioSource === 'explicit' ? { aspectRatioSource } : {}),
  });
}

export function parseTvInteractiveSelection(value?: string): Selection | undefined {
  if (typeof value !== 'string' || value.length > 256 || !value.startsWith(PREFIX)) return;
  try {
    const data = JSON.parse(value.slice(PREFIX.length));
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).some(key => key !== 'aspectRatio' && key !== 'aspectRatioSource')) return;
    const { aspectRatio, aspectRatioSource } = data;
    if (aspectRatio !== undefined && aspectRatio !== '9:16' && aspectRatio !== '16:9') return;
    if (aspectRatioSource !== undefined && aspectRatioSource !== 'explicit' && aspectRatioSource !== 'default') return;
    return data;
  } catch {
    return;
  }
}
