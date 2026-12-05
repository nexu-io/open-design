import { isImageFilePath } from './canvas-viewport';

/** Manual edit on canvas is confined to single artboard detail view (FileViewer), not the overview grid. */
export function isCanvasArtboardInlineEditable(input: {
  readOnly: boolean;
  isAssetGrid: boolean;
  primaryFile: string | null | undefined;
}): boolean {
  if (input.readOnly || input.isAssetGrid) return false;
  const file = input.primaryFile?.trim();
  if (!file) return false;
  return !isImageFilePath(file);
}

export function shouldExitCanvasInlineEditOnEscape(manualEditActive: boolean): boolean {
  return manualEditActive;
}

/** Whether the canvas single-artboard detail chrome should surface an edit CTA. */
export function shouldShowCanvasArtboardDetailEditButton(input: {
  inArtboardDetail: boolean;
  readOnly: boolean;
  artboardEditable: boolean;
  manualEditActive: boolean;
}): boolean {
  return (
    input.inArtboardDetail
    && !input.readOnly
    && input.artboardEditable
    && !input.manualEditActive
  );
}

export function shouldShowCanvasArtboardDetailExitEditButton(input: {
  inArtboardDetail: boolean;
  manualEditActive: boolean;
}): boolean {
  return input.inArtboardDetail && input.manualEditActive;
}

export function nextCanvasManualEditEnterRequest(nonce: number): { nonce: number } {
  return { nonce };
}

export function nextCanvasManualEditExitRequest(nonce: number): { nonce: number } {
  return { nonce };
}