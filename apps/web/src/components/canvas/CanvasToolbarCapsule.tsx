import { useState } from 'react';
import { Button } from '@open-design/components';
import {
  CANVAS_ARTBOARD_PRESETS,
  type CanvasArtboard,
  type CanvasArtboardPreset,
} from '@open-design/contracts';
import { useT } from '../../i18n';
import { Icon } from '../Icon';
import type { CanvasPickedElement } from './artboard-inspect-bridge';
import type { CanvasTool } from './CanvasArtboardFrame';
import styles from './CanvasWorkspaceView.module.css';

interface CanvasToolbarCapsuleProps {
  activeTool: CanvasTool;
  viewMode: 'canvas' | 'single';
  selectedArtboard: CanvasArtboard | null;
  pickedElement: CanvasPickedElement | null;
  annotationCount: number;
  readOnly: boolean;
  onSelectTool: (tool: CanvasTool) => void;
  onClearAnnotations: () => void;
  onCreateArtboard: (input: {
    title: string;
    width: number;
    height: number;
    preset?: string;
  }) => Promise<void> | void;
  onAskAi: (promptText: string) => void;
}

export function CanvasToolbarCapsule({
  activeTool,
  viewMode,
  selectedArtboard,
  pickedElement,
  annotationCount,
  readOnly,
  onSelectTool,
  onClearAnnotations,
  onCreateArtboard,
  onAskAi,
}: CanvasToolbarCapsuleProps) {
  const t = useT();
  const [presetOpen, setPresetOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customW, setCustomW] = useState('1080');
  const [customH, setCustomH] = useState('1080');
  const [creating, setCreating] = useState(false);
  const [askText, setAskText] = useState('');

  const contextBadgeCount =
    (pickedElement ? 1 : selectedArtboard ? 1 : 0) + (annotationCount > 0 ? 1 : 0);

  const handlePickPreset = async (preset: CanvasArtboardPreset) => {
    setCreating(true);
    try {
      await onCreateArtboard({
        title: preset.label,
        width: preset.width,
        height: preset.height,
        preset: preset.id,
      });
      setPresetOpen(false);
      onSelectTool('select');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateCustom = async () => {
    const w = Math.max(120, Math.min(16000, Math.round(Number(customW) || 1080)));
    const h = Math.max(120, Math.min(16000, Math.round(Number(customH) || 1080)));
    const title = customTitle.trim() || `${w}×${h}`;
    setCreating(true);
    try {
      await onCreateArtboard({ title, width: w, height: h });
      setCustomTitle('');
      setPresetOpen(false);
      onSelectTool('select');
    } finally {
      setCreating(false);
    }
  };

  const handleSendAsk = () => {
    onAskAi(askText.trim());
    setAskText('');
    setAskOpen(false);
  };

  const toolClick = (tool: CanvasTool) => {
    setAskOpen(false);
    if (tool === 'artboard') {
      setPresetOpen((v) => !v);
      onSelectTool('artboard');
      return;
    }
    setPresetOpen(false);
    onSelectTool(tool);
  };

  const contextLabel = pickedElement
    ? `${selectedArtboard?.title ?? pickedElement.file} › ${pickedElement.label}`
    : selectedArtboard
      ? `${selectedArtboard.title} (${selectedArtboard.width}×${selectedArtboard.height})`
      : t('canvas.wholeCanvasContext');

  return (
    <div className={styles.capsuleAnchor} data-testid="canvas-toolbar-capsule">
      {presetOpen && !readOnly ? (
        <div className={styles.capsulePopover} role="dialog" aria-label={t('canvas.addArtboard')}>
          <div className={styles.popoverHeader}>
            <span className={styles.popoverTitle}>{t('canvas.addArtboard')}</span>
            <button
              type="button"
              className={styles.artboardActionBtn}
              aria-label={t('common.close')}
              onClick={() => {
                setPresetOpen(false);
                onSelectTool('select');
              }}
            >
              <Icon name="close" size={13} />
            </button>
          </div>

          <div className={styles.presetGrid}>
            {CANVAS_ARTBOARD_PRESETS.slice(0, 8).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={styles.presetCard}
                disabled={creating}
                onClick={() => void handlePickPreset(preset)}
              >
                <span className={styles.presetLabel}>{preset.label}</span>
                <span className={styles.presetDims}>
                  {preset.width}×{preset.height}
                </span>
              </button>
            ))}
          </div>

          <div className={styles.customRow}>
            <input
              className={styles.textInput}
              placeholder={t('canvas.artboardTitlePlaceholder')}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
            />
            <input
              className={styles.numInput}
              type="number"
              min={120}
              max={8000}
              value={customW}
              aria-label="Width"
              onChange={(e) => setCustomW(e.target.value)}
            />
            <input
              className={styles.numInput}
              type="number"
              min={120}
              max={8000}
              value={customH}
              aria-label="Height"
              onChange={(e) => setCustomH(e.target.value)}
            />
            <Button
              size="sm"
              variant="primary"
              disabled={creating}
              onClick={() => void handleCreateCustom()}
            >
              <Icon name="plus" size={13} />
            </Button>
          </div>
        </div>
      ) : null}

      {askOpen ? (
        <div className={styles.capsulePopover} role="dialog" aria-label={t('canvas.askAi')}>
          <div className={styles.popoverHeader}>
            <span className={styles.popoverTitle}>{t('canvas.askAi')}</span>
            <button
              type="button"
              className={styles.artboardActionBtn}
              aria-label={t('common.close')}
              onClick={() => setAskOpen(false)}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
          <div className={styles.askContextChip} title={contextLabel}>
            <Icon name="artboard" size={12} />
            <span>{contextLabel}</span>
          </div>
          <textarea
            className={styles.askTextarea}
            autoFocus
            placeholder={t('canvas.askAiPlaceholder')}
            value={askText}
            onChange={(e) => setAskText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSendAsk();
              }
            }}
          />
          <div className={styles.popoverFooter}>
            <Button size="sm" variant="ghost" onClick={() => setAskOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" onClick={handleSendAsk}>
              <Icon name="sparkles" size={13} />
              <span>{t('canvas.sendToChat')}</span>
            </Button>
          </div>
        </div>
      ) : null}

      <div className={styles.capsuleBar} role="toolbar" aria-label={t('canvas.toolbarLabel')}>
        <button
          type="button"
          className={`${styles.capsuleToolBtn} ${activeTool === 'select' ? styles.capsuleToolBtnActive : ''}`}
          title={t('canvas.toolSelect')}
          aria-label={t('canvas.toolSelect')}
          aria-pressed={activeTool === 'select'}
          onClick={() => toolClick('select')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 3l14 9-7 1.5L9 21 5 3z" />
          </svg>
        </button>

        {viewMode === 'canvas' ? (
          <button
            type="button"
            className={`${styles.capsuleToolBtn} ${activeTool === 'hand' ? styles.capsuleToolBtnActive : ''}`}
            title={t('canvas.toolPan')}
            aria-label={t('canvas.toolPan')}
            aria-pressed={activeTool === 'hand'}
            onClick={() => toolClick('hand')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 11V6a2 2 0 0 0-4 0v4" />
              <path d="M14 10V4a2 2 0 0 0-4 0v6" />
              <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
              <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />
            </svg>
          </button>
        ) : null}

        <button
          type="button"
          className={`${styles.capsuleToolBtn} ${activeTool === 'comment' ? styles.capsuleToolBtnActive : ''}`}
          title={t('canvas.toolComment')}
          aria-label={t('canvas.toolComment')}
          aria-pressed={activeTool === 'comment'}
          onClick={() => toolClick('comment')}
        >
          <Icon name="comment" size={15} />
        </button>

        <button
          type="button"
          className={`${styles.capsuleToolBtn} ${activeTool === 'text' ? styles.capsuleToolBtnActive : ''}`}
          title={t('canvas.toolText')}
          aria-label={t('canvas.toolText')}
          aria-pressed={activeTool === 'text'}
          onClick={() => toolClick('text')}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 7V4h16v3" />
            <path d="M9 20h6" />
            <path d="M12 4v16" />
          </svg>
        </button>

        {!readOnly ? (
          <button
            type="button"
            className={`${styles.capsuleToolBtn} ${presetOpen ? styles.capsuleToolBtnActive : ''}`}
            title={t('canvas.addArtboard')}
            aria-label={t('canvas.addArtboard')}
            aria-pressed={presetOpen}
            onClick={() => toolClick('artboard')}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="4" y1="9" x2="20" y2="9" />
              <line x1="4" y1="15" x2="20" y2="15" />
              <line x1="10" y1="3" x2="8" y2="21" />
              <line x1="16" y1="3" x2="14" y2="21" />
            </svg>
          </button>
        ) : null}

        {viewMode === 'canvas' ? (
          <>
            <button
              type="button"
              className={`${styles.capsuleToolBtn} ${activeTool === 'draw' ? styles.capsuleToolBtnActive : ''}`}
              title={t('canvas.toolDraw')}
              aria-label={t('canvas.toolDraw')}
              aria-pressed={activeTool === 'draw'}
              onClick={() => toolClick('draw')}
            >
              <Icon name="pencil" size={15} />
            </button>
            <button
              type="button"
              className={`${styles.capsuleToolBtn} ${activeTool === 'rect' ? styles.capsuleToolBtnActive : ''}`}
              title={t('canvas.toolRect')}
              aria-label={t('canvas.toolRect')}
              aria-pressed={activeTool === 'rect'}
              onClick={() => toolClick('rect')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="4" y="4" width="16" height="16" rx="2" />
              </svg>
            </button>
            <button
              type="button"
              className={`${styles.capsuleToolBtn} ${activeTool === 'ellipse' ? styles.capsuleToolBtnActive : ''}`}
              title={t('canvas.toolEllipse')}
              aria-label={t('canvas.toolEllipse')}
              aria-pressed={activeTool === 'ellipse'}
              onClick={() => toolClick('ellipse')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="8.5" />
              </svg>
            </button>
            {annotationCount > 0 ? (
              <button
                type="button"
                className={styles.capsuleToolBtn}
                title={t('canvas.clearAnnotations')}
                aria-label={t('canvas.clearAnnotations')}
                onClick={onClearAnnotations}
              >
                <Icon name="trash" size={14} />
              </button>
            ) : null}
          </>
        ) : null}

        <span className={styles.capsuleDivider} aria-hidden="true" />

        <Button
          variant="primary"
          className={styles.askAiBtn}
          data-testid="canvas-ask-ai-btn"
          onClick={() => {
            setPresetOpen(false);
            setAskOpen((v) => !v);
          }}
        >
          <Icon name="sparkles" size={14} />
          <span>{t('canvas.askAi')}</span>
          {contextBadgeCount > 0 ? (
            <span className={styles.askBadge}>{contextBadgeCount}</span>
          ) : null}
        </Button>
      </div>
    </div>
  );
}
