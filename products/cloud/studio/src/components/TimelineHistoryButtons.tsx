import { Button } from "open-design-ui/button";
import { useI18n } from "../i18n/I18n";
import { useStudioShellContextOptional } from "../contexts/StudioContext";
import { RotateCcw, RotateCw } from "../icons/SystemIcons";
import { trackStudioEvent } from "../utils/studioTelemetry";
import { historyEntryLabel } from '../i18n/historyMessages';
import { getHistoryShortcutLabel } from '../utils/historyShortcuts';
import { flatBtn, flatDisabled, flatIdle } from "./timelineToolbarStyles";
import { Tooltip } from "./ui";
import { clickMethod, noteHistoryTrigger } from "../motion/editorTracking";
import { useMvpEditor } from "../motion/StudioHost";
import { RiArrowGoBackLine, RiArrowGoForwardLine } from "open-design-ui/icons";

interface HistoryButtonProps {
  action: "undo" | "redo";
  can: boolean;
  label: string | undefined;
  onClick: (() => Promise<void> | void) | undefined;
}

function HistoryButton({ action, can, label, onClick }: HistoryButtonProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const Icon = action === "undo" ? RotateCcw : RotateCw;
  const enabled = Boolean(onClick) && can;
  const verb = t(action === 'undo' ? 'Undo' : 'Redo');
  const shortcut = getHistoryShortcutLabel(action);
  return (
    <Tooltip label={!mvp && label ? t('{action} {label} ({shortcut})', { action: verb, label: historyEntryLabel(label, t), shortcut }) : t('{action} ({shortcut})', { action: verb, shortcut })}>
      <Button variant="plain"
        type="button"
        aria-label={action === "undo" ? t("Undo") : t("Redo")}
        disabled={!enabled}
        className={enabled ? (mvp ? `${flatBtn} text-text-0 hover:bg-hover active:bg-press active:scale-[0.98]` : flatIdle) : flatDisabled}
        onClick={(event) => {
          trackStudioEvent("toolbar_action", { action });
          noteHistoryTrigger(clickMethod(event));
          void onClick?.();
        }}
      >
        {mvp ? (action === "undo" ? <RiArrowGoBackLine size={16} /> : <RiArrowGoForwardLine size={16} />) : <Icon size={16} />}
      </Button>
    </Tooltip>
  );
}

export interface TimelineHistoryButtonsProps {
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo?: () => Promise<void> | void;
  onRedo?: () => Promise<void> | void;
}

/** Undo and Redo: a host's props win, else the shell's edit history. */
export function TimelineHistoryButtons(props: TimelineHistoryButtonsProps) {
  const shell = useStudioShellContextOptional();
  const onUndo = props.onUndo ?? shell?.handleUndo;
  const onRedo = props.onRedo ?? shell?.handleRedo;
  return (
    <>
      <HistoryButton
        action="undo"
        can={props.canUndo ?? shell?.editHistory.canUndo ?? false}
        label={props.undoLabel ?? shell?.editHistory.undoLabel}
        onClick={onUndo}
      />
      <HistoryButton
        action="redo"
        can={props.canRedo ?? shell?.editHistory.canRedo ?? false}
        label={props.redoLabel ?? shell?.editHistory.redoLabel}
        onClick={onRedo}
      />
    </>
  );
}
