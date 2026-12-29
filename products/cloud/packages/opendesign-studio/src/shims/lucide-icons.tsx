// Lightweight Lucide-to-RemixIcon compatibility layer backed by open-design-ui/icons.
import type { ComponentType, SVGProps } from 'react';
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowLeftLine,
  RiArrowLeftRightLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowUpLine,
  RiBrushLine,
  RiCheckLine,
  RiCloseLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiFileCopyLine,
  RiFileLine,
  RiFullscreenExitLine,
  RiFullscreenLine,
  RiLockLine,
  RiLogoutBoxRLine,
  RiMoreLine,
  RiPaletteLine,
  RiPencilLine,
  RiRefreshLine,
  RiSearchLine,
  RiSmartphoneLine,
  RiSparkling2Line,
  RiStickyNoteLine,
  RiTeamLine,
  RiUpload2Line,
  RiUserAddLine,
} from 'open-design-ui/icons';

export interface LucideCompatProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  size?: number | string;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
}

function wrap(Icon: ComponentType<{ size?: number | string; className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>) {
  return function LucideCompatIcon({ size = 16, className, ...rest }: LucideCompatProps) {
    return <Icon size={size} className={className} {...(rest as Record<string, unknown>)} />;
  };
}

export const ArrowLeft = wrap(RiArrowLeftLine);
export const ArrowRightLeft = wrap(RiArrowLeftRightLine);
export const ArrowUp = wrap(RiArrowUpLine);
export const ArrowUpFromLine = wrap(RiUpload2Line);
export const Brush = wrap(RiBrushLine);
export const Check = wrap(RiCheckLine);
export const ChevronDown = wrap(RiArrowDownSLine);
export const ChevronLeft = wrap(RiArrowLeftSLine);
export const ChevronRight = wrap(RiArrowRightSLine);
export const Copy = wrap(RiFileCopyLine);
export const Ellipsis = wrap(RiMoreLine);
export const ExternalLink = wrap(RiExternalLinkLine);
export const File = wrap(RiFileLine);
export const Lock = wrap(RiLockLine);
export const LogOut = wrap(RiLogoutBoxRLine);
export const Maximize = wrap(RiFullscreenLine);
export const Minimize = wrap(RiFullscreenExitLine);
export const Monitor = wrap(RiComputerLine);
export const NotebookPen = wrap(RiStickyNoteLine);
export const Palette = wrap(RiPaletteLine);
export const Pencil = wrap(RiPencilLine);
export const Plus = wrap(RiAddLine);
export const RefreshCw = wrap(RiRefreshLine);
export const Search = wrap(RiSearchLine);
export const Smartphone = wrap(RiSmartphoneLine);
export const Sparkles = wrap(RiSparkling2Line);
export const Trash2 = wrap(RiDeleteBinLine);
export const UserPlus = wrap(RiUserAddLine);
export const Users = wrap(RiTeamLine);
export const X = wrap(RiCloseLine);
