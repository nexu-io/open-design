import { useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import RiGitBranchLine from 'open-design-ui/icons/git-branch-line';
import RiUploadLine from 'open-design-ui/icons/upload-line';
import { parseScriptToStory } from '@shared/interactive-engine';
import type { StoryAspectRatio } from '@shared/interactive-types';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { useI18n } from '@/store/useI18n';
import { useAppStore } from '@/store/useAppStore';

export function RatioPicker({ value, onChange, label, disabled }: {
  value: StoryAspectRatio; onChange: (value: StoryAspectRatio) => void; label: string; disabled?: boolean;
}) {
  return <div className="otv-composer-seg" role="group" aria-label={label}>
    {(['9:16', '16:9'] as const).map(ratio => (
      <Button key={ratio} type="button" variant="plain" className="otv-composer-seg-btn" disabled={disabled}
        data-active={value === ratio || undefined} aria-pressed={value === ratio} onClick={() => onChange(ratio)}>{ratio}</Button>
    ))}
  </div>;
}

export function useScriptInput() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<'fileError' | 'scriptFileType' | 'scriptFileSize'>();
  const picker = (
    <input ref={fileInput} data-testid="interactive-script-file" type="file" hidden accept=".txt,.md,.markdown,text/plain,text/markdown"
      onChange={async event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        if (!/\.(txt|md|markdown)$/i.test(file.name) || (file.type && !/^text\/(plain|markdown|x-markdown)$/i.test(file.type))) {
          setError('scriptFileType');
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          setError('scriptFileSize');
          return;
        }
        setReading(true);
        setError(undefined);
        try {
          const content = await file.text();
          if (content.includes('\0')) { setError('scriptFileType'); return; }
          if (!content.trim()) { setError('fileError'); return; }
          setText(content);
          setTitle(file.name.replace(/\.[^.]+$/, ''));
        } catch {
          setError('fileError');
        } finally {
          setReading(false);
        }
      }} />
  );
  function update(value: string) {
    setText(value);
    if (!value.trim()) setTitle('');
    setError(undefined);
  }
  return { text, title, reading, error, picker, update, pick: () => fileInput.current?.click() };
}

export function ScriptImportDialog({ zh, busy, onClose, onImport }: {
  zh: boolean; busy: boolean; onClose: () => void;
  onImport: (scriptText: string, title: string | undefined, aspectRatio: StoryAspectRatio) => void;
}) {
  const { hub } = getInteractiveStudioCopy(zh);
  const t = useI18n();
  const { text, title, reading, error, picker, update, pick } = useScriptInput();
  const defaultRatio = useAppStore(state => state.defaultAspectRatio);
  const [ratio, setRatio] = useState<StoryAspectRatio>(defaultRatio === '16:9' ? '16:9' : '9:16');
  const body = text.trim();
  const name = (title || body.split('\n', 1)[0].replace(/^#+\s*/, '').trim().slice(0, 32)).slice(0, 256);
  const nodes = useMemo(() => body ? parseScriptToStory({
    projectId: '', title: name || hub.untitled, scriptText: body, aspectRatio: ratio,
  }).nodes : [], [body, name, hub.untitled, ratio]);
  const titles = new Map(nodes.map(node => [node.id, node.title]));
  const disabled = busy || reading;
  return (
    <Modal
      open
      size="lg"
      title={hub.importScript}
      confirmLoading={busy}
      labels={{ close: t.app.close }}
      footer={null}
      className="otv-source-modal"
      onOpenChange={open => { if (!open && !busy) onClose(); }}
    >
      <div className="otv-source-body">
        {picker}
        <RatioPicker value={ratio} onChange={setRatio} label={hub.ratio} disabled={disabled} />
        <textarea data-testid="interactive-script-text" rows={8} aria-label={hub.script} disabled={disabled}
          placeholder={hub.scriptExample} value={text} onChange={event => update(event.target.value)} />
        {error && <span role="alert">{hub[error]}</span>}
        <Button variant="secondary" icon={<RiUploadLine />} disabled={disabled} onClick={pick}>{hub.chooseFile}</Button>
        <span className="otv-muted" data-testid="interactive-script-file-hint">{hub.scriptFileHint}</span>
        <div className="otv-ig-script-summary">
          <span aria-live="polite">{hub.scriptSummary(nodes.length, nodes.filter(n => n.choices.length).length,
            nodes.filter(n => n.role === 'ending').length)}</span>
          {!!nodes.length && <details>
            <summary>{hub.connections}</summary>
            {nodes.map(node => <div key={node.id}>
              <strong>{node.title}</strong>{node.nextNodeId && ' → ' + titles.get(node.nextNodeId)}
              {node.choices.map(choice => <div key={choice.id}>
                {choice.label} → {choice.targetNodeId && titles.get(choice.targetNodeId) || hub.unlinked}
              </div>)}
            </div>)}
          </details>}
        </div>
        <Button variant="primary" data-testid="interactive-import-script" icon={<RiGitBranchLine />}
          disabled={disabled || !body} onClick={() => onImport(body, name || undefined, ratio)}>{hub.buildTree}</Button>
      </div>
    </Modal>
  );
}
