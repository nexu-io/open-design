import { useEffect, useRef, useState } from 'react';
import { useStudioShellContext } from '../contexts/StudioContext';
import { useI18n } from '../i18n/I18n';
import { useCaptionWorkspace } from './captionWorkspace';
import { editStudioCaptions, type StudioCaptionEdit } from './studioCaptionEdits';

export function useNativeCaptionWrite() {
  const shell = useStudioShellContext(), { t } = useI18n();
  const latest = useRef(shell), mounted = useRef(true);
  latest.current = shell;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const disabled = saving || Boolean(shell.writeBlockedReason) || shell.renderQueue.isRendering;
  async function write(input: StudioCaptionEdit) {
    if (disabled || pending.current) return false;
    pending.current = true;
    setSaving(true);
    const { projectId } = shell, compositionPath = shell.activeCompPath || 'index.html';
    const current = () => mounted.current && latest.current.projectId === projectId && (latest.current.activeCompPath || 'index.html') === compositionPath;
    try {
      // The timeline can show a projected track before its write is accepted.
      let trackId: string | undefined;
      await editStudioCaptions(shell, input, id => { trackId = id; });
      if (!current() || !trackId) return false;
      useCaptionWorkspace.getState().open(projectId, { compositionPath, mode: 'style', trackId, selectClip: true });
      shell.showToast(t(input.textKind === 'text' ? 'Text added to the timeline' : 'Captions added to the video'), 'info');
      return true;
    } catch (error) {
      if (current()) shell.showToast(t(error instanceof Error ? error.message : 'Caption update failed'), 'error');
      return false;
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }
  return { write, disabled };
}
