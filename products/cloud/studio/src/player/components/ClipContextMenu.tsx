import { useMvpEditor } from "../../motion/StudioHost";
import { ContextMenuGroup, ContextMenuItem } from "open-design-ui/context-menu";
import { useI18n } from "../../i18n/I18n";
import { memo, useLayoutEffect, useState } from "react";
import { usePlayerStore, type TimelineElement } from "../store/playerStore";
import { thumbnailScheduler } from "../lib/thumbnailScheduler";
import { canSplitElement } from "../../utils/timelineElementSplit";
import type { TimelineClipMenuItem } from "./TimelineTypes";
import { ClipMenuToolItems } from "./clipMenuToolItems";
import { ClipMenuAudioItems } from "./clipMenuAudioItems";
import { ClipMenuLinkItems } from "./clipMenuLinkItems";
import { PositionedContextMenu } from "../../components/ui/PositionedContextMenu";
import { cn } from "../../components/ui/cn";
import { useTimelineEditContextOptional } from "../../contexts/TimelineEditContext";
import { keyHint, useStudioKeys } from "./studioShortcuts";

const MENU_MARGIN = 8;

function useMeasuredHeight(node: HTMLDivElement | null, anchorKey: string): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!node) return;
    setHeight(node.offsetHeight);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, anchorKey]);
  return height;
}

interface ClipContextMenuProps {
  x: number;
  y: number;
  element: TimelineElement;
  currentTime: number;
  onClose: () => void;
  onSplit: (element: TimelineElement, splitTime: number) => void;
  onDelete: (element: TimelineElement) => void;
  onCopy?: () => boolean;
  onPaste?: () => Promise<void>;
  onDuplicate?: () => Promise<boolean>;
  canPaste?: boolean;
  hostItems?: readonly TimelineClipMenuItem[] | undefined;
  splitShortcut?: string | undefined;
}

const GROUP_CLASS = "empty:hidden border-b border-outline-border";

/** The host's items, above Studio's. A pick closes the menu; focus the item moves stays where it went. */
function HostItems({
  items,
  onClose,
}: {
  items: readonly TimelineClipMenuItem[];
  onClose: () => void;
}) {
  return (
    <>
      {items.map((item) => (
        <ContextMenuItem
          key={item.id}
          disabled={item.disabled}
          closeOnClick={false}
          icon={item.icon}
          shortcut={item.shortcut}
          className="gap-2"
          onClick={(event) => {
            // Stop Base UI's useListNavigation item click handler from pulling focus back onto
            // this menu item after `item.onSelect()` deliberately moves focus elsewhere.
            event.preventBaseUIHandler();
            onClose();
            item.onSelect();
          }}
        >
          <span>{item.label}</span>
        </ContextMenuItem>
      ))}
    </>
  );
}

