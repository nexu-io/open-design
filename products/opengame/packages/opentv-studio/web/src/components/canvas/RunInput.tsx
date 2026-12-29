import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import RiUpload2Line from 'open-design-ui/icons/upload-2-line';
import { classifyDroppedFile } from '@shared/asset-drop';
import { validateCanvasNodeInputs, type NodeValidationReasonCode } from '@shared/node-validation';
import { canvasKey, useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';
import { runInputTarget } from '@/store/runInputTarget';
import type { PromptMentionEditorHandle } from './PromptMentionEditor';

export function useRunInput(nodeId: string, code: NodeValidationReasonCode | undefined,
  editor: RefObject<PromptMentionEditorHandle | null>) {
  const errors = useAppStore(s => s.workflowErrors);
  const focus = useAppStore(s => s.runInputFocus);
  const issue = errors?.issues[errors.index];
  const [local, setLocal] = useState<{ code: NodeValidationReasonCode }>();
  const action = useRef<HTMLButtonElement>(null);
  const workflow = issue?.nodeId === nodeId ? errors : undefined;
  const workflowConflict = workflow && issue?.code === 'video_frame_reference_conflict' ? issue : undefined;
  const active = runInputTarget(workflow ? issue?.code : local?.code === code ? code : undefined);

  useEffect(() => {
    if (focus?.nodeId === nodeId && useAppStore.getState().stillOnCanvas(focus.canvas)) {
      setLocal({ code: focus.code });
    }
  }, [focus, nodeId]);

  useEffect(() => {
    if (local && (workflow || local.code !== code)) setLocal(undefined);
  }, [workflow, local, code]);

  useEffect(() => {
    if (active === 'prompt') editor.current?.focus();
    else if (active) action.current?.focus();
  }, [active, editor, workflow, local]);

  return { active, action, workflowConflict, request: (reason: NodeValidationReasonCode) => setLocal({ code: reason }) };
}

export function FrameInput({ nodeId, role, action, request }: {
  nodeId: string;
  role: 'first_frame' | 'end_frame';
  action: RefObject<HTMLButtonElement | null>;
  request: (code: NodeValidationReasonCode) => void;
}) {
  const copy = useI18n().workspace;
  const picker = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const upload = async (file: File) => {
    const state = useAppStore.getState();
    const { activeProjectId, activeCanvasId } = state;
    if (!activeProjectId || !activeCanvasId || pending) return;
    if (classifyDroppedFile(file.name, file.type)?.assetKind !== 'image') {
      return state.pushToast(copy.chooseFrameImage, 'warning');
    }
    setPending(true);
    try {
      const asset = await state.uploadAsset(activeProjectId, file, { role });
      const current = useAppStore.getState();
      const canvas = current.getActiveCanvas();
      const node = canvas?.nodes.find(n => n.id === nodeId);
      if (!node || current.activeProjectId !== activeProjectId || current.activeCanvasId !== activeCanvasId) return;
      // A planned upstream frame only exists in workflow validation.
      const errors = current.workflowErrors;
      const issue = errors?.issues[errors.index];
      const code = issue?.nodeId === nodeId ? issue.code : validateCanvasNodeInputs(canvas, node, {
        models: current.models,
        entities: current.getActiveProject()?.entities,
        mediaHealth: current.canvasMediaHealth[canvasKey(activeProjectId, activeCanvasId)],
      })?.code;
      if (runInputTarget(code) !== role) return;
      if (asset.kind !== 'image') return current.pushToast(copy.chooseFrameImage, 'warning');
      const inputAssets = [...(node.data.inputAssets ?? []), { ...asset, role }];
      current.updateNode(nodeId, { inputAssets }, true, true);
      if (code === 'video_flf_missing_frames') request('video_flf_missing_last_frame');
    } catch (error) {
      state.pushToast(error instanceof Error ? error.message : copy.frameUploadFailed, 'error');
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <input ref={picker} type="file" accept="image/*" hidden onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void upload(file);
      }} />
      <Button ref={action} type="button" size="sm" variant="secondary" data-run-input={role}
        disabled={pending} onClick={() => picker.current?.click()}>
        <RiUpload2Line size={13} aria-hidden="true" />
        {role === 'first_frame' ? copy.uploadFirstFrame : copy.uploadLastFrame}
      </Button>
    </>
  );
}

export function FrameConflict({ action, active, nextLabel, onSwitch }: {
  action: RefObject<HTMLButtonElement | null>;
  active: boolean;
  nextLabel?: string;
  onSwitch: () => void;
}) {
  const copy = useI18n().workspace;
  const hintId = useId();
  const hint = nextLabel && copy.willSwitchToModel(nextLabel);
  return (
    <div role="alert" className="otv-dock-status-banner" data-testid="dock-frame-conflict">
      {copy.frameConflict}
      <div className="otv-frame-switch">
        <Button ref={action} size="xs" type="button" variant="secondary" aria-describedby={hint ? hintId : undefined}
          data-run-input={active ? 'reference' : undefined} onClick={onSwitch}>
          {copy.switchToReference}
        </Button>
        {hint && <small id={hintId} title={hint}>{hint}</small>}
      </div>
    </div>
  );
}
