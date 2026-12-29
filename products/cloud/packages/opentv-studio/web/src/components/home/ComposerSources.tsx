import { Tooltip } from '@base-ui/react/tooltip';
import RiAddLine from 'open-design-ui/icons/add-line';
import type { ComposerAttachmentItem } from '../common/ComposerAttachmentTray';
import { getFileVisualKind } from '../../utils/composerFiles';
import { LazyStyle } from '../common/LazyStyle';
import stackCss from './composer-media.css?inline';
import { use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiImageAddLine from 'open-design-ui/icons/image-add-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import RiFolderOpenLine from 'open-design-ui/icons/folder-open-line';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import { api } from '../../api/client';
import { PortalContainer } from '../../productRoot';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

// Keep the click point attached to the button when the composer scrolls.
function pointerAnchor(event: Event, trigger?: Element) {
  if (!trigger || !(event instanceof MouseEvent) || !event.detail) return undefined;
  const rect = trigger.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return {
    contextElement: trigger,
    getBoundingClientRect() {
      const { left, top } = trigger.getBoundingClientRect();
      return new DOMRect(left + x, top + y, 0, 0);
    },
  };
}

function MediaArtwork({ item, preview = false }: { item: ComposerAttachmentItem; preview?: boolean }) {
  return getFileVisualKind(item.name, item.mimeType) === 'video'
    ? <video src={item.previewUrl} playsInline muted preload="metadata" loop={preview} autoPlay={preview} />
    : <img src={item.previewUrl} alt="" />;
}

export function ComposerSources({ busy, add, script, items: all, remove }: {
  busy: boolean;
  add: (files: File[]) => void;
  script?: ComposerAttachmentItem;
  items: ComposerAttachmentItem[];
  remove: (id: string) => void;
}) {
  const { home: t, app } = useI18n();
  const portal = use(PortalContainer);
  const [panel, setPanel] = useState<'media' | 'script' | null>(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<ReturnType<typeof pointerAnchor>>();
  const mediaInput = useRef<HTMLInputElement>(null);
  const scriptInput = useRef<HTMLInputElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const [settled, setSettled] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedAtMenuOpen, setExpandedAtMenuOpen] = useState<boolean | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const open = (expandedAtMenuOpen ?? expanded) && all.length > 0;
  useLayoutEffect(() => {
    if (!open) {
      setSettled(false);
      return;
    }
    // Wait for the actual spread, including interrupted transitions. With
    // reduced motion there is nothing to wait for. Ignore looping media icons.
    const transitions = tray.current?.getAnimations?.({ subtree: true })
      .filter(animation => animation instanceof CSSTransition) ?? [];
    if (!transitions.length) {
      setSettled(true);
      return;
    }
    let active = true;
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (active) setSettled(true);
    });
    return () => { active = false; };
  }, [open]);
  const visible = open ? all : all.slice(-3);
  const assets = useAppStore(s => s.allAssets);
  const refresh = useAppStore(s => s.refreshAllAssets);
  const media = assets.filter(a => a.kind === 'image' || a.kind === 'video');
  const [selected, setSelected] = useState<typeof media>([]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function close() {
    request.current?.abort();
    setPanel(null);
    setSelected([]);
    setError(false);
    setLoading(false);
  }
  function attach(files: File[]) {
    close();
    add(files);
  }
  return (
    <>
      <div className="otv-source-actions">
        <LazyStyle id="otv-composer-media" css={stackCss} />
        <div className="otv-script-slot">
          <Button variant="plain" type="button" disabled={busy} className="otv-source-tile"
            title={script?.name} aria-label={script ? t.replaceScript : t.addScript}
            onClick={() => setPanel('script')}>
            <RiFileTextLine size={19} aria-hidden="true" />
            <span>{script?.name ?? t.addScript}</span>
            {script?.detail && <small>{script.detail}</small>}
          </Button>
          {script && <Button type="button" variant="plain" className="otv-script-remove"
            disabled={busy} aria-label={app.delete + ' ' + script.name}
            onClick={() => remove(script.id)}><RiCloseLine size={13} /></Button>}
        </div>
        <div ref={tray} className="otv-media-stack" data-open={open || undefined} data-has-items={all.length > 0 || undefined}
          onPointerLeave={event => {
            if (event.pointerType === 'mouse' && !event.currentTarget.querySelector(':focus-visible')) setExpanded(false);
          }}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') setExpanded(false);
          }}
        >
          {all.length > 0 && (
            <div className="otv-media-stack-list">
              {visible.map(item => (
                <div className="otv-media-stack-item" key={item.id}>
                  <Tooltip.Root disableHoverablePopup disabled={expandedAtMenuOpen !== null || panel !== null}
                    open={open && settled && previewId === item.id}
                    onOpenChange={next => {
                      if (next) setExpanded(true);
                      setPreviewId(current => next ? item.id : current === item.id ? null : current);
                    }}>
                    {/* Passing over a thumbnail on the way to the corner add button should not move it. */}
                    <Tooltip.Trigger delay={open ? 0 : 120} render={
                      <Button type="button" variant="plain" className="otv-media-stack-thumb"
                        aria-label={item.name}
                        onClick={() => {
                          if (!open) setExpanded(true);
                          else setPreviewId(item.id);
                        }}><MediaArtwork item={item} /></Button>
                    } />
                    {open && settled && (
                      <Tooltip.Portal container={portal}>
                        <Tooltip.Positioner side="top" sideOffset={20} collisionPadding={8} className="otv-od-positioner">
                          <Tooltip.Popup className="otv-media-stack-preview">
                            <MediaArtwork item={item} preview />
                            <span>{item.name} {item.detail}</span>
                          </Tooltip.Popup>
                        </Tooltip.Positioner>
                      </Tooltip.Portal>
                    )}
                  </Tooltip.Root>
                  {open && (
                    <Button type="button" variant="plain" className="otv-media-stack-remove"
                      aria-label={app.delete + ' ' + item.name}
                      disabled={busy}
                      onClick={() => remove(item.id)}><RiCloseLine size={13} /></Button>
                  )}
                </div>
              ))}
            </div>
          )}
          <Dropdown modal={false} onOpenChange={(open, { event, trigger }) => {
            setExpandedAtMenuOpen(open ? expanded : null);
            if (open) setMenuAnchor(pointerAnchor(event, trigger));
          }}>
            <DropdownTrigger render={all.length ? (
              <Button type="button" variant="plain" className="otv-media-stack-add" disabled={busy}
                aria-label={t.addMedia}><RiAddLine size={19} /></Button>
            ) :
              <Button variant="plain" type="button" disabled={busy} className="otv-source-tile">
                <RiImageAddLine size={19} aria-hidden="true" />
                <span>{t.addMedia}</span>
              </Button>
            } />
            <DropdownContent container={portal} placement="bottom-start" positionerClassName="otv-od-positioner"
              aria-label={t.addMedia} anchor={menuAnchor} sideOffset={menuAnchor ? 0 : undefined}>
              <DropdownItem icon={<RiUpload2Line size={16} />} onClick={() => mediaInput.current?.click()}>
                {t.localMedia}
              </DropdownItem>
              <DropdownItem icon={<RiFolderOpenLine size={16} />} onClick={() => {
                setPanel('media');
                void refresh();
              }}>
                {t.pickAsset}
              </DropdownItem>
            </DropdownContent>
          </Dropdown>
        </div>
        <input hidden ref={mediaInput} type="file" multiple
          accept=".png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.mp4,.mov,.webm,.m4v,.mkv"
          onChange={event => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length) add(files);
          }} />
      </div>
      <Modal
        open={!!panel}
        size="lg"
        title={panel === 'media' ? t.pickAsset : t.addScript}
        labels={{ close: app.close }}
        footer={null}
        className="otv-source-modal"
        onOpenChange={open => { if (!open) close(); }}
      >
        <div className="otv-source-body">
          {panel === 'script' ? (
            <>
              <input hidden ref={scriptInput} type="file" accept=".txt,.md,.markdown,.fountain"
                onChange={event => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = '';
                  if (files.length) attach(files);
                }} />
              <Button type="button" variant="secondary" onClick={() => scriptInput.current?.click()}>
                <RiUpload2Line size={16} />{t.localScript}
              </Button>
              <textarea rows={7} aria-label={t.pasteScript} placeholder={t.pasteScript}
                value={text} onChange={e => setText(e.target.value)} />
              <Button type="button" variant="primary" disabled={!text.trim()} onClick={() => {
                attach([new File([text.trim()], t.scriptFilename, { type: 'text/plain' })]);
                setText('');
              }}>{t.addScript}</Button>
            </>
          ) : (
            <>
              {error && <span role="alert">{t.assetReadError}</span>}
              {!media.length && <span>{t.noMedia}</span>}
              <div className="otv-source-assets" aria-busy={loading}>
                {media.map(asset => {
                  const src = api.getAssetFileUrl(asset.projectId, asset);
                  return <Button key={asset.projectId + ':' + asset.relativePath} type="button" variant="plain"
                    disabled={loading} title={asset.name} aria-pressed={selected.includes(asset)}
                    onClick={() => setSelected(prev => prev.includes(asset)
                      ? prev.filter(item => item !== asset) : [...prev, asset])}>
                    {asset.kind === 'image' ? <img src={src || undefined} loading="lazy" alt="" /> :
                      <video src={src || undefined} muted playsInline preload="none" />}
                    <span>{asset.name}</span>
                  </Button>;
                })}
              </div>
              {!!media.length && <Button type="button" variant="primary" disabled={!selected.length || loading}
                onClick={async () => {
                  const controller = new AbortController();
                  request.current = controller;
                  setLoading(true);
                  setError(false);
                  try {
                    const files: File[] = [];
                    for (const asset of selected) {
                      controller.signal.throwIfAborted();
                      files.push(await api.readComposerAsset(asset, controller.signal));
                    }
                    if (!controller.signal.aborted) attach(files);
                  } catch {
                    if (!controller.signal.aborted) { setError(true); setLoading(false); }
                  }
                }}>{loading ? app.loading : app.confirm + ' (' + selected.length + ')'}</Button>}
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
