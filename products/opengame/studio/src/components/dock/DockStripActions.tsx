import { DockHeaderSlot } from "./DockHeaderSlots";
import { DockSideActions } from "./DockSideActions";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n } from "../../i18n/I18n";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type MouseEvent } from "react";
import type { IDockviewHeaderActionsProps } from "dockview-react";
import { Button } from "open-design-ui/button";
import { Menu, MenuCheckboxItem, MenuItem, MenuSeparator, Tooltip } from "../ui";
import { useDockLayoutStore } from "./dockLayoutStore";
import { PANEL_DEFINITIONS, isPanelId, panelsInZone } from "./panelRegistry";
import { clickMethod, trackStudioClick } from "../../motion/editorTracking";
import { RiCloseLine, RiFullscreenExitLine, RiFullscreenLine, RiMoreLine } from "open-design-ui/icons";

/** Preview controls stay mounted. Group actions follow the active group. */
export function DockStripActions({
  api,
  containerApi,
  panels,
  isGroupActive,
  group,
  activePanel,
}: IDockviewHeaderActionsProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const subscription = containerApi.onDidMaximizedGroupChange(onChange);
      return () => subscription.dispose();
    },
    [containerApi],
  );
  const maximized = useSyncExternalStore(subscribe, () => api.isMaximized());
  const openPanels = useDockLayoutStore((state) => state.openPanels);
  const togglePanel = useDockLayoutStore((state) => state.togglePanel);
  const resetLayout = useDockLayoutStore((state) => state.resetLayout);
  const previewGroup = panels.some((panel) => panel.id === "preview");
  const zoomTrigger = useRef<HTMLButtonElement>(null);
  const previewMotion = useRef<Animation | null>(null);
  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const stop = () => { previewMotion.current?.cancel(); previewMotion.current = null; };
    const onChange = () => { if (preference?.matches) stop(); };
    preference?.addEventListener("change", onChange);
    return () => { stop(); preference?.removeEventListener("change", onChange); };
  }, []);
  const togglePreview = useCallback((event: MouseEvent<HTMLElement>) => {
    const element = containerApi.getPanel("preview")?.view.content.element;
    const previous = previewMotion.current && element ? getComputedStyle(element) : null;
    const from = previous ? { opacity: previous.opacity, transform: previous.transform } : null;
    previewMotion.current?.cancel();
    previewMotion.current = null;
    const restoring = api.isMaximized();
    trackStudioClick("preview", restoring ? "restore_preview" : "expand_preview", undefined, clickMethod(event));
    if (restoring) api.exitMaximized();
    else api.maximize();
    if (event.detail === 0 || !element?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    // Animate the live content, not Dockview's measured overlay or a cloned player.
    const animation = element.animate([
      from ?? { opacity: 0.86, transform: restoring ? "scale(1.01)" : "scale(0.985)" },
      { opacity: 1, transform: "scale(1)" },
    ], { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    previewMotion.current = animation;
    animation.onfinish = () => { if (previewMotion.current === animation) previewMotion.current = null; };
  }, [api, containerApi]);
  const expansion = useMemo(() => ({
    maximized, triggerRef: zoomTrigger, toggle: togglePreview,
  }), [maximized, togglePreview]);
  useEffect(() => {
    if (!mvp || !previewGroup || !maximized) return;
    const restore = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.fullscreenElement) return;
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      previewMotion.current?.cancel();
      previewMotion.current = null;
      api.exitMaximized();
      zoomTrigger.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", restore, true);
    return () => window.removeEventListener("keydown", restore, true);
  }, [api, mvp, previewGroup, maximized]);
  if (mvp) return previewGroup ? (
    <div className="motion-preview-header-actions flex items-center h-full">
      <DockHeaderSlot id="preview" expansion={expansion} />
    </div>
  ) : <DockSideActions group={group} panels={panels} activePanel={activePanel} />;
  const first = panels.find((panel) => isPanelId(panel.id))?.id;
  const menuPanels = isPanelId(first) ? panelsInZone(PANEL_DEFINITIONS[first].zone) : [];
  const groupActions = isGroupActive ? (
    <div className="hf-dock-strip-actions">
      <Menu
        align="end"
        aria-label={t("Panel menu")}
        trigger={<Button variant="ghost" size="xs" className="size-ctl-sm" aria-label={t("Panel menu")} icon={<RiMoreLine size={16} />} />}
      >
        {menuPanels.map((id) => (
          <MenuCheckboxItem
            key={id}
            checked={openPanels.has(id)}
            onCheckedChange={() => togglePanel(id)}
          >
            {t(PANEL_DEFINITIONS[id].title)}
          </MenuCheckboxItem>
        ))}
        <MenuSeparator />
        <MenuItem onClick={resetLayout}>{t("Reset layout")}</MenuItem>
      </Menu>
      <Tooltip label={maximized ? t("Restore panel") : t("Maximize panel")}>
        <Button
          variant="ghost"
          size="xs" className="size-ctl-sm"
          aria-label={maximized ? t("Restore panel") : t("Maximize panel")}
          icon={maximized ? <RiFullscreenExitLine size={16} /> : <RiFullscreenLine size={16} />}
          onClick={() => (maximized ? api.exitMaximized() : api.maximize())}
        />
      </Tooltip>
      <Tooltip label={t("Close group")}>
        <Button
          variant="ghost"
          size="xs" className="size-ctl-sm"
          aria-label={t("Close group")}
          icon={<RiCloseLine size={16} />}
          onClick={() => api.close()}
        />
      </Tooltip>
    </div>
  ) : null;
  return (
    <>
      {previewGroup && <DockHeaderSlot id="preview" />}
      {groupActions}
    </>
  );
}
