import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { agentModelRequest } from '@shared/agent-model-id';
import type { AgentSession, AgentTextTarget, CanvasNode, ModelDescriptor } from '@shared/types';
import { api } from '@/api/client';
import { useAppStore } from '@/store/useAppStore';
import { SelectDropdown } from '../common/SelectDropdown';

export function textServiceId(modelId: string) {
  return modelId.startsWith('opendesign:') ? 'opendesign-account' : agentModelRequest(modelId).providerId;
}

// A result from the previous provider or account must never enable confirmation.
export function useTextTarget(providerId?: string) {
  const providers = useAppStore(s => s.providers);
  const account = useAppStore(s => s.accountStatus);
  const [result, setResult] = useState<{
    providerId: string; providers: typeof providers; account: typeof account; target: AgentTextTarget | null;
  }>();
  useEffect(() => {
    if (!providerId) return;
    let seq = 0;
    const refresh = async () => {
      const request = ++seq;
      const target = await api.getTextTarget(providerId).catch(() => null);
      if (seq === request) setResult({ providerId, providers, account, target: target ?? null });
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      seq++;
      window.removeEventListener('focus', refresh);
    };
  }, [providerId, providers, account]);
  return result && result.providerId === providerId && result.providers === providers && result.account === account
    ? result.target : undefined;
}

export function TextTargetLabel({ target, isZh }: { target?: AgentTextTarget | null; isZh: boolean }) {
  return <span className="otv-text-target">{target
    ? <>{target.host} · {isZh ? '接入' : 'Endpoint'} {target.endpointId} · {isZh ? '账号' : 'Account'} {target.accountAlias}</>
    : (isZh ? '无法确认接收方' : 'Recipient unavailable')}</span>;
}

type TextModel = Pick<ModelDescriptor, 'id' | 'displayName'> & Partial<ModelDescriptor>;
interface Props {
  session: AgentSession;
  canvasId: string;
  models: TextModel[];
  isZh: boolean;
  nodes: CanvasNode[];
  draft: NonNullable<AgentSession['localDraft']>;
  setInput: (input: string) => void;
  switchTo?: string;
  onSwitch: (id?: string) => void;
  paused: boolean;
  onReturn?: () => void;
}