// A menu with many independently gated items (Split/Delete/Copy/Paste/Duplicate).
// fallow-ignore-next-line complexity
export const ClipContextMenu = memo(function ClipContextMenu({
  x,
  y,
  element,
  currentTime,
  onClose,
  onSplit,
  onDelete,
  onCopy,
  onPaste,
  onDuplicate,
  canPaste,
  hostItems = [],
  splitShortcut,
}: ClipContextMenuProps) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const keys = useStudioKeys();
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);
  const toolsEnabled = useTimelineEditContextOptional().clipMenuTools !== false;
  const tools = toolsEnabled && !mvp;
  // The right-clicked clip's own id: a member of the live multi-selection
  // means Copy/Duplicate act on the whole group, matching onContextMenuClip's
  // selection-preserving behaviour for a right-click inside it.
  const selectionSize = usePlayerStore((s) => {
    const id = element.key ?? element.id;
    return s.selectedElementIds.size > 1 && s.selectedElementIds.has(id)
      ? s.selectedElementIds.size
      : 1;
  });

  const isSplittable = canSplitElement(element) && ["video", "audio", "img"].includes(element.tag);
  const canSplit =
    isSplittable && currentTime > element.start && currentTime < element.start + element.duration;

  const splitLabel = !isSplittable
    ? null
    : canSplit
      ? t("Split at {value0}s", { value0: currentTime.toFixed(2) })
      : t("Split (move playhead inside clip)");

  const menuWidth = 200;
  const adjustedX = x + menuWidth > window.innerWidth ? x - menuWidth : x;
  const menuHeight = useMeasuredHeight(menuEl, `${x},${y},${element.key ?? element.id}`);
  const overflowY = y + menuHeight - window.innerHeight;
  const adjustedY = overflowY > 0 ? Math.max(MENU_MARGIN, y - overflowY - MENU_MARGIN) : y;

  return (
    <PositionedContextMenu
      popupRef={setMenuEl}
      left={adjustedX}
      top={adjustedY}
      onClose={onClose}
      aria-label={t("Clip actions")}
      className={cn(
        "min-w-45",
        mvp && "hf-od-floating-surface motion-context-menu shadow-menu",
      )}
    >
      {hostItems.length > 0 && (
        <ContextMenuGroup aria-label={t("Host")} className={GROUP_CLASS}>
          <HostItems items={hostItems} onClose={onClose} />
        </ContextMenuGroup>
      )}
      <ContextMenuGroup aria-label={t("Time")} className={GROUP_CLASS}>
        {splitLabel && (
          <ContextMenuItem
            disabled={!canSplit}
            closeOnClick={false}
            shortcut={splitShortcut ?? keyHint("split", keys)}
            onClick={() => {
              if (canSplit) {
                onSplit(element, currentTime);
                onClose();
              }
            }}
          >
            <span>{splitLabel}</span>
          </ContextMenuItem>
        )}
        {tools && splitLabel && (
          <ClipMenuToolItems
            group="time"
            element={element}
            currentTime={currentTime}
            onClose={onClose}
          />
        )}
      </ContextMenuGroup>

      <ContextMenuGroup aria-label={t("Sound")} className={GROUP_CLASS}>
        {tools && (
          <>
            <ClipMenuAudioItems part="gain" element={element} onClose={onClose} />
            <ClipMenuToolItems
              group="sound"
              element={element}
              currentTime={currentTime}
              onClose={onClose}
            />
            <ClipMenuLinkItems part="link" element={element} onClose={onClose} />
            <ClipMenuAudioItems part="duck" element={element} onClose={onClose} />
          </>
        )}
      </ContextMenuGroup>

      <ContextMenuGroup aria-label={t("Picture")} className={GROUP_CLASS}>
        {tools && (
          <ClipMenuToolItems
            group="picture"
            element={element}
            currentTime={currentTime}
            onClose={onClose}
          />
        )}
        {element.compositionSrc && (
          <ContextMenuItem
            closeOnClick={false}
            onClick={() => {
              const compPath = element.compositionSrc!
                .replace(/\\/g, "/")
                .replace(/^(\.\/|\/)+/, "");
              const store = usePlayerStore.getState();
              if (store.timelineProjectId) {
                thumbnailScheduler.retryFailed(store.timelineProjectId, compPath);
              }
              store.bumpThumbnailRevisions([compPath]);
              onClose();
            }}
          >
            <span>{t("Refresh thumbnail")}</span>
          </ContextMenuItem>
        )}
      </ContextMenuGroup>

      <ContextMenuGroup aria-label={t("Clipboard")} className={GROUP_CLASS}>
        {onCopy && (
          <ContextMenuItem
            closeOnClick={false}
            shortcut={keyHint("copy", keys)}
            onClick={() => {
              onCopy();
              onClose();
            }}
          >
            <span>
              {selectionSize > 1
                ? t("Copy {selectionSize} clips", { selectionSize: selectionSize })
                : t("Copy")}
            </span>
          </ContextMenuItem>
        )}
        {onPaste && (
          <ContextMenuItem
            disabled={!canPaste}
            closeOnClick={false}
            shortcut={keyHint("paste", keys)}
            onClick={() => {
              if (!canPaste) return;
              void onPaste();
              onClose();
            }}
          >
            <span>{t("Paste")}</span>
          </ContextMenuItem>
        )}
        {onDuplicate && (
          <ContextMenuItem
            closeOnClick={false}
            shortcut={keyHint("duplicate", keys)}
            onClick={() => {
              void onDuplicate();
              onClose();
            }}
          >
            <span>
              {selectionSize > 1
                ? t("Duplicate {selectionSize} clips", { selectionSize: selectionSize })
                : t("Duplicate")}
            </span>
          </ContextMenuItem>
        )}
      </ContextMenuGroup>

      <ContextMenuGroup aria-label={t("Delete")}>
        <ContextMenuItem
          tone="danger"
          closeOnClick={false}
          shortcut={keyHint("deleteSelectedAlt", keys)}
          onClick={() => {
            onDelete(element);
            onClose();
          }}
        >
          <span>{t("Delete")}</span>
        </ContextMenuItem>
        {tools && <ClipMenuLinkItems part="delete" element={element} onClose={onClose} />}
      </ContextMenuGroup>
    </PositionedContextMenu>
  );
});
