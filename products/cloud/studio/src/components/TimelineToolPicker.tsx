import { Button } from "open-design-ui/button";
import { trackStudioClick } from "../motion/editorTracking";
import { useI18n } from "../i18n/I18n";
import { useMvpEditor } from "../motion/StudioHost";
import { useEffect, type ReactNode } from "react";
import { usePlayerStore } from "../player";
import { Scissors } from "../icons/SystemIcons";
import { Menu, MenuItem, Tooltip } from "./ui";
import { cn } from "./ui/cn";
import { flatActive, flatIdle } from "./timelineToolbarStyles";
import { keyHint, useStudioKeys } from "../player/components/studioShortcuts";
import { RiArrowDownSLine, RiCursorLine, RiSkipLeftLine, RiSkipRightLine } from "open-design-ui/icons";

function SelectIcon() {
  return (
    <RiCursorLine size={16} />
  );
}

interface ToolRow {
  label: string;
  shortcut: string;
  icon: ReactNode;
  active: boolean;
  run: () => void;
}

/** The MVP exposes selection only; the full editor retains its pointer-mode menu. */
export function TimelineToolPicker({ showSelectAroundPlayhead = true, splitShortcut }: { showSelectAroundPlayhead?: boolean; splitShortcut?: string }) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const activeTool = usePlayerStore((s) => s.activeTool);
  const keys = useStudioKeys();
  const store = () => usePlayerStore.getState();
  useEffect(() => {
    if (mvp) usePlayerStore.getState().setActiveTool("select");
  }, [mvp]);
  const rows: ToolRow[] = [
    {
      label: "Select",
      shortcut: keyHint("selectTool", keys),
      icon: <SelectIcon />,
      active: activeTool === "select",
      run: () => {
        if (store().activeTool !== "select") trackStudioClick("timeline", "tool_select");
        store().setActiveTool("select");
      },
    },
    {
      label: "Blade tool",
      shortcut: keyHint("razorTool", keys),
      icon: <Scissors size={16} />,
      active: activeTool === "razor",
      run: () => {
        if (store().activeTool !== "razor") trackStudioClick("timeline", "tool_split");
        store().setActiveTool("razor");
      },
    },
  ];
  if (mvp) {
    return <Tooltip label={`${t("Select")} (${keyHint("selectTool", keys)})`}>
      <Button variant="plain" type="button" aria-label={t("Select")} aria-pressed={true} className={flatActive}
        onClick={() => store().setActiveTool("select")}><SelectIcon /></Button>
    </Tooltip>;
  }
  if (showSelectAroundPlayhead && !mvp) {
    rows.push(
      {
        label: "Select leftward",
        shortcut: keyHint("selectLeftward", keys),
        icon: <RiSkipLeftLine size={16} aria-hidden="true" />,
        active: false,
        run: () => store().selectLeftward(),
      },
      {
        label: "Select rightward",
        shortcut: keyHint("selectRightward", keys),
        icon: <RiSkipRightLine size={16} aria-hidden="true" />,
        active: false,
        run: () => store().selectRightward(),
      },
    );
  }
  const current = rows.find((row) => row.active) ?? rows[0];
  return (
    <Tooltip
      label={t("Timeline tool: {value0}", { value0: t(current.label) })}
      description={t("Select ({select}): select and move clips. Blade ({blade}): click a clip to cut at the pointer. Split ({split}) cuts at the playhead.", { select: keyHint("selectTool", keys), blade: keyHint("razorTool", keys), split: splitShortcut ?? keyHint("split", keys) })}
    >
    <Menu
      aria-label={t("Timeline tools")}
      trigger={
        <Button variant="plain"
          type="button"
          aria-label={t("Timeline tool: {value0}", { value0: t(current.label) })}
          className={cn(flatIdle, "motion-timeline-tool-picker gap-0.5")}
        >
          {current.icon}
          <RiArrowDownSLine size={10} aria-hidden="true" />
        </Button>
      }
    >
      {rows.map((row) => (
        <MenuItem
          key={t(row.label)}
          shortcut={row.shortcut}
          onClick={row.run}
          data-active={row.active || undefined}
          className={row.active ? "bg-press text-text-0" : undefined}
        >
          <span className="flex items-center gap-2">
            {row.icon}
            {t(row.label)}
          </span>
        </MenuItem>
      ))}
    </Menu>
    </Tooltip>
  );
}