export function TextService(props: Props) {
  const { session, canvasId, models, isZh, draft, switchTo, onSwitch, paused } = props;
  const create = useAppStore(s => s.createSession);
  const update = useAppStore(s => s.updateAgentSession);
  const start = useAppStore(s => s.startAgentTurn);
  const stop = useAppStore(s => s.stopAgentSession);
  const toast = useAppStore(s => s.pushToast);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [quote, setQuote] = useState<{ id: string; text: string }>();
  const [preview, setPreview] = useState(false);
  const switching = switchTo !== undefined;
  const candidate = models.find(m => m.id === switchTo);
  const target = useTextTarget(candidate && textServiceId(candidate.id));
  const running = session.state === 'running' || session.state === 'waiting';
  const content = draft.content.trim();
  // Keep the original draft even when the user cancels the switch and quits.
  const saveDraft = useRef<Promise<AgentSession | null> | undefined>(undefined);
  useEffect(() => {
    if (!switching && !paused) {
      saveDraft.current = undefined;
      return;
    }
    if (!running && !saveDraft.current && (content || draft.mentions?.length || draft.attachments?.length)) {
      saveDraft.current = update(session.projectId, session.id, { localDraft: draft });
    }
  }, [session.projectId, session.id, update, content, draft, switching, paused, running]);
  const references = props.nodes.flatMap(node => {
    const text = (node.data.outputText || node.data.dialogueText || node.data.prompt || '').trim();
    return text ? [{ id: node.id, label: node.data.label, text }] : [];
  });
  async function commit() {
    if (pending.current || running) return;
    pending.current = true;
    setBusy(true);
    try {
      if (switching) {
        if (!target || !candidate) return;
        if (saveDraft.current && !await saveDraft.current) {
          saveDraft.current = undefined;
          return;
        }
        await create(session.projectId, {
          canvasId, agentId: 'opentv-native', modelId: candidate.id, mode: 'plan',
          textOnlyTarget: target.id, returnSessionId: session.id,
          title: isZh ? '仅文字对话' : 'Text-only chat',
        });
        onSwitch();
      } else if (preview && !paused && content) {
        const sent = await start(session.projectId, session.id, {
          canvasId, content, singleReference: quote?.text,
        });
        if (sent) {
          props.setInput('');
          setQuote(undefined);
          setPreview(false);
        }
      }
    } catch {
      toast(isZh ? '无法确认接收方，请重新选择服务。' : 'Check the recipient and select a service again.', 'error');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (switching) {
    return <section className="otv-agent-composer otv-text-service">
      <strong>{isZh ? '换服务，打开空白对话' : 'Switch services in a blank chat'}</strong>
      <div>{isZh ? '原服务' : 'Previous'} · <TextTargetLabel target={session.textTarget} isZh={isZh} /></div>
      <SelectDropdown value={candidate?.id ?? ''} onValueChange={onSwitch} disabled={busy}
        placeholder={isZh ? '选择文字模型' : 'Select a text model'} ariaLabel={isZh ? '新服务和模型' : 'New service and model'}
        options={models.filter(m => textServiceId(m.id)).map(m => ({ value: m.id, label: m.displayName }))} />
      <div>{isZh ? '新服务' : 'New'} · <TextTargetLabel target={target} isZh={isZh} /></div>
      <p>{isZh ? '草稿、历史和附件留在原对话。新对话只发文字，不会自动发送。'
        : 'Your draft, history and files stay here. The new chat is text only. Nothing is sent when you switch.'}</p>
      <div className="otv-text-actions">
        <Button variant="plain" disabled={busy} onClick={() => onSwitch()}>{isZh ? '取消' : 'Cancel'}</Button>
        <Button disabled={!target || busy || running} onClick={() => void commit()}>
          {isZh ? '打开空白对话' : 'Open blank chat'}
        </Button>
      </div>
    </section>;
  }
  return <section className="otv-agent-composer otv-text-service">
    <strong>{paused ? (isZh ? '服务或账号已变化，发送已暂停' : 'Service or account changed. Sending paused.')
      : preview ? (isZh ? '发送预览' : 'Review message') : (isZh ? '仅文字对话' : 'Text-only chat')}</strong>
    <div>{models.find(m => m.id === session.modelId)?.displayName} · <TextTargetLabel target={session.textTarget} isZh={isZh} /></div>
    {paused ? <>
      {content && <div>{isZh ? '原草稿' : 'Original draft'}<pre>{content}</pre></div>}
      <p>{isZh ? '原草稿和引用保留在此。重新选择服务后，从空白对话开始。'
      : 'Your draft and references stay here. Select a service to start a blank chat.'}</p></>
      : preview ? <>
        <div>{isZh ? '本次正文' : 'Message'}<pre>{content}</pre></div>
        <div>{isZh ? '仅本条引用' : 'One-time reference'}<pre>{quote?.text || (isZh ? '无' : 'None')}</pre></div>
        <p>{isZh ? '会附上本对话最近的文字，最多 16 条。引用及对应回复不会在下次发送。外部服务可能按其政策留存收到的内容。'
          : 'Includes up to 16 recent messages in this chat. The quote and its reply are excluded from later turns. The service may retain content under its policy.'}</p>
      </> : <>
        <textarea rows={3} value={draft.content} disabled={busy} onChange={e => props.setInput(e.target.value)}
          placeholder={isZh ? '输入文字，不会自动附带画布或文件' : 'Type here. Canvas and files stay private.'}
          aria-label={isZh ? '本次正文' : 'Message'} />
        {references.length > 0 && <SelectDropdown size="xs" value={quote?.id ?? ''} disabled={busy}
          ariaLabel={isZh ? '仅本条引用' : 'One-time reference'}
          options={[{ value: '', label: isZh ? '不引用画布文字' : 'No canvas quote' },
            ...references.map(ref => ({ value: ref.id, label: ref.label, disabled: ref.text.length > 8000 }))]}
          onValueChange={id => setQuote(references.find(ref => ref.id === id))} />}
      </>}
    <div className="otv-text-actions">
      {!preview && props.onReturn && <Button variant="plain" disabled={busy} onClick={props.onReturn}>
        {isZh ? '返回原对话' : 'Back to original'}
      </Button>}
      {preview && !paused ? <Button variant="plain" disabled={busy} onClick={() => setPreview(false)}>
        {isZh ? '返回编辑' : 'Edit'}
      </Button> : <Button variant="plain" disabled={busy || running} onClick={() => onSwitch(session.modelId)}>
        {isZh ? '重选服务' : 'Select service'}
      </Button>}
      {running ? <Button onClick={() => void stop(session.projectId, session.id)}>{isZh ? '停止' : 'Stop'}</Button>
        : !paused && <Button disabled={busy || !content} onClick={() => preview ? void commit() : setPreview(true)}>
          {preview ? (isZh ? '确认发送' : 'Send message') : (isZh ? '预览发送' : 'Review')}
        </Button>}
    </div>
  </section>;
}
