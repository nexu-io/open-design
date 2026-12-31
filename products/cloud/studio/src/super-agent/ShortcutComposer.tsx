import { IconButton } from 'open-design-ui/icon-button';
import { useEffect, useRef, useState } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { ProductKitPanel } from './ProductKitPanel';
import {
  RemakeInputs, RemakeModelPicker, autoMaterialPrompt, prepareRemake, remakePrompt, remakeSamples,
} from './RemakeInputs';
import { uploadSuperAgentFile } from './superAgentClient';

export type ShortcutSend = (
  prompt: string,
  prepare: (chatId?: string) => Promise<{ attachments: SuperAgentResourceAttachment[]; instructions?: string }>,
  signal: AbortSignal,
) => Promise<boolean>;

type Props = {
  panel: 'remake' | 'kit';
  onSend: ShortcutSend;
  onClose: () => void;
};

export default function ShortcutComposer({ panel, onSend, onClose }: Props) {
  useEffect(() => {
    const editor = document.querySelector<HTMLElement>('.om-sa-home > .om-product-kit');
    editor?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  if (panel === 'kit') {
    return <ProductKitPanel onClose={onClose} onSend={(prompt, file, signal) => onSend(prompt, async chatId => ({
      attachments: [await uploadSuperAgentFile(file, undefined, { chatId, signal })],
    }), signal)} />;
  }
  return <RemakePanel onClose={onClose} onSend={onSend} />;
}

function RemakePanel({ onSend, onClose }: Omit<Props, 'panel'>) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(remakeSamples);
  const [brief, setBrief] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const prompt = brief ?? (draft.material ? remakePrompt : autoMaterialPrompt);
  const ready = !!draft.reference && !!prompt.trim();
  async function submit() {
    if (!ready || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setError('');
    try {
      const ok = await onSend(prompt, async chatId => {
        const result = await prepareRemake(draft, controller.signal, chatId);
        return { ...result, instructions: result.instructions + '\n视频模型：' + (draft.model ?? 'Seedance 2.6') };
      }, controller.signal);
      if (ok) onClose();
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t('Upload failed'));
    } finally {
      request.current = null;
      setSending(false);
    }
  }
  return (
    <section className="om-product-kit" aria-label={t('Video remake')} data-composer-source>
      <header>
        <RemixIcon name="clapperboard-line" size={18} />{t('Video remake')}
        <IconButton variant="plain" type="button" aria-label={t('Close')} onClick={onClose}
          icon={<RemixIcon name="close-line" size={20} />} />
      </header>
      <div className="remake-row">
        <RemakeInputs draft={draft} update={setDraft} disabled={sending} />
        <div className="kit-editor">
          <textarea value={prompt} onChange={e => setBrief(e.target.value)} disabled={sending}
            aria-label={t('Video remake')} />
          <div className="remake-actions">
            <RemakeModelPicker draft={draft} onChange={setDraft} disabled={sending} />
            <IconButton variant="plain" type="button" className="om-sa-send-btn" aria-label={t('Send')}
              data-ready={ready || undefined} disabled={!ready || sending} onClick={submit}
              icon={<RemixIcon name={sending ? 'loader-4-line' : 'arrow-right-line'} size={18} />} />
          </div>
        </div>
      </div>
      {error && <div role="alert">{error}</div>}
    </section>
  );
}
