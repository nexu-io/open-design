import { describe, expect, it } from 'vitest';
import {
  isCanvasArtboardInlineEditable,
  nextCanvasManualEditEnterRequest,
  nextCanvasManualEditExitRequest,
  shouldExitCanvasInlineEditOnEscape,
  shouldShowCanvasArtboardDetailEditButton,
  shouldShowCanvasArtboardDetailExitEditButton,
} from '../src/components/canvas/canvas-inline-edit';

describe('canvas inline edit helpers', () => {
  it('allows inline edit only for non-readonly HTML manifest artboards', () => {
    expect(
      isCanvasArtboardInlineEditable({
        readOnly: false,
        isAssetGrid: false,
        primaryFile: 'index.html',
      }),
    ).toBe(true);
    expect(
      isCanvasArtboardInlineEditable({
        readOnly: true,
        isAssetGrid: false,
        primaryFile: 'index.html',
      }),
    ).toBe(false);
    expect(
      isCanvasArtboardInlineEditable({
        readOnly: false,
        isAssetGrid: true,
        primaryFile: 'shots/a.png',
      }),
    ).toBe(false);
    expect(
      isCanvasArtboardInlineEditable({
        readOnly: false,
        isAssetGrid: false,
        primaryFile: 'hero.png',
      }),
    ).toBe(false);
  });

  it('bumps action-request nonces for enter and exit', () => {
    expect(nextCanvasManualEditEnterRequest(0)).toEqual({ nonce: 0 });
    expect(nextCanvasManualEditExitRequest(3)).toEqual({ nonce: 3 });
  });

  it('shows detail edit CTA only in single view when eligible and idle', () => {
    expect(
      shouldShowCanvasArtboardDetailEditButton({
        inArtboardDetail: true,
        readOnly: false,
        artboardEditable: true,
        manualEditActive: false,
      }),
    ).toBe(true);
    expect(
      shouldShowCanvasArtboardDetailEditButton({
        inArtboardDetail: true,
        readOnly: false,
        artboardEditable: true,
        manualEditActive: true,
      }),
    ).toBe(false);
    expect(
      shouldShowCanvasArtboardDetailExitEditButton({
        inArtboardDetail: true,
        manualEditActive: true,
      }),
    ).toBe(true);
  });

  it('exits manual edit on Escape while FileViewer manual edit is active', () => {
    expect(shouldExitCanvasInlineEditOnEscape(false)).toBe(false);
    expect(shouldExitCanvasInlineEditOnEscape(true)).toBe(true);
  });
});