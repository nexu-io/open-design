import { Suspense, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { SuperAgentResourceAttachment as Attachment } from '../../../shared/super-agent';
import { Menu, MenuItem } from '../components/ui/Menu';
import { RemixIcon } from '../icons/RemixIcons';
import { assetAttachments } from './composerCatalog';
import { AssetPicker, pointerAnchor } from './MotionMediaPicker';
import { uploadSuperAgentFile } from './superAgentClient';
import demoVideo from './art/home-seedance-2-6.mp4?no-inline';
import demoPhoto from './art/home-seedance-2-6.webp';

type Source = { kind: 'sample'; src: string; name: string } | { kind: 'file'; file: File }
  | { kind: 'asset'; item: Attachment } | { kind: 'link'; url: string };
const videoModels = ['Seedance 2.6', 'Seedance 2.5', 'HappyWan'] as const;
export type RemakeDraft = { reference?: Source; material?: Source; model?: typeof videoModels[number] };

export function RemakeModelPicker({ draft, onChange, disabled }: {
  draft: RemakeDraft; onChange: (draft: RemakeDraft) => void; disabled: boolean;
}) {
  const selected = draft.model ?? videoModels[0];
  return <Menu align="end" aria-label="复刻视频模型" trigger={
    <Button type="button" variant="plain" className="remake-model" disabled={disabled}>
      {selected === 'HappyWan' ? <RemixIcon name="film-line" size={15} /> : (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M1 1l3 1v12l-3 1zM6 5l2 1v4l-2 1zM9 4l2-1v10l-2-1zM13 2l3-1v14l-3-1z" />
        </svg>
      )}
      {selected}<RemixIcon name="arrow-down-s-line" size={14} />
    </Button>
  }>
    {videoModels.map(model => <MenuItem key={model} shortcut={selected === model ? '✓' : undefined}
      onClick={() => onChange({ ...draft, model })}>{model}</MenuItem>)}
  </Menu>;
}
export const remakePrompt = '参考视频的分镜和节奏，用我的素材制作一条同款视频。';
export const autoMaterialPrompt = '参考视频的分镜和节奏，自动补充素材，制作一条同款视频。';
export const remakeSamples: RemakeDraft = {
  reference: { kind: 'sample', src: demoVideo, name: '参考视频.mp4' },
  material: { kind: 'sample', src: demoPhoto, name: '示例素材.webp' },
};

export async function prepareRemake(draft: RemakeDraft, signal: AbortSignal, chatId?: string) {
  const attachments: Attachment[] = [];
  async function resolve(source: Source) {
    if (source.kind === 'link') return source.url;
    let item: Attachment;
    if (source.kind === 'asset') item = source.item;
    else {
      let file: File;
      if (source.kind === 'file') file = source.file;
      else {
        const response = await fetch(source.src, { signal });
        if (!response.ok) throw new Error('示例加载失败，请重试');
        const blob = await response.blob();
        file = new File([blob], source.name, { type: blob.type });
      }
      item = await uploadSuperAgentFile(file, undefined, { signal, chatId });
    }
    attachments.push(item);
    return '附件 ' + attachments.length;
  }
  if (!draft.reference) throw new Error('请先添加参考视频');
  const reference = await resolve(draft.reference);
  const material = draft.material ? await resolve(draft.material) : '未提供，请根据参考视频自动补充所需素材';
  return { attachments, instructions: '复刻参考视频：' + reference + '\n我的素材：' + material };
}

function Slot({ reference, value, disabled, onChange }: {
  reference: boolean; value?: Source; disabled: boolean; onChange: (next?: Source) => void;
}) {
  const label = reference ? '参考视频' : '我的素材';
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const [anchor, setAnchor] = useState<ReturnType<typeof pointerAnchor>>();
  const [library, setLibrary] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [local, setLocal] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (value?.kind !== 'file') return;
    const url = URL.createObjectURL(value.file);
    setLocal(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  const src = value?.kind === 'file' ? local : value?.kind === 'sample' ? value.src
    : value?.kind === 'asset' ? value.item.previewUrl : undefined;
  const video = reference || (value?.kind === 'file' && value.file.type.startsWith('video/'))
    || (value?.kind === 'asset' && value.item.kind === 'asset' && value.item.modality === 'video');
  const valid = (type: string) => type === 'video' || (!reference && type === 'image');
  const choose = (next?: Source) => { setError(''); onChange(next); };
  const confirmLink = () => {
    const field = linkInput.current;
    if (!field?.reportValidity()) return;
    const url = URL.parse(field.value);
    if (!url || !['http:', 'https:'].includes(url.protocol)) {
      field.setCustomValidity('请输入 HTTP 或 HTTPS 链接');
      field.reportValidity();
      return;
    }
    choose({ kind: 'link', url: url.href });
    dialog.current?.close();
  };
  return <div className="om-sa-motion-media-item remake-slot"
    onMouseLeave={() => setHover(false)}>
    <Menu modal={false} aria-label={label} className="om-menu-panel min-w-48" anchor={anchor}
      sideOffset={anchor ? 0 : undefined} onOpenChange={(open, { event, trigger }) => {
        setMenuOpen(open);
        setHover(false);
        if (open) setAnchor(pointerAnchor(event, trigger));
      }}
      trigger={<Button type="button" variant="plain" disabled={disabled} aria-label={label}
        title={value?.kind === 'link' ? value.url : undefined}
        onMouseEnter={() => setHover(true)}
        className={value ? 'om-sa-motion-media-thumb' : 'om-sa-motion-media-add om-sa-motion-media-labeled'}>
        {src && (video ? <video muted playsInline loop preload="metadata" src={src} poster={value?.kind === 'sample' ? demoPhoto : undefined}
          aria-label={label}
          onMouseEnter={e => void e.currentTarget.play().catch(() => {})}
          onMouseLeave={e => e.currentTarget.pause()} /> : <img src={src} alt="" />)}
        {!src && <RemixIcon name={value?.kind === 'link' ? 'link' : reference ? 'clapperboard-line' : 'image-line'} size={21} />}
        {video && src && <i aria-hidden="true">▶</i>}
        {value?.kind === 'sample' && <small>示例</small>}
        <span className={src ? 'remake-caption' : undefined}>{label}</span>
        {!reference && !value && <small>选填</small>}
      </Button>}>
      <MenuItem icon={<RemixIcon name="upload-2-line" size={16} />} onClick={() => input.current?.click()}>上传文件</MenuItem>
      <MenuItem icon={<RemixIcon name="folder-open-line" size={16} />} onClick={() => setLibrary(true)}>从素材库添加</MenuItem>
      {reference && <MenuItem icon={<RemixIcon name="link" size={16} />} onClick={() => dialog.current?.showModal()}>粘贴视频链接</MenuItem>}
      {value?.kind !== 'sample' && <MenuItem onClick={() => choose(reference ? remakeSamples.reference : remakeSamples.material)}>使用示例</MenuItem>}
    </Menu>
    {hover && !menuOpen && !library && src && <div className="om-sa-motion-media-preview remake-preview" aria-hidden="true">
      {video ? <video src={src} muted autoPlay loop playsInline /> : <img src={src} alt="" />}
      <span>点击替换{label}</span>
    </div>}
    {value && <IconButton type="button" variant="plain" className="om-sa-motion-media-remove" disabled={disabled}
      aria-label={'移除' + label} icon={<RemixIcon name="close-line" size={13} />} onClick={() => choose()} />}
    <input hidden ref={input} type="file" accept={reference ? 'video/*' : 'image/*,video/*'} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (valid(file.type.split('/')[0])) choose({ kind: 'file', file });
      else setError(reference ? '请选择视频' : '请选择图片或视频');
    }} />
    {library && <Suspense fallback={null}><AssetPicker busy={disabled} onClose={() => setLibrary(false)}
      onPick={(ref, asset) => {
        setLibrary(false);
        if (!valid(asset.modality)) return setError(reference ? '请选择视频' : '请选择图片或视频');
        const [item] = assetAttachments([{ ...asset, currentVersionId: ref.versionId }]);
        if (item) choose({ kind: 'asset', item });
      }} /></Suspense>}
    {reference && <dialog ref={dialog} className="remake-link" aria-label="粘贴视频链接">
      <strong>粘贴视频链接</strong>
      <input ref={linkInput} key={value?.kind === 'link' ? value.url : ''} type="url" required placeholder="https://"
        aria-label="视频链接" defaultValue={value?.kind === 'link' ? value.url : ''}
        onChange={e => e.target.setCustomValidity('')}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); confirmLink(); }
        }} />
      <Button variant="plain" type="button" onClick={() => dialog.current?.close()}>取消</Button>
      <Button variant="plain" type="button" onClick={confirmLink}>确认</Button>
    </dialog>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

export function RemakeInputs({ draft, update, disabled }: {
  draft: RemakeDraft; update: (draft: RemakeDraft) => void; disabled: boolean;
}) {
  return <div className="om-sa-motion-media remake-inputs" data-open>
    <Slot reference disabled={disabled} value={draft.reference} onChange={reference => update({
      ...draft, reference, material: draft.material?.kind === 'sample' && reference?.kind !== 'sample' ? undefined : draft.material,
    })} />
    <Slot reference={false} disabled={disabled} value={draft.material} onChange={material => update({ ...draft, material })} />
  </div>;
}
