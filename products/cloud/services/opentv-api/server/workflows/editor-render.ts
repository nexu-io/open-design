import type { AspectRatio, CanvasNodeData } from '../../../../packages/opentv-shared/types.ts';

export function editorDimensions(
  aspectRatio: AspectRatio,
  resolution: string,
): { width: number; height: number } {
  const is1080 = resolution === '1080p' || resolution === '2k' || resolution === '4k';
  switch (aspectRatio) {
    case '16:9':
      return is1080 ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
    case '1:1':
      return is1080 ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
    case '4:3':
      return is1080 ? { width: 1440, height: 1080 } : { width: 960, height: 720 };
    case '3:4':
      return is1080 ? { width: 1080, height: 1440 } : { width: 720, height: 960 };
    case '9:16':
    case 'auto':
    default:
      return is1080 ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
  }
}

/** A node run and a card re-stitch render the same canvas settings. */
export function editorRenderSettings(data: CanvasNodeData, projectAspect: AspectRatio) {
  const aspectRatio = data.aspectRatio ?? projectAspect;
  const dims = editorDimensions(aspectRatio, data.resolution ?? '1080p');
  return {
    aspectRatio,
    width: data.width ?? dims.width,
    height: data.height ?? dims.height,
    fps: data.fps ?? 24,
  };
}
