import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiLoader4Line } from 'open-design-ui/icons';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { AgentCanvasEditor as Editor, AgentCanvasLayout } from '../../../shared/agent-canvas';
import { buildTvCanvasArtifactUrl } from '../../../shared/tv-studio-host';
import type { SuperAgentChat, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from '../motion/AccountSettings';
import { editorMedia, openCanvasEditor } from './agentCanvasProject';
import type { CanvasFocusProps } from './canvasSession';
import { TvCanvasArtifactView } from './TvCanvasArtifactView';
import './agentCanvas.css';

type Props = CanvasFocusProps & {
  chat: SuperAgentChat;
  layout: AgentCanvasLayout;
  owner: string;
  active: boolean;
  onSave: (layout: AgentCanvasLayout) => Promise<void>;
  onAttach: (items: SuperAgentResourceAttachment[]) => void;
  onFocusComposer: (prompt?: string) => void;
};

export default function AgentCanvasEditor({ owner, active, chat, layout, onSave, onAttach, onFocusComposer, focus, onFocusResult }: Props) {
  const { t } = useI18n();
  const { account } = useAccountSummary();
  const workspace = account?.activeWorkspace;
  const workspaceId = workspace?.externalWorkspaceId ?? workspace?.id;
  const readOnly = workspace?.effectiveWriteAccess === 'read_only';
  const [created, setCreated] = useState<Editor>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const editor = layout.editor ?? created;
  const latest = useRef({ chat, layout, onSave });
  latest.current = { chat, layout, onSave };
  useEffect(() => {
    if (editor || !active || !workspaceId || readOnly || account?.state !== 'signed-in') return;
    let current = true;
    setFailed(false);
    const source = latest.current;
    void openCanvasEditor(owner, source.chat, workspaceId, source.layout, source.onSave).then(
      result => { if (current) setCreated(result); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [editor, owner, active, workspaceId, readOnly, account?.state, attempt]);
  const { media, references, pending, keyForArtifact } = useMemo(() => editorMedia(chat, layout), [chat, layout]);

  if (!editor || !workspaceId || editor.workspaceId !== workspaceId) {
    const unavailable = (editor && workspaceId && editor.workspaceId !== workspaceId)
      || (account?.state === 'signed-in' && !workspaceId) || account?.state === 'signed-out';
    return <div className="om-agent-canvas-empty" role="status">
      {readOnly ? t('Read-only workspace — you can ask Super Agent questions, but edits are disabled.')
        : unavailable ? t('Preview unavailable')
        : failed ? <>{t('Preview unavailable')}<Button size="sm" onClick={() => setAttempt(n => n + 1)}>{t('Retry')}</Button></>
        : <RiLoader4Line className="om-agent-spinner" size={22} aria-label={t('Loading…')} />}
    </div>;
  }

  return <>
    <TvCanvasArtifactView
      active={active}
      url={buildTvCanvasArtifactUrl(editor.projectId, editor.canvasId, workspaceId)}
      title={t('Canvas')} reloadKey={attempt} workspaceId={workspaceId}
      agentMedia={readOnly ? [] : media}
      agentFocus={focus && { key: keyForArtifact(focus.artifactId) ?? '', nonce: focus.nonce }}
      onAgentFocusResult={onFocusResult}
      onRetryCanvas={() => setAttempt(n => n + 1)}
      onAgentAttach={(items, automatic) => {
        const attachments: SuperAgentResourceAttachment[] = [];
        for (const item of items) {
          if (!item || typeof item.key !== 'string') continue;
          const original = references.get(item.key);
          if (original) {
            attachments.push(original);
            continue;
          }
          const { assetId, modality, versionId, title } = item;
          if (typeof assetId !== 'string' || !assetId || typeof title !== 'string'
            || (versionId !== undefined && typeof versionId !== 'string')
            || (modality !== 'video' && modality !== 'image' && modality !== 'audio')) continue;
          attachments.push({ kind: 'asset', id: assetId, title, versionId, modality,
            previewUrl: versionId ? assetMediaUrl(assetId, versionId) : undefined });
        }
        if (attachments.length) {
          onAttach(attachments);
          if (!automatic) onFocusComposer();
        }
      }}
      onAttachTvContext={item => onAttach([item])}
      onFocusComposer={onFocusComposer}
    />
    {pending && <div role="status" className="om-agent-canvas-generating">
      <RiLoader4Line className="om-agent-spinner" size={16} />{t('Generating media assets…')}
    </div>}
  </>;
}
