import { use, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from 'open-design-ui/dropdown';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowUpLine from 'open-design-ui/icons/arrow-up-line';
import RiAttachment2 from 'open-design-ui/icons/attachment-2';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { defaultAgentId } from '@shared/agent-selection';
import type { AgentPermissionMode } from '@shared/agent-types';
import type { StoryAspectRatio } from '@shared/interactive-types';
import { cloudScope, isCloud } from '@/api/cloud';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { PortalContainer } from '@/productRoot';
import { buildWorkspacePath } from '@/router/paths';
import { useAgentTextModels } from '@/store/useAgentTextModels';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import {
  COMPOSER_FILE_ACCEPT, MAX_COMPOSER_FILES, MAX_COMPOSER_TOTAL_BYTES, MAX_UPLOAD_FILE_BYTES,
  collectDroppedFiles, extractClipboardFiles, isSupportedComposerFile,
} from '@/utils/composerFiles';
import { needsProviderSetupForAgent } from '@/utils/providerReadiness';
import { AgentModelPicker } from '../agent/AgentModelPicker';
import agentPanelCss from '../agent/agent-panel.css?inline';
import { ComposerAttachmentTray } from '../common/ComposerAttachmentTray';
import { LazyStyle } from '../common/LazyStyle';
import { launchCloudPrompt } from '../home/cloudLaunch';
import { RatioPicker } from './ScriptImportDialog';

const modelKey = 'opentv.cloud.agentModelId';
const fileId = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

export function InteractiveHubComposer({ zh, busy: disabled, setCreating, onImport }: {
  zh: boolean; busy: boolean; setCreating: (busy: boolean) => void; onImport: () => void;
}) {
  const { hub } = getInteractiveStudioCopy(zh);
  const t = useI18n();
  const navigate = useNavigate();
  const portal = use(PortalContainer);
  const defaultRatio = useAppStore(s => s.defaultAspectRatio === '16:9' ? '16:9' : '9:16');
  const [ratio, setRatio] = useState<StoryAspectRatio>();
  const aspectRatio = ratio ?? defaultRatio;
  const defaultPermission = useAppStore(s => s.userSettings.permissionMode ?? (isCloud() ? 'on-request' : 'auto'));
  const [permission, setPermission] = useState<AgentPermissionMode>();
  const permissionMode = permission ?? defaultPermission;
  // The workspace is known before the account response arrives. Keep the key stable during startup.
  const workspace = cloudScope();
  const scope = workspace ? 'cloud:' + workspace.id : 'local';
  const draft = useAppStore(s => s.interactiveDrafts[scope]);
  const { prompt = '', files = [] } = draft ?? {};
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function updateDraft(patch: Partial<{ prompt: string; files: File[] }>) {
    if (!mounted.current || cloudScope() !== workspace) return;
    useAppStore.setState(state => {
      const interactiveDrafts = { ...state.interactiveDrafts };
      const next = { ...(interactiveDrafts[scope] ?? { prompt: '', files: [] }), ...patch };
      if (next.prompt || next.files.length) interactiveDrafts[scope] = next;
      else delete interactiveDrafts[scope];
      return { interactiveDrafts };
    });
  }
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const pushToast = useAppStore(s => s.pushToast);
  const preferences = useAppStore(s => s.preferences);
  const models = useAppStore(s => s.cloudAgentModels);
  const defaultModel = useAppStore(s => s.cloudDefaultAgentModelId);
  const [cloudModel, setCloudModel] = useState(() => {
    try { return preferences.get(modelKey); } catch { return null; }
  });
  const effectiveCloudModel = models.find(m => m.id === cloudModel) ?? models.find(m => m.id === defaultModel) ?? models[0];
  const selected = useAppStore(s => s.lastAgentSelection ?? s.userSettings.defaultAgent);
  const agentId = defaultAgentId(selected?.agentId);
  const { selectedModelId, canUseModel } = useAgentTextModels(agentId, selected?.modelId, undefined, 'session');

  function stage(incoming: File[]) {
    if (disabled || submitting.current) return;
    const next = new Map(files.map(file => [fileId(file), file]));
    let bytes = files.reduce((sum, file) => sum + file.size, 0);
    let rejected = false;
    for (const file of incoming) {
      if (next.has(fileId(file))) continue;
      if (!file.size || !isSupportedComposerFile(file) || file.size > MAX_UPLOAD_FILE_BYTES ||
          bytes + file.size > MAX_COMPOSER_TOTAL_BYTES || next.size >= MAX_COMPOSER_FILES) {
        rejected = true;
        continue;
      }
      next.set(fileId(file), file);
      bytes += file.size;
    }
    if (rejected) pushToast(hub.fileRejected, 'warning');
    updateDraft({ files: [...next.values()] });
  }

  const canSend = !disabled && (!!prompt.trim() || files.length > 0);
  async function launch() {
    if (!canSend || submitting.current) return;
    setSettings(false);
    const content = prompt.trim() || hub.attachmentPrompt;
    const { createProject, providers, accountStatus, bootstrapped, lastAgentSelection } = useAppStore.getState();
    const clear = () => {
      if (mounted.current && useAppStore.getState().interactiveDrafts[scope] === draft) updateDraft({ prompt: '', files: [] });
    };
    const intent = 'interactive_drama' as const;
    const common = { aspectRatio, intent, permissionMode };
    submitting.current = true;
    try {
      if (isCloud()) {
        await launchCloudPrompt({
          ...common, prompt: content, files, aspectRatioSource: ratio ? 'explicit' : 'default',
          modelId: effectiveCloudModel?.id, navigate, createProject, setCreating, onSuccess: clear,
          onError: message => pushToast(message, 'error'), fallbackError: hub.operationFailed,
        });
        return;
      }
      const explicitSettings = lastAgentSelection?.agentId === agentId
        ? { agentId, modelId: lastAgentSelection.modelId === selectedModelId ? selectedModelId : undefined } : undefined;
      const agentDraft = { content, mode: 'auto' as const, permissionMode, reasoning: selected?.reasoning, explicitSettings };
      if (needsProviderSetupForAgent(agentId, accountStatus, providers, bootstrapped)) {
        useAppStore.setState({ modal: { kind: 'provider-setup', pendingAction: {
          ...common, kind: 'home-launch', draft: agentDraft, files, agentId, modelId: selectedModelId, onAccepted: clear,
        } } });
        return;
      }
      if (!canUseModel()) return;
      if (!selectedModelId && agentId === 'opentv-native') return pushToast(t.app.modelSelectionUnavailable, 'warning');
      setCreating(true);
      const project = await createProject({
        ...common, name: (prompt.trim() || files[0]?.name || hub.untitled).slice(0, 40),
        initialPrompt: content, initialFiles: files, launchAgent: true, agentId, modelId: selectedModelId || 'default',
        explicitSettings, reasoning: agentDraft.reasoning, mode: agentDraft.mode,
      });
      clear();
      void navigate(buildWorkspacePath(project.id, 'interactive', project.activeCanvasId));
    } catch (error) {
      pushToast(error instanceof Error ? error.message : hub.operationFailed, 'error');
    } finally {
      submitting.current = false;
      setCreating(false);
    }
  }

  return (
    <header className="otv-ig-composer otv-home-agent-inner" aria-label={hub.title}>
      <LazyStyle id="otv-agent-panel" css={agentPanelCss} />
      <input ref={picker} type="file" hidden multiple accept={COMPOSER_FILE_ACCEPT} onChange={event => {
        stage(Array.from(event.currentTarget.files ?? []));
        event.currentTarget.value = '';
      }} />
      <div className="otv-composer-card" data-dragging={dragging || undefined}
        onDragEnter={event => {
          if (disabled || !event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          dragDepth.current++;
          setDragging(true);
        }}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
        onDragLeave={() => { if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }}
        onDrop={event => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          void collectDroppedFiles(event.dataTransfer).then(stage).catch(() => pushToast(hub.fileError, 'error'));
        }}>
        {dragging && <div className="otv-composer-drop-overlay" aria-hidden="true">
          <RiUpload2Line size={20} /><span>{t.home.composerDropHint}</span>
        </div>}
        <div className="otv-source-row">
          <div className="otv-source-text">
            <ComposerAttachmentTray items={files.map(file => ({
              id: fileId(file), name: file.name, mimeType: file.type, sizeBytes: file.size,
            }))} readOnly={disabled} isZh={zh} onClear={() => updateDraft({ files: [] })}
              onRemove={id => updateDraft({ files: files.filter(file => fileId(file) !== id) })} />
            <textarea rows={1} data-testid="interactive-composer-input" readOnly={disabled} value={prompt}
              aria-label={hub.composerHint} placeholder={hub.composerHint} onChange={event => updateDraft({ prompt: event.target.value })}
              onPaste={event => {
                const pasted = extractClipboardFiles(event.clipboardData);
                if (pasted.length) { event.preventDefault(); stage(pasted); }
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault();
                  void launch();
                }
              }} />
          </div>
        </div>
        <div className="otv-composer-controls">
          <div className="otv-composer-settings" role="group" aria-label={t.home.creationSettings}>
            <Dropdown modal={false}>
              <DropdownTrigger render={<Button type="button" variant="ghost" size="sm" className="rounded-full"
                disabled={disabled} aria-label={hub.attach} icon={<RiAddLine size={20} />} />} />
              <DropdownContent container={portal} placement="bottom-start" positionerClassName="otv-od-positioner">
                <DropdownItem icon={<RiAttachment2 />} onClick={() => picker.current?.click()}>{hub.attach}</DropdownItem>
                <DropdownSeparator />
                <DropdownItem icon={<RiFileTextLine />} onClick={onImport}>{hub.importDirect}</DropdownItem>
              </DropdownContent>
            </Dropdown>
            {isCloud() && effectiveCloudModel && (
              <AgentModelPicker
                cloudMode
                agentId="cloud"
                modelId={effectiveCloudModel.id}
                side="bottom"
                align="start"
                disabled={disabled}
                isZh={zh}
                testId="interactive-cloud-model-picker"
                onSelect={next => {
                  setCloudModel(next.modelId);
                  try {
                    preferences.set(modelKey, next.modelId);
                  } catch { /* Keep the session selection. */ }
                }}
              />
            )}
            {!isCloud() && <AgentModelPicker agentId={agentId} modelId={selectedModelId || 'default'} reasoning={selected?.reasoning}
              side="bottom" align="start" disabled={disabled} isZh={zh}
              onOpen={() => void useAppStore.getState().refreshAgents()}
              onSelect={next => void useAppStore.getState().rememberAgentSelection(next)} />}
          </div>
          <div className="otv-composer-right" ref={actions}>
            <Popover open={settings} onOpenChange={setSettings}>
              <PopoverTrigger
                disabled={disabled}
                render={<Button type="button" variant="plain" />}
                className={settings ? 'otv-composer-settings-btn is-open' : 'otv-composer-settings-btn'}
                data-has-badge={aspectRatio !== defaultRatio || permissionMode !== defaultPermission || undefined}
                aria-label={hub.settings}
              >
                <RiEqualizerLine size={14} />
              </PopoverTrigger>
              <PopoverTrigger
                disabled={disabled}
                render={<Button type="button" variant="plain" />}
                className={permissionMode === 'on-request' ? 'otv-mode-status-chip is-confirm' : 'otv-mode-status-chip'}
              >
                <RiShieldCheckLine size={11} />
                <span>{permissionMode === 'on-request' ? t.agentStatus.step : t.agentStatus.auto}</span>
              </PopoverTrigger>
              <PopoverContent
                container={portal}
                anchor={actions}
                placement="bottom-end"
                sideOffset={6}
                arrow={false}
                initialFocus={false}
                positionerClassName="otv-od-positioner"
                className="flex w-80 max-h-80 flex-col gap-2.5 overflow-y-auto overscroll-contain p-3"
                aria-label={hub.settings}
              >
                <div className="otv-composer-settings-group">
                  <div className="otv-composer-settings-label">{hub.ratio}</div>
                  <RatioPicker value={aspectRatio} onChange={setRatio} label={hub.ratio} disabled={disabled} />
                </div>
                <div className="otv-composer-settings-group">
                  <div className="otv-composer-settings-label">{hub.confirmation}</div>
                  <div className="otv-composer-seg" role="group" aria-label={hub.confirmation}>
                    {(['on-request', 'auto'] as const).map(mode => (
                      <Button
                        type="button"
                        key={mode}
                        variant="plain"
                        className="otv-composer-seg-btn"
                        disabled={disabled}
                        aria-pressed={mode === permissionMode}
                        data-active={mode === permissionMode || undefined}
                        onClick={() => setPermission(mode)}
                      >
                        {mode === 'on-request' ? t.agentStatus.step : t.agentStatus.auto}
                      </Button>
                    ))}
                  </div>
                  <p className="otv-composer-settings-hint">{hub.permissionHint}</p>
                </div>
              </PopoverContent>
            </Popover>
            <Button type="button" variant="primary" size="sm" className="rounded-full" data-testid="interactive-composer-launch"
              aria-label={t.home.composerLaunch} icon={<RiArrowUpLine size={17} />} disabled={!canSend} onClick={() => void launch()} />
          </div>
        </div>
      </div>
    </header>
  );
}
