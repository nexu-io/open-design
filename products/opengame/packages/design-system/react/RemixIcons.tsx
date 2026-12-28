import type { ComponentType, Ref, SVGProps } from 'react';
import { renderGlyphNodes } from './renderGlyphNodes';
import * as P from './remixIconPaths.generated';

export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

export interface IconProps extends SVGProps<SVGSVGElement> {
  alt?: string;
  color?: string;
  size?: string | number;
  weight?: IconWeight;
  mirrored?: boolean;
  ref?: Ref<SVGSVGElement>;
}

export type Icon = ComponentType<IconProps>;

/**
 * Remix Icon 4.9.1, shared with the OpenDesign reference design system.
 * Paths are precompiled from icons.svg at build/token-sync time so Studio renders
 * native React SVG paths without runtime sprite regex parsing or icon CDN fetches.
 */
function renderRemixSvg(
  variant: string,
  glyph: P.RemixIconGlyph,
  { size = 16, weight: _weight, alt, mirrored, children, style, ref, ...props }: IconProps,
) {
  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden={alt ? undefined : true}
      aria-label={alt}
      {...props}
      fill="currentColor"
      stroke="none"
      data-remix-icon={variant}
      style={mirrored ? { ...style, transform: `${style?.transform ?? ''} scaleX(-1)` } : style}
    >
      {alt && <title>{alt}</title>}
      {renderGlyphNodes(glyph)}
      {children}
    </svg>
  );
}

export function RemixIcon({ name, weight, ...props }: IconProps & { name: string }) {
  const filled = name.replace(/-line$/, '-fill');
  const variant = weight === 'fill' && P.REMIX_FILLED_VARIANTS.has(filled) ? filled : name;
  return renderRemixSvg(variant, P.REMIX_ICON_PATHS[variant] ?? P.RI_QUESTION_LINE, props);
}

function makeIcon(lineName: string, lineGlyph: P.RemixIconGlyph, fillName?: string, fillGlyph?: P.RemixIconGlyph): Icon {
  const Component: Icon = ({ weight, ...props }) => {
    const useFill = weight === 'fill' && fillName && fillGlyph;
    return renderRemixSvg(useFill ? fillName : lineName, useFill ? fillGlyph : lineGlyph, props);
  };
  Component.displayName = `RemixIcon(${lineName})`;
  return Component;
}

