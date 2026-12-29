import { sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import { trackV2ElementClicked } from '../motion/trackingV2';
import type { ResolvedV2RouteContext } from '../router/V2RouteContext';

export type DesignModuleSelectArea = 'design_studio' | 'composer';

/**
 * Emits canonical OpenDesign 2.0 `element_clicked` for Design Studio module,
 * format, and image-scene selectors with distinct `area`/`element` dimensions.
 */
function emitDesignSelectorClick(
  routeCtx: ResolvedV2RouteContext,
  area: DesignModuleSelectArea,
  element: 'design_module_select' | 'design_format_select' | 'image_scene_select',
  rawValue: string,
  position?: number,
): void {
  if (routeCtx.suppressed) return;
  trackV2ElementClicked(
    {
      page: routeCtx.page,
      area,
      element,
      option_value: sanitizeSnakeEnum(rawValue) ?? 'other',
      ...(typeof position === 'number' && Number.isInteger(position) && position >= 1 ? { position } : {}),
    },
    { studio: routeCtx.studio, workType: routeCtx.workType },
  );
}

export function trackDesignModuleSelect(
  routeCtx: ResolvedV2RouteContext,
  moduleId: string,
  options: { area: DesignModuleSelectArea; position?: number },
): void {
  emitDesignSelectorClick(routeCtx, options.area, 'design_module_select', moduleId, options.position);
}

export function trackDesignFormatSelect(routeCtx: ResolvedV2RouteContext, formatId: string): void {
  emitDesignSelectorClick(routeCtx, 'composer', 'design_format_select', formatId);
}

export function trackImageSceneSelect(routeCtx: ResolvedV2RouteContext, sceneId: string): void {
  emitDesignSelectorClick(routeCtx, 'composer', 'image_scene_select', sceneId);
}
