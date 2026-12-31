import { useDockHeaderSlot } from "./DockHeaderSlots";
import { PreviewZoomOverlay } from "../nle/PreviewZoomOverlay";
import { DEFAULT_PREVIEW_ZOOM } from "../nle/previewZoom";

export function PreviewWithZoomMenu() {
  const header = useDockHeaderSlot("preview");
  return <>
    <iframe title="Preview player" />
    <PreviewZoomOverlay
      controlsTarget={header}
      zoom={DEFAULT_PREVIEW_ZOOM}
      stageSize={{ width: 640, height: 360 }}
      onFit={() => {}}
      onZoomPercent={() => {}}
      navigatorRegionRef={() => {}}
    />
  </>;
}