export const Aperture = makeIcon('camera-lens-line', P.RI_CAMERA_LENS_LINE, 'camera-lens-fill', P.RI_CAMERA_LENS_FILL);
export const ArrowClockwise = makeIcon('clockwise-line', P.RI_CLOCKWISE_LINE, 'clockwise-fill', P.RI_CLOCKWISE_FILL);
export const ArrowCounterClockwise = makeIcon('anticlockwise-line', P.RI_ANTICLOCKWISE_LINE, 'anticlockwise-fill', P.RI_ANTICLOCKWISE_FILL);
export const ArrowLeft = makeIcon('arrow-left-line', P.RI_ARROW_LEFT_LINE, 'arrow-left-fill', P.RI_ARROW_LEFT_FILL);
export const ArrowLineLeft = makeIcon('skip-left-line', P.RI_SKIP_LEFT_LINE, 'skip-left-fill', P.RI_SKIP_LEFT_FILL);
export const ArrowLineRight = makeIcon('skip-right-line', P.RI_SKIP_RIGHT_LINE, 'skip-right-fill', P.RI_SKIP_RIGHT_FILL);
export const ArrowSquareOut = makeIcon('external-link-line', P.RI_EXTERNAL_LINK_LINE, 'external-link-fill', P.RI_EXTERNAL_LINK_FILL);
export const ArrowsOutCardinal = makeIcon('drag-move-2-line', P.RI_DRAG_MOVE_2_LINE, 'drag-move-2-fill', P.RI_DRAG_MOVE_2_FILL);
export const ArrowsOutLineHorizontal = makeIcon('expand-horizontal-line', P.RI_EXPAND_HORIZONTAL_LINE, 'expand-horizontal-fill', P.RI_EXPAND_HORIZONTAL_FILL);
export const BezierCurve = makeIcon('pen-nib-line', P.RI_PEN_NIB_LINE, 'pen-nib-fill', P.RI_PEN_NIB_FILL);
export const BracketsCurly = makeIcon('braces-line', P.RI_BRACES_LINE, 'braces-fill', P.RI_BRACES_FILL);
export const Camera = makeIcon('camera-line', P.RI_CAMERA_LINE, 'camera-fill', P.RI_CAMERA_FILL);
export const CaretDown = makeIcon('arrow-down-s-line', P.RI_ARROW_DOWN_S_LINE, 'arrow-down-s-fill', P.RI_ARROW_DOWN_S_FILL);
export const CaretRight = makeIcon('arrow-right-s-line', P.RI_ARROW_RIGHT_S_LINE, 'arrow-right-s-fill', P.RI_ARROW_RIGHT_S_FILL);
export const CaretRightIcon = CaretRight;
export const ChartBarHorizontal = makeIcon('timeline-view', P.RI_TIMELINE_VIEW);
export const Check = makeIcon('check-line', P.RI_CHECK_LINE, 'check-fill', P.RI_CHECK_FILL);
export const CheckCircleIcon = makeIcon('checkbox-circle-line', P.RI_CHECKBOX_CIRCLE_LINE, 'checkbox-circle-fill', P.RI_CHECKBOX_CIRCLE_FILL);
export const Comment = makeIcon('chat-1-line', P.RI_CHAT_1_LINE, 'chat-1-fill', P.RI_CHAT_1_FILL);
export const ClipboardText = makeIcon('clipboard-line', P.RI_CLIPBOARD_LINE, 'clipboard-fill', P.RI_CLIPBOARD_FILL);
export const ClosedCaptioning = makeIcon('closed-captioning-line', P.RI_CLOSED_CAPTIONING_LINE, 'closed-captioning-fill', P.RI_CLOSED_CAPTIONING_FILL);
export const Clock = makeIcon('time-line', P.RI_TIME_LINE, 'time-fill', P.RI_TIME_FILL);
export const ClockCounterClockwise = makeIcon('history-line', P.RI_HISTORY_LINE, 'history-fill', P.RI_HISTORY_FILL);
export const Code = makeIcon('code-s-slash-line', P.RI_CODE_S_SLASH_LINE, 'code-s-slash-fill', P.RI_CODE_S_SLASH_FILL);
export const Copy = makeIcon('file-copy-line', P.RI_FILE_COPY_LINE, 'file-copy-fill', P.RI_FILE_COPY_FILL);
export const CornersIn = makeIcon('fullscreen-exit-line', P.RI_FULLSCREEN_EXIT_LINE, 'fullscreen-exit-fill', P.RI_FULLSCREEN_EXIT_FILL);
export const CornersOut = makeIcon('fullscreen-line', P.RI_FULLSCREEN_LINE, 'fullscreen-fill', P.RI_FULLSCREEN_FILL);
export const DotsThree = makeIcon('more-line', P.RI_MORE_LINE, 'more-fill', P.RI_MORE_FILL);
export const Eye = makeIcon('eye-line', P.RI_EYE_LINE, 'eye-fill', P.RI_EYE_FILL);
export const EyeSlash = makeIcon('eye-off-line', P.RI_EYE_OFF_LINE, 'eye-off-fill', P.RI_EYE_OFF_FILL);
export const Eyedropper = makeIcon('dropper-line', P.RI_DROPPER_LINE, 'dropper-fill', P.RI_DROPPER_FILL);
export const File = makeIcon('file-line', P.RI_FILE_LINE, 'file-fill', P.RI_FILE_FILL);
export const FileCode = makeIcon('file-code-line', P.RI_FILE_CODE_LINE, 'file-code-fill', P.RI_FILE_CODE_FILL);
export const FileCss = FileCode;
export const FileHtml = FileCode;
export const FileImage = makeIcon('file-image-line', P.RI_FILE_IMAGE_LINE, 'file-image-fill', P.RI_FILE_IMAGE_FILL);
export const FileJpg = FileImage;
export const FileJs = FileCode;
export const FileJsx = FileCode;
export const FileMd = makeIcon('markdown-line', P.RI_MARKDOWN_LINE, 'markdown-fill', P.RI_MARKDOWN_FILL);
export const FilePlus = makeIcon('file-add-line', P.RI_FILE_ADD_LINE, 'file-add-fill', P.RI_FILE_ADD_FILL);
export const FilePng = FileImage;
export const FileSvg = FileImage;
export const FileTs = FileCode;
export const FileTsx = FileCode;
export const FileTxt = makeIcon('file-text-line', P.RI_FILE_TEXT_LINE, 'file-text-fill', P.RI_FILE_TEXT_FILL);
export const FileVideo = makeIcon('file-video-line', P.RI_FILE_VIDEO_LINE, 'file-video-fill', P.RI_FILE_VIDEO_FILL);
export const FilmSlate = makeIcon('clapperboard-line', P.RI_CLAPPERBOARD_LINE, 'clapperboard-fill', P.RI_CLAPPERBOARD_FILL);
export const FilmStrip = makeIcon('film-line', P.RI_FILM_LINE, 'film-fill', P.RI_FILM_FILL);
export const FolderSimple = makeIcon('folder-line', P.RI_FOLDER_LINE, 'folder-fill', P.RI_FOLDER_FILL);
export const FolderSimplePlus = makeIcon('folder-add-line', P.RI_FOLDER_ADD_LINE, 'folder-add-fill', P.RI_FOLDER_ADD_FILL);
export const FrameCorners = makeIcon('focus-mode', P.RI_FOCUS_MODE);
export const Gear = makeIcon('settings-3-line', P.RI_SETTINGS_3_LINE, 'settings-3-fill', P.RI_SETTINGS_3_FILL);
export const GridFour = makeIcon('grid-line', P.RI_GRID_LINE, 'grid-fill', P.RI_GRID_FILL);
export const Image = makeIcon('image-line', P.RI_IMAGE_LINE, 'image-fill', P.RI_IMAGE_FILL);
export const Layout = makeIcon('layout-2-line', P.RI_LAYOUT_2_LINE, 'layout-2-fill', P.RI_LAYOUT_2_FILL);
export const Lightning = makeIcon('flashlight-line', P.RI_FLASHLIGHT_LINE, 'flashlight-fill', P.RI_FLASHLIGHT_FILL);
export const Link = makeIcon('link', P.RI_LINK);
export const LinkSimple = Link;
export { MagnetIcon as Magnet, MagnetIcon as MagnetStraight } from './MagnetIcon';
export const MagnifyingGlassMinus = makeIcon('zoom-out-line', P.RI_ZOOM_OUT_LINE, 'zoom-out-fill', P.RI_ZOOM_OUT_FILL);
export const MagnifyingGlassPlus = makeIcon('zoom-in-line', P.RI_ZOOM_IN_LINE, 'zoom-in-fill', P.RI_ZOOM_IN_FILL);
export const Minus = makeIcon('subtract-line', P.RI_SUBTRACT_LINE, 'subtract-fill', P.RI_SUBTRACT_FILL);
export const Monitor = makeIcon('computer-line', P.RI_COMPUTER_LINE, 'computer-fill', P.RI_COMPUTER_FILL);
export const MusicNote = makeIcon('music-2-line', P.RI_MUSIC_2_LINE, 'music-2-fill', P.RI_MUSIC_2_FILL);
export const Palette = makeIcon('palette-line', P.RI_PALETTE_LINE, 'palette-fill', P.RI_PALETTE_FILL);
export const Path = makeIcon('route-line', P.RI_ROUTE_LINE, 'route-fill', P.RI_ROUTE_FILL);
export const PencilSimple = makeIcon('edit-line', P.RI_EDIT_LINE, 'edit-fill', P.RI_EDIT_FILL);
export const Plus = makeIcon('add-line', P.RI_ADD_LINE, 'add-fill', P.RI_ADD_FILL);
export const Presentation = makeIcon('slideshow-line', P.RI_SLIDESHOW_LINE, 'slideshow-fill', P.RI_SLIDESHOW_FILL);
export const Ruler = makeIcon('ruler-line', P.RI_RULER_LINE, 'ruler-fill', P.RI_RULER_FILL);
export const Scissors = makeIcon('scissors-line', P.RI_SCISSORS_LINE, 'scissors-fill', P.RI_SCISSORS_FILL);
export const SlidersHorizontal = makeIcon('equalizer-line', P.RI_EQUALIZER_LINE, 'equalizer-fill', P.RI_EQUALIZER_FILL);
export const SpeakerHigh = makeIcon('volume-up-line', P.RI_VOLUME_UP_LINE, 'volume-up-fill', P.RI_VOLUME_UP_FILL);
export const SpeakerSlash = makeIcon('volume-mute-line', P.RI_VOLUME_MUTE_LINE, 'volume-mute-fill', P.RI_VOLUME_MUTE_FILL);
export const Square = makeIcon('checkbox-blank-line', P.RI_CHECKBOX_BLANK_LINE, 'checkbox-blank-fill', P.RI_CHECKBOX_BLANK_FILL);
export const SquareSplitVertical = makeIcon('layout-column-line', P.RI_LAYOUT_COLUMN_LINE, 'layout-column-fill', P.RI_LAYOUT_COLUMN_FILL);
export const Sidebar = makeIcon('side-bar-line', P.RI_SIDE_BAR_LINE, 'side-bar-fill', P.RI_SIDE_BAR_FILL);
export const Sparkle = makeIcon('sparkling-line', P.RI_SPARKLING_LINE, 'sparkling-fill', P.RI_SPARKLING_FILL);
export const SquaresFour = makeIcon('apps-2-line', P.RI_APPS_2_LINE, 'apps-2-fill', P.RI_APPS_2_FILL);
export const Stack = makeIcon('stack-line', P.RI_STACK_LINE, 'stack-fill', P.RI_STACK_FILL);
export const TextAa = makeIcon('font-size', P.RI_FONT_SIZE);
export const TextT = makeIcon('text', P.RI_TEXT);
export const Trash = makeIcon('delete-bin-line', P.RI_DELETE_BIN_LINE, 'delete-bin-fill', P.RI_DELETE_BIN_FILL);
export const WarningIcon = makeIcon('alert-line', P.RI_ALERT_LINE, 'alert-fill', P.RI_ALERT_FILL);
export const Waveform = makeIcon('voiceprint-line', P.RI_VOICEPRINT_LINE, 'voiceprint-fill', P.RI_VOICEPRINT_FILL);
export const X = makeIcon('close-line', P.RI_CLOSE_LINE, 'close-fill', P.RI_CLOSE_FILL);
export const XIcon = X;

/** Focus the timeline viewport on the selected clip range. */
export const ZoomSelection = makeIcon('focus-3-line', P.RI_FOCUS_3_LINE);
