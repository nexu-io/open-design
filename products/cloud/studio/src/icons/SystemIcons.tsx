import {
  RiAnticlockwiseLine,
  RiArrowRightSLine,
  RiCameraLine,
  RiCheckLine,
  RiClipboardLine,
  RiClockwiseLine,
  RiCloseLine,
  RiDragMove2Line,
  RiDropperLine,
  RiEyeLine,
  RiFilmLine,
  RiFlashlightLine,
  RiFolderLine,
  RiImageLine,
  RiLayoutColumnLine,
  RiLink,
  RiMusic2Line,
  RiPaletteLine,
  RiPenNibLine,
  RiScissorsLine,
  RiSettings3Line,
  RiStackLine,
  RiSubtractLine,
  RiText,
  RiTimeLine,
  RiDeleteBinLine,
  RiAddLine,
  RiCheckboxBlankLine,
  type IconComponent,
  type IconProps as OduiIconProps,
} from "open-design-ui/icons";

type IconProps = OduiIconProps & { alt?: string; weight?: string };

const makeIcon = (Icon: IconComponent) => {
  const Wrapped = ({ title, alt, weight: _weight, ...props }: IconProps) => (
    <Icon title={title ?? alt} {...props} />
  );
  return Wrapped;
};

// Existing editor names mapped directly to `open-design-ui/icons`.
export const Check = makeIcon(RiCheckLine);
export const Clock = makeIcon(RiTimeLine);
export const Eye = makeIcon(RiEyeLine);
export const Film = makeIcon(RiFilmLine);
export const Layers = makeIcon(RiStackLine);
export const Move = makeIcon(RiDragMove2Line);
export const Music = makeIcon(RiMusic2Line);
export const Palette = makeIcon(RiPaletteLine);
export const Minus = makeIcon(RiSubtractLine);
export const Plus = makeIcon(RiAddLine);
export const Square = makeIcon(RiCheckboxBlankLine);
export const Compare = makeIcon(RiLayoutColumnLine);
export const Type = makeIcon(RiText);
export const X = makeIcon(RiCloseLine);
export const Zap = makeIcon(RiFlashlightLine);
export const ChevronDown = ({ title, alt, weight: _weight, style, ...props }: IconProps) => {
  const transform = style?.transform ? `${style.transform} rotate(90deg)` : "rotate(90deg)";
  return (
    <RiArrowRightSLine
      title={title ?? alt}
      style={{ ...style, transform }}
      {...props}
    />
  );
};
export const ChevronRight = makeIcon(RiArrowRightSLine);
export const ClipboardList = makeIcon(RiClipboardLine);
export const RotateCcw = makeIcon(RiAnticlockwiseLine);
export const Camera = makeIcon(RiCameraLine);
export const RotateCw = makeIcon(RiClockwiseLine);
export const Settings = makeIcon(RiSettings3Line);
export const Scissors = makeIcon(RiScissorsLine);
export const Link = makeIcon(RiLink);
export const Eyedropper = makeIcon(RiDropperLine);
export const Trash = makeIcon(RiDeleteBinLine);
export const ImageIcon = makeIcon(RiImageLine);
export const Vector = makeIcon(RiPenNibLine);
export const Folder = makeIcon(RiFolderLine);
