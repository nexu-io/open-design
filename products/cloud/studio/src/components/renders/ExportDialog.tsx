import { Popover } from "@base-ui/react/popover";
import { Suspense, useEffect, type RefObject } from "react";
import { RenderQueuePanel } from "../studioPanelImports";
import { preloadableComponent } from "../../utils/preloadableComponent";
import { warmModule } from "../../utils/chunkLoadRecovery";
import { useI18n } from "../../i18n/I18n";
import { Button } from "open-design-ui/button";
import { Tabs, TabsList, Tab, TabPanel } from "../ui/Tabs";
import { trackV2ElementClicked, trackV2ElementViewed } from "../../motion/trackingV2";
import { sanitizeSnakeEnum } from "../../../../tracking/v2/contract";
import { RiCloseLine, RiClosedCaptioningLine, RiDownload2Line, RiGlobalLine } from "open-design-ui/icons";

const { Component: CaptionExportPanel, load: loadCaptionExport } = preloadableComponent(
  () => import("./CaptionExportPanel").then(m => ({ default: m.CaptionExportPanel })),
);
const { Component: PlatformExportPanel, load: loadPlatformExport } = preloadableComponent(
  () => import("./PlatformExportPanel").then(m => ({ default: m.PlatformExportPanel })),
);

/** Export settings and history share the native queue; closing does not cancel jobs. */
export function ExportDialog({ open, onOpenChange, triggerRef }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useI18n();
  useEffect(() => {
    if (!open) return;
    trackV2ElementViewed(
      { page: 'studio', area: 'modal', element: 'export' },
      { viewKey: 'export_dialog', studio: 'motion' },
    );
  }, [open]);
  return <Popover.Root modal open={open} onOpenChange={onOpenChange}>
    <Popover.Portal>
      <Popover.Backdrop className="fixed inset-0 z-140" />
      <Popover.Positioner anchor={triggerRef} side="bottom" align="end" sideOffset={8} collisionPadding={12}
        collisionAvoidance={{ side: "none", align: "shift" }} positionMethod="fixed" className="z-150">
      <Popover.Popup data-testid="export-dialog" finalFocus={triggerRef} aria-describedby={undefined}
        className="hf-floating-motion flex max-h-[var(--available-height)] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-border bg-surface text-text-1 shadow-menu outline-none h-[640px]">
        <div className="flex shrink-0 items-center justify-between px-3 py-2">
          <Popover.Title className="text-step-14 font-semibold">{t("Export")}</Popover.Title>
          <Popover.Close render={<Button variant="ghost" size="xs" aria-label={t("Close")} icon={<RiCloseLine size={16} />} />} />
        </div>
        <Tabs defaultValue="file" onValueChange={value => {
          trackV2ElementClicked({
            page: 'studio',
            area: 'modal',
            element: 'nav_item',
            option_value: sanitizeSnakeEnum(String(value)) ?? 'file',
          }, { studio: 'motion' });
        }} className="flex min-h-0 flex-1 flex-col overflow-hidden" onKeyDown={event => event.stopPropagation()}>
          <TabsList aria-label={t("Export method")} className="mx-3 mb-3 flex shrink-0">
            <Tab value="file" className="flex-1 gap-1.5"><RiDownload2Line size={14} />{t("Video")}</Tab>
            <Tab value="captions" onPointerEnter={() => void warmModule(loadCaptionExport)} onFocus={() => void warmModule(loadCaptionExport)} className="flex-1 gap-1.5"><RiClosedCaptioningLine size={14} />{t("Captions")}</Tab>
            <Tab value="platform" onPointerEnter={() => void warmModule(loadPlatformExport)} onFocus={() => void warmModule(loadPlatformExport)} className="flex-1 gap-1.5"><RiGlobalLine size={14} />{t("Platform export")}</Tab>
          </TabsList>
          <Suspense fallback={<span role="status">{t("Loading…")}</span>}>
            <TabPanel value="file" className="min-h-0 overflow-y-auto"><RenderQueuePanel onClose={() => onOpenChange(false)} /></TabPanel>
            <TabPanel value="captions" className="flex min-h-0 flex-1 flex-col overflow-hidden"><CaptionExportPanel onClose={() => onOpenChange(false)} /></TabPanel>
            <TabPanel value="platform" className="flex min-h-0 flex-1 flex-col overflow-hidden"><PlatformExportPanel onClose={() => onOpenChange(false)} /></TabPanel>
          </Suspense>
        </Tabs>
      </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
