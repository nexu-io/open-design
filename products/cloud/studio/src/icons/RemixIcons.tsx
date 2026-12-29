import {
  createIcon,
  type IconComponent,
  type IconProps as OduiIconProps,
  RiAccountCircleLine,
  RiAddCircleFill,
  RiAddCircleLine,
  RiAddFill,
  RiAddLine,
  RiAlertFill,
  RiAlertLine,
  RiAlignCenter,
  RiAlignItemLeftFill,
  RiAlignItemLeftLine,
  RiAlignLeft,
  RiAlignRight,
  RiAnticlockwiseFill,
  RiAnticlockwiseLine,
  RiApps2Fill,
  RiApps2Line,
  RiArrowDownSFill,
  RiArrowDownSLine,
  RiArrowGoBackFill,
  RiArrowGoBackLine,
  RiArrowGoForwardFill,
  RiArrowGoForwardLine,
  RiArrowLeftFill,
  RiArrowLeftLine,
  RiArrowLeftSLine,
  RiArrowRightFill,
  RiArrowRightLine,
  RiArrowRightSFill,
  RiArrowRightSLine,
  RiArrowRightUpFill,
  RiArrowRightUpLine,
  RiArrowUpFill,
  RiArrowUpLine,
  RiBankCardLine,
  RiBarChartBoxLine,
  RiBarChartFill,
  RiBarChartLine,
  RiBookOpenFill,
  RiBookOpenLine,
  RiBookmarkFill,
  RiBookmarkLine,
  RiBox3Line,
  RiBracesFill,
  RiBracesLine,
  RiBrainLine,
  RiBrushLine,
  RiCameraFill,
  RiCameraLensFill,
  RiCameraLensLine,
  RiCameraLine,
  RiChat1Fill,
  RiChat1Line,
  RiCheckFill,
  RiCheckLine,
  RiCheckboxBlankCircleFill,
  RiCheckboxBlankFill,
  RiCheckboxBlankLine,
  RiCheckboxCircleFill,
  RiCheckboxCircleLine,
  RiCircleLine,
  RiClapperboardFill,
  RiClapperboardLine,
  RiClipboardFill,
  RiClipboardLine,
  RiClockwiseFill,
  RiClockwiseLine,
  RiCloseFill,
  RiCloseLine,
  RiClosedCaptioningFill,
  RiClosedCaptioningLine,
  RiCloudLine,
  RiCodeSSlashFill,
  RiCodeSSlashLine,
  RiComputerFill,
  RiComputerLine,
  RiCursorFill,
  RiCursorLine,
  RiDeleteBinFill,
  RiDeleteBinLine,
  RiDownload2Fill,
  RiDownload2Line,
  RiDragMove2Fill,
  RiDragMove2Line,
  RiDropperFill,
  RiDropperLine,
  RiEditFill,
  RiEditLine,
  RiEqualizerFill,
  RiEqualizerLine,
  RiErrorWarningLine,
  RiExchange2Line,
  RiExpandHorizontalFill,
  RiExpandHorizontalLine,
  RiExternalLinkFill,
  RiExternalLinkLine,
  RiEyeFill,
  RiEyeLine,
  RiEyeOffFill,
  RiEyeOffLine,
  RiFileAddFill,
  RiFileAddLine,
  RiFileCodeFill,
  RiFileCodeLine,
  RiFileCopyFill,
  RiFileCopyLine,
  RiFileFill,
  RiFileImageFill,
  RiFileImageLine,
  RiFileLine,
  RiFileTextFill,
  RiFileTextLine,
  RiFileVideoFill,
  RiFileVideoLine,
  RiFilmAiFill,
  RiFilmAiLine,
  RiFilmFill,
  RiFilmLine,
  RiFilter3Line,
  RiFireLine,
  RiFlashlightFill,
  RiFlashlightLine,
  RiFocus3Line,
  RiFocusMode,
  RiFolder3Line,
  RiFolderAddFill,
  RiFolderAddLine,
  RiFolderFill,
  RiFolderLine,
  RiFolderOpenFill,
  RiFolderOpenLine,
  RiFontSize,
  RiFullscreenExitFill,
  RiFullscreenExitLine,
  RiFullscreenFill,
  RiFullscreenLine,
  RiGamepadFill,
  RiGamepadLine,
  RiGlobalFill,
  RiGlobalLine,
  RiGridFill,
  RiGridLine,
  RiGroupLine,
  RiHistoryFill,
  RiHistoryLine,
  RiHome4Fill,
  RiHome4Line,
  RiHomeFill,
  RiHomeLine,
  RiImage2Line,
  RiImageFill,
  RiImageLine,
  RiInformationFill,
  RiInformationLine,
  RiLandscapeLine,
  RiLayout2Fill,
  RiLayout2Line,
  RiLayoutColumnFill,
  RiLayoutColumnLine,
  RiLayoutGridLine,
  RiLayoutLine,
  RiLink,
  RiLinkUnlink,
  RiLoader4Fill,
  RiLoader4Line,
  RiLockLine,
  RiLockUnlockLine,
  RiLoginBoxLine,
  RiMarkdownFill,
  RiMarkdownLine,
  RiMenuFill,
  RiMenuLine,
  RiMicLine,
  RiMoneyCnyCircleFill,
  RiMoneyCnyCircleLine,
  RiMoonFill,
  RiMoonLine,
  RiMore2Line,
  RiMoreFill,
  RiMoreLine,
  RiMovieAiFill,
  RiMovieAiLine,
  RiMovieLine,
  RiMusic2Fill,
  RiMusic2Line,
  RiPaletteFill,
  RiPaletteLine,
  RiPauseFill,
  RiPenNibFill,
  RiPenNibLine,
  RiPencilRuler2Fill,
  RiPencilRuler2Line,
  RiPlayCircleLine,
  RiPlayFill,
  RiPlugFill,
  RiPlugLine,
  RiPokerDiamondsFill,
  RiPokerDiamondsLine,
  RiPuzzleFill,
  RiPuzzleLine,
  RiQuestionFill,
  RiQuestionLine,
  RiRefreshFill,
  RiRefreshLine,
  RiRepeatFill,
  RiRepeatLine,
  RiRobotFill,
  RiRobotLine,
  RiRouteFill,
  RiRouteLine,
  RiRulerFill,
  RiRulerLine,
  RiSaveFill,
  RiSaveLine,
  RiScissorsCutFill,
  RiScissorsCutLine,
  RiScissorsFill,
  RiScissorsLine,
  RiSearchFill,
  RiSearchLine,
  RiSettings3Fill,
  RiSettings3Line,
  RiShape2Line,
  RiShareForwardLine,
  RiShieldCheckFill,
  RiShieldCheckLine,
  RiSideBarFill,
  RiSideBarLine,
  RiSkipLeftFill,
  RiSkipLeftLine,
  RiSkipRightFill,
  RiSkipRightLine,
  RiSlideshowFill,
  RiSlideshowLine,
  RiSmartphoneLine,
  RiSortDesc,
  RiSparklingFill,
  RiSparklingLine,
  RiStackFill,
  RiStackLine,
  RiStopFill,
  RiSubtractFill,
  RiSubtractLine,
  RiSunFill,
  RiSunLine,
  RiTabletLine,
  RiTerminalBoxFill,
  RiTerminalBoxLine,
  RiText,
  RiThumbDownFill,
  RiThumbDownLine,
  RiThumbUpFill,
  RiThumbUpLine,
  RiTimeFill,
  RiTimeLine,
  RiTimelineView,
  RiUpload2Fill,
  RiUpload2Line,
  RiUploadLine,
  RiUser3Line,
  RiUserAddLine,
  RiVoiceprintFill,
  RiVoiceprintLine,
  RiVolumeDownFill,
  RiVolumeDownLine,
  RiVolumeMuteFill,
  RiVolumeMuteLine,
  RiVolumeUpFill,
  RiVolumeUpLine,
  RiZoomInFill,
  RiZoomInLine,
  RiZoomOutFill,
  RiZoomOutLine,
} from 'open-design-ui/icons';
import type { ComponentType, Ref } from 'react';

