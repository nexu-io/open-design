import type { ReactNode } from "react";
import { IconButton } from "open-design-ui/icon-button";
import { useI18n } from "../../i18n/I18n";
import { RemixIcon } from "../../icons/RemixIcons";
import { Tooltip } from "../ui/Tooltip";

export function AssetUsedBadge() {
  const { t } = useI18n();
  return (
    <span className="motion-asset-used absolute top-1 left-1 text-[9px] font-semibold leading-none px-1.5 py-[3px] rounded-sm bg-neutral-950/80 text-panel-text-1">
      {t("In use")}
    </span>
  );
}

export function AssetTileCaption({ name, editor, children, menuOpen, onMenu }: {
  name: string;
  editor?: ReactNode;
  children?: ReactNode;
  menuOpen: boolean;
  onMenu: (position: { x: number; y: number }) => void;
}) {
  const { t } = useI18n();
  const actions = t("Actions for {value0}", { value0: name });
  return (
    <div className="motion-asset-caption flex items-center gap-1 px-1.5 py-1.5">
      {editor || (
        <Tooltip label={name} lines={3}>
          <span className="motion-asset-label min-w-0 flex-1 text-[10px] font-medium text-neutral-200 truncate leading-tight text-left">
            {name}
          </span>
        </Tooltip>
      )}
      {children}
      <Tooltip label={actions} wrap>
        <IconButton variant="plain" type="button" className="motion-asset-menu-button"
          aria-label={actions} aria-haspopup="menu" aria-expanded={menuOpen}
          onPointerDown={event => event.stopPropagation()}
          onPointerUp={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onMenu({ x: rect.left, y: rect.bottom });
          }}
          icon={<RemixIcon name="more-line" size={16} />}
        />
      </Tooltip>
    </div>
  );
}
