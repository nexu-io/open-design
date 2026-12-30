import { IconButton } from 'open-design-ui/icon-button';
import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState } from 'react';
import { Menu, MenuItem } from '../components/ui/Menu';
import { RemixIcon } from '../icons/RemixIcons';
import { KIT_CASES } from '../scenario/AdsHeroKitStage';
import { HERO_CHANNEL_OPTIONS, HERO_STYLE_OPTIONS } from '../scenario/adsHubOptions';
import './productKitPanel.css';

const channels: Record<string, [string, string, string]> = {
  'quick-hero': ['商品主视觉', '单张 3:4 商品主视觉海报', 'M4 2h16v20H4zM4 17l5-5 3 3 3-4 5 6M9 7h.1'],
  'all-channel': ['全渠道套组', '独立站、短视频、社媒和商品主图', 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],
  storefront: ['电商上架', '商品主图、详情页和卖点卡', 'M4 8h16l1 13H3L4 8ZM8 10V6a4 4 0 0 1 8 0v4'],
  'short-video': ['短视频投流', 'TikTok / 抖音竖屏短片和封面', 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2ZM10 9v6l5-3z'],
  'social-seed': ['社媒种草', '小红书 / Instagram 组图和文案', 'M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5ZM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 7h.1'],
  'launch-x': ['新品官宣', '品牌官网横幅和 X 发布配图', 'M3 10v5h5l12 5V4L8 10H3ZM8 10v5l2 6H6l-2-6'],
};
const sample = KIT_CASES.find(entry => entry.id === 'bo-h100');
const styles: Record<string, [string, string?]> = {
  auto: ['自动适配风格'],
  'bf-studio': ['影棚质感白底', sample?.srcImg],
  'bf-luxury': ['极简轻奢', sample?.pdpPoster],
  'bf-bold': ['高转化大促风'],
  'bf-lifestyle': ['场景种草氛围', sample?.feedImg],
};

function channelIcon(id: string) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={channels[id][2]} /></svg>;
}

export function ProductKitPanel({ onClose, onSend }: {
  onClose: () => void;
  onSend: (prompt: string, file: File, signal: AbortSignal) => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState<string>();
  const [ready, setReady] = useState(false);
  const [channel, setChannel] = useState('');
  const [style, setStyle] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!file) return;
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  useEffect(() => () => request.current?.abort(), []);

  async function submit() {
    if (!file || !ready || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setError('');
    const [target, formats] = channels[channel || 'all-channel'];
    const prompt = [
      '根据上传的商品图生成一套电商图片，保持商品外观与整套视觉风格一致。',
      '投放渠道：' + target + '（' + formats + '）。',
      '视觉风格：' + styles[style || 'auto'][0] + '。',
      notes.trim(),
    ].filter(Boolean).join('\n');
    try {
      if (await onSend(prompt, file, controller.signal)) onClose();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '上传失败，请重试');
    } finally {
      request.current = null;
      setSending(false);
    }
  }

  return (
    <section className="om-product-kit" aria-label="电商套图" data-composer-source>
      <header><RemixIcon name="image-line" size={18} />电商套图
        <Button variant="plain" type="button" aria-label="关闭电商套图" onClick={onClose}><RemixIcon name="close-line" size={20} /></Button>
      </header>
      <div className="kit-row">
        <input hidden type="file" accept="image/*" ref={input} aria-label="选择商品图片" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setReady(false);
          setError('');
          setFile(file);
        }} />
        <Button variant="plain" type="button" className="kit-tile" disabled={sending} onClick={() => input.current?.click()}>
          {file && url ? <img className="kit-photo" key={url} src={url} alt=""
            onLoad={() => setReady(true)} onError={() => { setFile(undefined); setUrl(undefined); setError('无法预览这张图片，请重新选择'); }} />
            : <span className="kit-add"><RemixIcon name="add-line" size={23} /></span>}
          {file ? '更换商品图' : '上传商品图'}
        </Button>
        <Menu align="start" aria-label="投放渠道" trigger={
          <Button variant="plain" type="button" disabled={sending} className="kit-tile">
            <span className="kit-art kit-apps" aria-hidden="true">
              {!channel || channel === 'all-channel' ? <><i>淘</i><i>♪</i><i>小红书</i></>
                : channel === 'storefront' ? <i>淘</i> : channelIcon(channel)}
            </span>
            <span>{channel ? channels[channel][0] : '投放渠道'}<RemixIcon name="arrow-down-s-line" size={14} /></span>
          </Button>
        }>
          {HERO_CHANNEL_OPTIONS.map(({id}) => <MenuItem key={id} icon={channelIcon(id)}
            shortcut={channel === id ? '✓' : undefined} onClick={() => setChannel(id)}>
            {channels[id][0]}
          </MenuItem>)}
        </Menu>
        <Menu align="start" aria-label="视觉风格" trigger={
          <Button variant="plain" type="button" disabled={sending} className="kit-tile">
            <span className="kit-art" aria-hidden="true">
              {[sample?.reelImg, styles[style]?.[1] || sample?.bannerImg, sample?.feedImg].map((src, i) =>
                <img key={i} src={src} alt="" />)}
            </span>
            <span>{style ? styles[style][0] : '视觉风格'}<RemixIcon name="arrow-down-s-line" size={14} /></span>
          </Button>
        }>
          {HERO_STYLE_OPTIONS.map(({id}) => <MenuItem key={id} shortcut={style === id ? '✓' : undefined}
            onClick={() => setStyle(id)}>{styles[id][0]}</MenuItem>)}
        </Menu>
        <div className="kit-editor">
          <textarea value={notes} disabled={sending} onChange={e => setNotes(e.target.value)}
            aria-label="补充商品卖点或画面要求" placeholder={'补充商品卖点或画面要求（选填）\n例如，突出降噪和佩戴舒适感，搭配通勤场景。'} />
          {error && <div role="alert">{error}</div>}
          <IconButton variant="plain" type="button" className="om-sa-send-btn" aria-label="发送"
            disabled={!ready || sending} onClick={submit}
            data-ready={ready || undefined} data-sending={sending || undefined}
            icon={<RemixIcon name={sending ? 'loader-4-line' : 'arrow-right-line'} size={18} />}
          />
        </div>
      </div>
    </section>
  );
}