export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

export interface IconProps extends Omit<OduiIconProps, 'title'> {
  alt?: string;
  title?: string;
  color?: string;
  size?: string | number;
  weight?: IconWeight;
  mirrored?: boolean;
  ref?: Ref<SVGSVGElement>;
}

export type Icon = ComponentType<IconProps>;

// Custom OpenDesign brand icons not shipped in Remix Icon 4.9.1, built on the
// shared `open-design-ui/icons` `createIcon` contract (`data-odui-icon`).
export const RiAdsStudioLine = /* @__PURE__ */ createIcon(
  'RiAdsStudioLine',
  'ads-studio-line',
  'M20.0049 22H4.00488C3.4526 22 3.00488 21.5523 3.00488 21V3C3.00488 2.44772 3.4526 2 4.00488 2H20.0049C20.5572 2 21.0049 2.44772 21.0049 3V21C21.0049 21.5523 20.5572 22 20.0049 22ZM19.0049 20V4H5.00488V20H19.0049ZM9.00488 6V8C9.00488 9.65685 10.348 11 12.0049 11C13.6617 11 15.0049 9.65685 15.0049 8V6H17.0049V8C17.0049 10.7614 14.7663 13 12.0049 13C9.24346 13 7.00488 10.7614 7.00488 8V6H9.00488Z',
);
export const RiAdsStudioFill = /* @__PURE__ */ createIcon(
  'RiAdsStudioFill',
  'ads-studio-fill',
  'M20.0049 22H4.00488C3.4526 22 3.00488 21.5523 3.00488 21V3C3.00488 2.44772 3.4526 2 4.00488 2H20.0049C20.5572 2 21.0049 2.44772 21.0049 3V21C21.0049 21.5523 20.5572 22 20.0049 22ZM9.00488 6H7.00488V8C7.00488 10.7614 9.24346 13 12.0049 13C14.7663 13 17.0049 10.7614 17.0049 8V6H15.0049V8C15.0049 9.65685 13.6617 11 12.0049 11C10.348 11 9.00488 9.65685 9.00488 8V6Z',
);
export const RiRemoveBackgroundLine = /* @__PURE__ */ createIcon(
  'RiRemoveBackgroundLine',
  'remove-background-line',
  [
    ['path', { d: 'M4 2H6V6H2V4A2 2 0 0 1 4 2ZM10 2H14V5H10V2ZM18 2H20A2 2 0 0 1 22 4V6H18V2ZM6 6H9V10H6V6ZM15 6H18V10H15V6ZM2 10H6V14H2V10ZM18 10H22V14H18V10ZM2 18H5V22H4A2 2 0 0 1 2 20V18ZM19 18H22V20A2 2 0 0 1 20 22H19V18Z', fill: 'currentColor', opacity: '0.36' }],
    ['path', { d: 'M12 5.8a3 3 0 1 1 0 6 3 3 0 0 1 0-6ZM5.5 20.1v-1.3c0-2.1 1.7-3.8 3.8-3.8h5.4c2.1 0 3.8 1.7 3.8 3.8v1.3c0 .5-.4.9-.9.9H6.4c-.5 0-.9-.4-.9-.9Z', fill: 'none', stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round' }],
  ],
);
export const RiSparklingSquareLine = /* @__PURE__ */ createIcon(
  'RiSparklingSquareLine',
  'sparkling-square-line',
  [
    ['path', { d: 'M6 2H18A4 4 0 0 1 22 6V18A4 4 0 0 1 18 22H6A4 4 0 0 1 2 18V6A4 4 0 0 1 6 2ZM6 4H18A2 2 0 0 1 20 6V18A2 2 0 0 1 18 20H6A2 2 0 0 1 4 18V6A2 2 0 0 1 6 4ZM11.3 6.8Q12 5.2 12.7 6.8C13.7 9.5 14.5 10.3 17.2 11.3Q18.8 12 17.2 12.7C14.5 13.7 13.7 14.5 12.7 17.2Q12 18.8 11.3 17.2C10.3 14.5 9.5 13.7 6.8 12.7Q5.2 12 6.8 11.3C9.5 10.3 10.3 9.5 11.3 6.8Z', fillRule: 'evenodd' }],
  ],
);
export const RiSparklingSquareFill = /* @__PURE__ */ createIcon(
  'RiSparklingSquareFill',
  'sparkling-square-fill',
  [
    ['path', { d: 'M6 2H18A4 4 0 0 1 22 6V18A4 4 0 0 1 18 22H6A4 4 0 0 1 2 18V6A4 4 0 0 1 6 2ZM11.3 6.8Q12 5.2 12.7 6.8C13.7 9.5 14.5 10.3 17.2 11.3Q18.8 12 17.2 12.7C14.5 13.7 13.7 14.5 12.7 17.2Q12 18.8 11.3 17.2C10.3 14.5 9.5 13.7 6.8 12.7Q5.2 12 6.8 11.3C9.5 10.3 10.3 9.5 11.3 6.8Z', fillRule: 'evenodd' }],
  ],
);

export const RiDramaSlateLine = /* @__PURE__ */ createIcon(
  'RiDramaSlateLine',
  'drama-slate-line',
  [
    ['path', { d: 'M2 9.3A4.5 4.5 0 0 1 5.78 4.86L16.5 3.12A4.5 4.5 0 0 1 21.66 6.84L22 8.9 4.2 11.78V12H22V17.8A4.2 4.2 0 0 1 17.8 22H6.2A4.2 4.2 0 0 1 2 17.8ZM4.2 9.55L7.25 9.05 8.15 6.7 6.12 7.03A2.3 2.3 0 0 0 4.2 9.55ZM9.75 8.65L13.16 8.1 14.06 5.74 10.65 6.29ZM15.66 7.69L19.48 7.07A2.3 2.3 0 0 0 16.85 5.29L16.56 5.34ZM4.2 14.2V17.8A2 2 0 0 0 6.2 19.8H17.8A2 2 0 0 0 19.8 17.8V14.2Z', fillRule: 'evenodd' }],
  ],
);

export const RiDramaSlateFill = /* @__PURE__ */ createIcon(
  'RiDramaSlateFill',
  'drama-slate-fill',
  [
    ['path', { d: 'M2 9.3A4.5 4.5 0 0 1 5.78 4.86L16.5 3.12A4.5 4.5 0 0 1 21.66 6.84L22 8.9 4.2 11.78V12H22V17.8A4.2 4.2 0 0 1 17.8 22H6.2A4.2 4.2 0 0 1 2 17.8ZM4.2 9.55L7.25 9.05 8.15 6.7 6.12 7.03A2.3 2.3 0 0 0 4.2 9.55ZM9.75 8.65L13.16 8.1 14.06 5.74 10.65 6.29ZM15.66 7.69L19.48 7.07A2.3 2.3 0 0 0 16.85 5.29L16.56 5.34Z', fillRule: 'evenodd' }],
  ],
);

const ODUI_ICONS: Readonly<Record<string, IconComponent>> = {
  'ads-studio-line': RiAdsStudioLine,
  'ads-studio-fill': RiAdsStudioFill,
  'drama-slate-line': RiDramaSlateLine,
  'drama-slate-fill': RiDramaSlateFill,
  'remove-background-line': RiRemoveBackgroundLine,
  'sparkling-square-line': RiSparklingSquareLine,
  'sparkling-square-fill': RiSparklingSquareFill,
  'link-line': RiLink,
  'add-fill': RiAddFill,
  'add-line': RiAddLine,
  'add-circle-line': RiAddCircleLine,
  'add-circle-fill': RiAddCircleFill,
  'alert-fill': RiAlertFill,
  'alert-line': RiAlertLine,
  'align-item-left-fill': RiAlignItemLeftFill,
  'align-item-left-line': RiAlignItemLeftLine,
  'anticlockwise-fill': RiAnticlockwiseFill,
  'anticlockwise-line': RiAnticlockwiseLine,
  'apps-2-fill': RiApps2Fill,
  'apps-2-line': RiApps2Line,
  'arrow-down-s-fill': RiArrowDownSFill,
  'arrow-down-s-line': RiArrowDownSLine,
  'arrow-go-back-fill': RiArrowGoBackFill,
  'arrow-go-back-line': RiArrowGoBackLine,
  'arrow-go-forward-fill': RiArrowGoForwardFill,
  'arrow-go-forward-line': RiArrowGoForwardLine,
  'arrow-left-fill': RiArrowLeftFill,
  'arrow-left-line': RiArrowLeftLine,
  'arrow-right-fill': RiArrowRightFill,
  'arrow-right-line': RiArrowRightLine,
  'arrow-right-s-fill': RiArrowRightSFill,
  'arrow-right-s-line': RiArrowRightSLine,
  'arrow-right-up-fill': RiArrowRightUpFill,
  'arrow-right-up-line': RiArrowRightUpLine,
  'arrow-up-fill': RiArrowUpFill,
  'arrow-up-line': RiArrowUpLine,
  'bar-chart-fill': RiBarChartFill,
  'bar-chart-line': RiBarChartLine,
  'book-open-fill': RiBookOpenFill,
  'book-open-line': RiBookOpenLine,
  'brain-line': RiBrainLine,
  'braces-fill': RiBracesFill,
  'braces-line': RiBracesLine,
  'camera-fill': RiCameraFill,
  'camera-lens-fill': RiCameraLensFill,
  'camera-lens-line': RiCameraLensLine,
  'camera-line': RiCameraLine,
  'chat-1-fill': RiChat1Fill,
  'chat-1-line': RiChat1Line,
  'check-fill': RiCheckFill,
  'check-line': RiCheckLine,
  'checkbox-blank-fill': RiCheckboxBlankFill,
  'checkbox-blank-line': RiCheckboxBlankLine,
  'checkbox-circle-fill': RiCheckboxCircleFill,
  'checkbox-circle-line': RiCheckboxCircleLine,
  'clapperboard-fill': RiClapperboardFill,
  'clapperboard-line': RiClapperboardLine,
  'clipboard-fill': RiClipboardFill,
  'clipboard-line': RiClipboardLine,
  'clockwise-fill': RiClockwiseFill,
  'clockwise-line': RiClockwiseLine,
  'close-fill': RiCloseFill,
  'close-line': RiCloseLine,
  'closed-captioning-fill': RiClosedCaptioningFill,
  'closed-captioning-line': RiClosedCaptioningLine,
  'code-s-slash-fill': RiCodeSSlashFill,
  'code-s-slash-line': RiCodeSSlashLine,
  'computer-fill': RiComputerFill,
  'computer-line': RiComputerLine,
  'cursor-fill': RiCursorFill,
  'cursor-line': RiCursorLine,
  'delete-bin-fill': RiDeleteBinFill,
  'delete-bin-line': RiDeleteBinLine,
  'download-2-fill': RiDownload2Fill,
  'download-2-line': RiDownload2Line,
  'drag-move-2-fill': RiDragMove2Fill,
  'drag-move-2-line': RiDragMove2Line,
  'dropper-fill': RiDropperFill,
  'dropper-line': RiDropperLine,
  'edit-fill': RiEditFill,
  'edit-line': RiEditLine,
  'equalizer-fill': RiEqualizerFill,
  'equalizer-line': RiEqualizerLine,
  'expand-horizontal-fill': RiExpandHorizontalFill,
  'expand-horizontal-line': RiExpandHorizontalLine,
  'external-link-fill': RiExternalLinkFill,
  'external-link-line': RiExternalLinkLine,
  'eye-fill': RiEyeFill,
  'eye-line': RiEyeLine,
  'eye-off-fill': RiEyeOffFill,
  'eye-off-line': RiEyeOffLine,
  'file-add-fill': RiFileAddFill,
  'file-add-line': RiFileAddLine,
  'file-code-fill': RiFileCodeFill,
  'file-code-line': RiFileCodeLine,
  'file-copy-fill': RiFileCopyFill,
  'file-copy-line': RiFileCopyLine,
  'file-fill': RiFileFill,
  'file-image-fill': RiFileImageFill,
  'file-image-line': RiFileImageLine,
  'file-line': RiFileLine,
  'file-text-fill': RiFileTextFill,
  'file-text-line': RiFileTextLine,
  'file-video-fill': RiFileVideoFill,
  'file-video-line': RiFileVideoLine,
  'film-fill': RiFilmFill,
  'film-line': RiFilmLine,
  'film-ai-line': RiFilmAiLine,
  'film-ai-fill': RiFilmAiFill,
  'flashlight-fill': RiFlashlightFill,
  'flashlight-line': RiFlashlightLine,
  'focus-mode': RiFocusMode,
  'folder-add-fill': RiFolderAddFill,
  'folder-add-line': RiFolderAddLine,
  'folder-fill': RiFolderFill,
  'folder-line': RiFolderLine,
  'folder-open-fill': RiFolderOpenFill,
  'folder-open-line': RiFolderOpenLine,
  'font-size': RiFontSize,
  'fullscreen-exit-fill': RiFullscreenExitFill,
  'fullscreen-exit-line': RiFullscreenExitLine,
  'fullscreen-fill': RiFullscreenFill,
  'fullscreen-line': RiFullscreenLine,
  'global-fill': RiGlobalFill,
  'global-line': RiGlobalLine,
  'grid-fill': RiGridFill,
  'grid-line': RiGridLine,
  'history-fill': RiHistoryFill,
  'history-line': RiHistoryLine,
  'home-4-fill': RiHome4Fill,
  'home-4-line': RiHome4Line,
  'home-fill': RiHomeFill,
  'home-line': RiHomeLine,
  'image-2-line': RiImage2Line,
  'image-fill': RiImageFill,
  'image-line': RiImageLine,
  'information-fill': RiInformationFill,
  'information-line': RiInformationLine,
  'layout-2-fill': RiLayout2Fill,
  'layout-2-line': RiLayout2Line,
  'layout-column-fill': RiLayoutColumnFill,
  'layout-column-line': RiLayoutColumnLine,
  'link': RiLink,
  'loader-4-fill': RiLoader4Fill,
  'loader-4-line': RiLoader4Line,
  'markdown-fill': RiMarkdownFill,
  'markdown-line': RiMarkdownLine,
  'menu-fill': RiMenuFill,
  'menu-line': RiMenuLine,
  'money-cny-circle-fill': RiMoneyCnyCircleFill,
  'money-cny-circle-line': RiMoneyCnyCircleLine,
  'moon-fill': RiMoonFill,
  'moon-line': RiMoonLine,
  'more-fill': RiMoreFill,
  'more-line': RiMoreLine,
  'music-2-fill': RiMusic2Fill,
  'music-2-line': RiMusic2Line,
  'palette-fill': RiPaletteFill,
  'palette-line': RiPaletteLine,
  'pencil-ruler-2-line': RiPencilRuler2Line,
  'pencil-ruler-2-fill': RiPencilRuler2Fill,
  'pause-fill': RiPauseFill,
  'pen-nib-fill': RiPenNibFill,
  'pen-nib-line': RiPenNibLine,
  'play-fill': RiPlayFill,
  'plug-fill': RiPlugFill,
  'plug-line': RiPlugLine,
  'puzzle-fill': RiPuzzleFill,
  'puzzle-line': RiPuzzleLine,
  'question-fill': RiQuestionFill,
  'question-line': RiQuestionLine,
  'refresh-fill': RiRefreshFill,
  'refresh-line': RiRefreshLine,
  'repeat-fill': RiRepeatFill,
  'repeat-line': RiRepeatLine,
  'robot-fill': RiRobotFill,
  'robot-line': RiRobotLine,
  'route-fill': RiRouteFill,
  'route-line': RiRouteLine,
  'ruler-fill': RiRulerFill,
  'ruler-line': RiRulerLine,
  'save-fill': RiSaveFill,
  'save-line': RiSaveLine,
  'scissors-cut-fill': RiScissorsCutFill,
  'scissors-cut-line': RiScissorsCutLine,
  'scissors-fill': RiScissorsFill,
  'scissors-line': RiScissorsLine,
  'search-fill': RiSearchFill,
  'search-line': RiSearchLine,
  'settings-3-fill': RiSettings3Fill,
  'settings-3-line': RiSettings3Line,
  'shield-check-fill': RiShieldCheckFill,
  'shield-check-line': RiShieldCheckLine,
  'side-bar-fill': RiSideBarFill,
  'side-bar-line': RiSideBarLine,
  'skip-left-fill': RiSkipLeftFill,
  'skip-left-line': RiSkipLeftLine,
  'skip-right-fill': RiSkipRightFill,
  'skip-right-line': RiSkipRightLine,
  'slideshow-fill': RiSlideshowFill,
  'slideshow-line': RiSlideshowLine,
  'sparkling-fill': RiSparklingFill,
  'sparkling-line': RiSparklingLine,
  'stack-fill': RiStackFill,
  'stack-line': RiStackLine,
  'subtract-fill': RiSubtractFill,
  'subtract-line': RiSubtractLine,
  'sun-fill': RiSunFill,
  'sun-line': RiSunLine,
  'terminal-box-fill': RiTerminalBoxFill,
  'terminal-box-line': RiTerminalBoxLine,
  'text': RiText,
  'time-fill': RiTimeFill,
  'time-line': RiTimeLine,
  'timeline-view': RiTimelineView,
  'upload-2-fill': RiUpload2Fill,
  'upload-line': RiUploadLine,
  'upload-2-line': RiUpload2Line,
  'voiceprint-fill': RiVoiceprintFill,
  'voiceprint-line': RiVoiceprintLine,
  'volume-down-fill': RiVolumeDownFill,
  'volume-down-line': RiVolumeDownLine,
  'volume-mute-fill': RiVolumeMuteFill,
  'volume-mute-line': RiVolumeMuteLine,
  'volume-up-fill': RiVolumeUpFill,
  'volume-up-line': RiVolumeUpLine,
  'zoom-in-fill': RiZoomInFill,
  'zoom-in-line': RiZoomInLine,
  'zoom-out-fill': RiZoomOutFill,
  'zoom-out-line': RiZoomOutLine,
  'shape-2-line': RiShape2Line,
  'focus-3-line': RiFocus3Line,
  'align-left': RiAlignLeft,
  'align-center': RiAlignCenter,
  'align-right': RiAlignRight,
  'lock-line': RiLockLine,
  'lock-unlock-line': RiLockUnlockLine,
  'account-circle-line': RiAccountCircleLine,
  'bank-card-line': RiBankCardLine,
  'box-3-line': RiBox3Line,
  'cloud-line': RiCloudLine,
  'error-warning-line': RiErrorWarningLine,
  'filter-3-line': RiFilter3Line,
  'folder-3-line': RiFolder3Line,
  'layout-grid-line': RiLayoutGridLine,
  'login-box-line': RiLoginBoxLine,
  'more-2-line': RiMore2Line,
  'movie-line': RiMovieLine,
  'movie-ai-line': RiMovieAiLine,
  'movie-ai-fill': RiMovieAiFill,
  'user-3-line': RiUser3Line,
  'mic-line': RiMicLine,
  'arrow-left-s-line': RiArrowLeftSLine,
  'checkbox-blank-circle-fill': RiCheckboxBlankCircleFill,
  'exchange-2-line': RiExchange2Line,
  'link-unlink': RiLinkUnlink,
  'poker-diamonds-fill': RiPokerDiamondsFill,
  'poker-diamonds-line': RiPokerDiamondsLine,
  'stop-fill': RiStopFill,
  'circle-line': RiCircleLine,
  'layout-line': RiLayoutLine,
  'bar-chart-box-line': RiBarChartBoxLine,
  'tablet-line': RiTabletLine,
  'smartphone-line': RiSmartphoneLine,
  'gamepad-line': RiGamepadLine,
  'gamepad-fill': RiGamepadFill,
  'brush-line': RiBrushLine,
  'landscape-line': RiLandscapeLine,
  'sort-desc': RiSortDesc,
  'fire-line': RiFireLine,
  'play-circle-line': RiPlayCircleLine,
  'group-line': RiGroupLine,
  'user-add-line': RiUserAddLine,
  'bookmark-fill': RiBookmarkFill,
  'bookmark-line': RiBookmarkLine,
  'thumb-up-fill': RiThumbUpFill,
  'thumb-up-line': RiThumbUpLine,
  'thumb-down-fill': RiThumbDownFill,
  'thumb-down-line': RiThumbDownLine,
  'share-forward-line': RiShareForwardLine,
};

function renderOduiIcon(
  Component: IconComponent,
  { size = 16, weight: _weight, alt, title, mirrored, style, ref, ...props }: IconProps,
) {
  const mergedStyle = mirrored
    ? { ...style, transform: `${style?.transform ?? ''} scaleX(-1)`.trim() }
    : style;
  return (
    <Component
      ref={ref}
      size={size}
      title={title ?? alt}
      style={mergedStyle}
      {...props}
    />
  );
}

/**
 * Dynamic name-based icon adapter backed entirely by `open-design-ui/icons`.
 * Prefer direct named imports from `open-design-ui/icons` for static usages.
 */
export function RemixIcon({ name, weight, ...props }: IconProps & { name: string }) {
  const filled = name.replace(/-line$/, '-fill');
  const resolved = weight === 'fill' && Object.hasOwn(ODUI_ICONS, filled) ? filled : name;
  const Component = ODUI_ICONS[resolved] ?? RiQuestionLine;
  return renderOduiIcon(Component, props);
}

function makeAlias(Line: IconComponent, Fill?: IconComponent): Icon {
  const Component: Icon = ({ weight, ...props }) =>
    renderOduiIcon(weight === 'fill' && Fill ? Fill : Line, props);
  Component.displayName = Line.displayName;
  return Component;
}

export const Aperture = makeAlias(RiCameraLensLine, RiCameraLensFill);
export const ArrowClockwise = makeAlias(RiClockwiseLine, RiClockwiseFill);
export const ArrowCounterClockwise = makeAlias(RiAnticlockwiseLine, RiAnticlockwiseFill);
export const ArrowLeft = makeAlias(RiArrowLeftLine, RiArrowLeftFill);
export const ArrowLineLeft = makeAlias(RiSkipLeftLine, RiSkipLeftFill);
export const ArrowLineRight = makeAlias(RiSkipRightLine, RiSkipRightFill);
export const ArrowSquareOut = makeAlias(RiExternalLinkLine, RiExternalLinkFill);
export const ArrowsOutCardinal = makeAlias(RiDragMove2Line, RiDragMove2Fill);
export const ArrowsOutLineHorizontal = makeAlias(RiExpandHorizontalLine, RiExpandHorizontalFill);
export const BezierCurve = makeAlias(RiPenNibLine, RiPenNibFill);
export const BracketsCurly = makeAlias(RiBracesLine, RiBracesFill);
export const Camera = makeAlias(RiCameraLine, RiCameraFill);
export const CaretDown = makeAlias(RiArrowDownSLine, RiArrowDownSFill);
export const CaretRight = makeAlias(RiArrowRightSLine, RiArrowRightSFill);
export const ChartBarHorizontal = makeAlias(RiTimelineView);
export const Check = makeAlias(RiCheckLine, RiCheckFill);
export const CheckCircleIcon = makeAlias(RiCheckboxCircleLine, RiCheckboxCircleFill);
export const Comment = makeAlias(RiChat1Line, RiChat1Fill);
export const ClipboardText = makeAlias(RiClipboardLine, RiClipboardFill);
export const ClosedCaptioning = makeAlias(RiClosedCaptioningLine, RiClosedCaptioningFill);
export const Clock = makeAlias(RiTimeLine, RiTimeFill);
export const ClockCounterClockwise = makeAlias(RiHistoryLine, RiHistoryFill);
export const Code = makeAlias(RiCodeSSlashLine, RiCodeSSlashFill);
export const Copy = makeAlias(RiFileCopyLine, RiFileCopyFill);
export const CornersIn = makeAlias(RiFullscreenExitLine, RiFullscreenExitFill);
export const CornersOut = makeAlias(RiFullscreenLine, RiFullscreenFill);
export const DotsThree = makeAlias(RiMoreLine, RiMoreFill);
export const Eye = makeAlias(RiEyeLine, RiEyeFill);
export const EyeSlash = makeAlias(RiEyeOffLine, RiEyeOffFill);
export const Eyedropper = makeAlias(RiDropperLine, RiDropperFill);
export const File = makeAlias(RiFileLine, RiFileFill);
export const FileCode = makeAlias(RiFileCodeLine, RiFileCodeFill);
export const FileImage = makeAlias(RiFileImageLine, RiFileImageFill);
export const FileMd = makeAlias(RiMarkdownLine, RiMarkdownFill);
export const FilePlus = makeAlias(RiFileAddLine, RiFileAddFill);
export const FileTxt = makeAlias(RiFileTextLine, RiFileTextFill);
export const FileVideo = makeAlias(RiFileVideoLine, RiFileVideoFill);
export const FilmSlate = makeAlias(RiClapperboardLine, RiClapperboardFill);
export const FilmStrip = makeAlias(RiFilmLine, RiFilmFill);
export const FolderSimple = makeAlias(RiFolderLine, RiFolderFill);
export const FolderSimplePlus = makeAlias(RiFolderAddLine, RiFolderAddFill);
export const FrameCorners = makeAlias(RiFocusMode);
export const Gear = makeAlias(RiSettings3Line, RiSettings3Fill);
export const GridFour = makeAlias(RiGridLine, RiGridFill);
export const Image = makeAlias(RiImageLine, RiImageFill);
export const Layout = makeAlias(RiLayout2Line, RiLayout2Fill);
export const Lightning = makeAlias(RiFlashlightLine, RiFlashlightFill);
export const Link = makeAlias(RiLink);
export const MagnifyingGlassMinus = makeAlias(RiZoomOutLine, RiZoomOutFill);
export const MagnifyingGlassPlus = makeAlias(RiZoomInLine, RiZoomInFill);
export const Minus = makeAlias(RiSubtractLine, RiSubtractFill);
export const Monitor = makeAlias(RiComputerLine, RiComputerFill);
export const MusicNote = makeAlias(RiMusic2Line, RiMusic2Fill);
export const Palette = makeAlias(RiPaletteLine, RiPaletteFill);
export const Path = makeAlias(RiRouteLine, RiRouteFill);
export const PencilSimple = makeAlias(RiEditLine, RiEditFill);
export const Plus = makeAlias(RiAddLine, RiAddFill);
export const Presentation = makeAlias(RiSlideshowLine, RiSlideshowFill);
export const Ruler = makeAlias(RiRulerLine, RiRulerFill);
export const Scissors = makeAlias(RiScissorsLine, RiScissorsFill);
export const SlidersHorizontal = makeAlias(RiEqualizerLine, RiEqualizerFill);
export const SpeakerHigh = makeAlias(RiVolumeUpLine, RiVolumeUpFill);
export const SpeakerSlash = makeAlias(RiVolumeMuteLine, RiVolumeMuteFill);
export const Square = makeAlias(RiCheckboxBlankLine, RiCheckboxBlankFill);
export const SquareSplitVertical = makeAlias(RiLayoutColumnLine, RiLayoutColumnFill);
export const Sidebar = makeAlias(RiSideBarLine, RiSideBarFill);
export const Sparkle = makeAlias(RiSparklingLine, RiSparklingFill);
export const SquaresFour = makeAlias(RiApps2Line, RiApps2Fill);
export const Stack = makeAlias(RiStackLine, RiStackFill);
export const TextAa = makeAlias(RiFontSize);
export const TextT = makeAlias(RiText);
export const Trash = makeAlias(RiDeleteBinLine, RiDeleteBinFill);
export const WarningIcon = makeAlias(RiAlertLine, RiAlertFill);
export const Waveform = makeAlias(RiVoiceprintLine, RiVoiceprintFill);
export const X = makeAlias(RiCloseLine, RiCloseFill);
export const ZoomSelection = makeAlias(RiFocus3Line);
export const CaretRightIcon = CaretRight;
export const FileCss = FileCode;
export const FileHtml = FileCode;
export const FileJpg = FileImage;
export const FileJs = FileCode;
export const FileJsx = FileCode;
export const FilePng = FileImage;
export const FileSvg = FileImage;
export const FileTs = FileCode;
export const FileTsx = FileCode;
export const LinkSimple = Link;
export const XIcon = X;
export { MagnetIcon as Magnet, MagnetIcon as MagnetStraight } from '../../../packages/design-system/react/MagnetIcon';
