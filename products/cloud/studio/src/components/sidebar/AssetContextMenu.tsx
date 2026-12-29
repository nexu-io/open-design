import { Button } from "open-design-ui/button";
import { ContextMenuItem } from "open-design-ui/context-menu";
import { Input } from "open-design-ui/input";
import { ASSET_NAME_ERROR } from "../../../../shared/asset-names";
import { useMvpEditor } from "../../motion/StudioHost";
import { useI18n } from "../../i18n/I18n";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { filename } from "./assetHelpers";
import { PositionedContextMenu } from "../ui/PositionedContextMenu";
import { cn } from "../ui/cn";

/** Reject names that would escape the asset directory or break paths. */
function isValidAssetName(name: string): boolean {
  return name.length > 0 && !/[/\\]/.test(name) && !name.includes("..");
}

// fallow-ignore-next-line complexity
export function ContextMenu({
  x,
  y,
  asset,
  displayName,
  onClose,
  onCopy,
  onDelete,
  onRename,
  onStartRename,
  onAddAtPlayhead,
  onPreview,
  downloadUrl,
}: {
  x: number;
  y: number;
  asset: string;
  displayName?: string;
  onClose: () => void;
  onCopy: (path: string) => void;
  onDelete?: (path: string) => void;
  onRename?: (oldPath: string, newPath: string) => void;
  onStartRename?: () => void;
  onAddAtPlayhead?: (path: string) => void;
  onPreview?: (path: string) => void;
  downloadUrl?: string;
}) {
  const { t } = useI18n();
  const mvp = useMvpEditor();
  const [menuEl, setMenuEl] = useState<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x, y });
  const name = displayName ?? filename(asset);
  const [mode, setMode] = useState<"menu" | "confirm-delete" | "rename">("menu");
  const [renameDraft, setRenameDraft] = useState(() => name);
  const [renameError, setRenameError] = useState<string | null>(null);
  const deleteRequestedRef = useRef(false);
  const deleteAsset = () => {
    if (deleteRequestedRef.current) return;
    deleteRequestedRef.current = true;
    onDelete?.(asset);
    onClose();
  };

  // Clamp the menu inside the viewport once it has a size.
  useLayoutEffect(() => {
    if (!menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    const margin = 8;
    setPos({
      x: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      y: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    });
  }, [menuEl, x, y, mode]);

  // Re-focus the first menu item when backing out from rename/confirm-delete into the menu.
  useEffect(() => {
    if (mode === "menu") {
      menuEl?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }, [menuEl, mode]);

  const commitRename = useCallback(() => {
    const trimmed = renameDraft.trim();
    if (trimmed === name) {
      onClose();
      return;
    }
    if (
      displayName === undefined
        ? !isValidAssetName(trimmed)
        : !trimmed || trimmed.length > 200 || /[\x00-\x1f\x7f]/.test(trimmed)
    ) {
      setRenameError(
        t(displayName === undefined ? "Name can't contain / or .." : ASSET_NAME_ERROR),
      );
      return;
    }
    const dir = asset.includes("/") ? asset.slice(0, asset.lastIndexOf("/") + 1) : "";
    onRename?.(asset, displayName === undefined ? `${dir}${trimmed}` : trimmed);
    onClose();
  }, [renameDraft, asset, displayName, name, onRename, onClose, t]);

  // Dock containers clip overflow and establish containing blocks for fixed elements.
  return (
    <PositionedContextMenu
      popupRef={setMenuEl}
      left={pos.x}
      top={pos.y}
      onClose={onClose}
      interceptEscape={mode !== "menu"}
      onEscape={() => setMode("menu")}
      aria-label={t("Actions for {value0}", { value0: name })}
      className={cn(
        mvp ? "hf-od-floating-surface motion-context-menu min-w-45 shadow-menu" : "min-w-40",
        "overflow-auto",
      )}
      style={{ maxWidth: "calc(100vw - 16px)", maxHeight: "calc(100vh - 16px)" }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {mode === "menu" && (
        <>
          {!mvp && onPreview && (
            <ContextMenuItem
              closeOnClick={false}
              onClick={() => {
                onPreview(asset);
                onClose();
              }}
            >
              {t("Show in preview")}
            </ContextMenuItem>
          )}
          {!mvp && onAddAtPlayhead && (
            <ContextMenuItem
              closeOnClick={false}
              onClick={() => {
                onAddAtPlayhead(asset);
                onClose();
              }}
            >
              {t("Add at playhead")}
            </ContextMenuItem>
          )}
          {!mvp && (
            <ContextMenuItem
              closeOnClick={false}
              onClick={() => {
                onCopy(asset);
                onClose();
              }}
            >
              {t("Copy path")}
            </ContextMenuItem>
          )}
          {!mvp && downloadUrl && (
            <ContextMenuItem
              closeOnClick={false}
              render={<a href={downloadUrl} download={filename(asset)} />}
              onClick={onClose}
            >
              {t("Download file")}
            </ContextMenuItem>
          )}
          {onRename && (
            <ContextMenuItem
              closeOnClick={false}
              onClick={() => {
                if (onStartRename) {
                  onClose();
                  onStartRename();
                } else {
                  setMode("rename");
                }
              }}
            >
              {t("Rename")}
            </ContextMenuItem>
          )}
          {onDelete && (
            <ContextMenuItem
              tone="danger"
              closeOnClick={false}
              onClick={() => (mvp ? deleteAsset() : setMode("confirm-delete"))}
            >
              {t("Delete")}
            </ContextMenuItem>
          )}
        </>
      )}
      {mode === "confirm-delete" && (
        <div
          onKeyDown={(e) => {
            // Isolate Tab/Shift+Tab and arrow keys from Base UI's menu list navigation
            // so keyboard controls inside the inline confirmation never dismiss the menu.
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <DeleteConfirm
            name={name}
            onConfirm={deleteAsset}
            onCancel={() => setMode("menu")}
          />
        </div>
      )}
      {mode === "rename" && (
        <div
          className="flex flex-col gap-1 px-2 py-1.5"
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
        >
          <Input
            autoFocus
            size="mini"
            value={renameDraft}
            onChange={(e) => {
              setRenameDraft(e.target.value);
              setRenameError(null);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.stopPropagation();
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") {
                setMode("menu");
              }
            }}
            aria-label={t("Rename {value0}", { value0: name })}
            className="h-auto w-full rounded-sm border-outline-border bg-surface ring-0 focus-within:border-studio-accent/60 focus-within:ring-0"
            inputClassName="px-1.5 py-1 text-step-11 text-text-0"
          />
          {renameError && <span className="text-step-10 text-danger-ink">{renameError}</span>}
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="plain"
              onClick={() => setMode("menu")}
              className="rounded-sm px-2 py-0.5 text-step-10 text-text-muted hover:text-text-0 transition-colors"
            >
              {t("Cancel")}
            </Button>
            <Button
              variant="plain"
              onClick={commitRename}
              className="rounded-sm bg-accent px-2 py-0.5 text-step-10 text-on-accent hover:bg-accent-hover transition-colors"
            >
              {t("Rename")}
            </Button>
          </div>
        </div>
      )}
    </PositionedContextMenu>
  );
}

function DeleteConfirm({
  name,
  onConfirm,
  onCancel,
}: {
  name: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="px-2 py-1.5 bg-danger/15 border-l-2 border-red-500 flex items-center justify-between gap-2">
      <span className="text-[10px] text-danger-ink truncate">{t("Delete")}{" "}{name}?</span>
      <div className="flex items-center gap-1 shrink-0">
        <Button variant="plain"
          onClick={onConfirm}
          className="px-2 py-0.5 text-[10px] rounded-sm bg-danger text-on-danger hover:brightness-95 active:brightness-90 transition-colors"
        >
          {t("Delete")}</Button>
        <Button variant="plain"
          onClick={onCancel}
          className="px-2 py-0.5 text-[10px] rounded-sm text-neutral-400 hover:text-neutral-200 transition-colors"
        >
          {t("Cancel")}</Button>
      </div>
    </div>
  );
}
