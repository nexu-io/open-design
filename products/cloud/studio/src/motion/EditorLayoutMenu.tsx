import { useCallback, useState } from "react";
import { useI18n } from "../i18n/I18n";
import { Button } from "open-design-ui/button";
import { Menu, MenuRadioGroup, MenuRadioItem } from "../components/ui";
import { useDockLayoutStore } from "../components/dock/dockLayoutStore";
import { motionLayoutPresets, type MotionLayoutPreset } from "./superAgentMotionBridge";
import { RiLayout2Line } from "open-design-ui/icons";

export function useEditorLayout() {
  const controller = useDockLayoutStore(state => state.controller);
  const [selectedPreset, setSelectedPreset] = useState<MotionLayoutPreset>("edit");
  const selectPreset = useCallback((preset: MotionLayoutPreset) => {
    if (!controller) return;
    setSelectedPreset(preset);
    if (preset === "fit") controller.fitTimeline?.();
    else controller.applyWorkspacePreset?.(preset);
  }, [controller]);
  return { disabled: !controller, selectedPreset, selectPreset };
}

export function EditorLayoutMenu() {
  const { t } = useI18n();
  const { disabled, selectedPreset, selectPreset } = useEditorLayout();

  return <Menu tooltip={t("Panels and layout")} modal={false} aria-label={t("Panels and layout")} align="end" className="motion-context-menu motion-editor-layout-menu"
    trigger={<Button variant="ghost" size="xs" aria-label={t("Panels and layout")} disabled={disabled} icon={<RiLayout2Line size={16} />} />}>
    <div className="motion-menu-label">{t("Layout presets")}</div>
    <MenuRadioGroup value={selectedPreset} onValueChange={value => selectPreset(value as MotionLayoutPreset)}>
      {motionLayoutPresets.map(([preset, label]) => (
        <MenuRadioItem key={preset} value={preset}>{t(label)}</MenuRadioItem>
      ))}
    </MenuRadioGroup>
  </Menu>;
}
