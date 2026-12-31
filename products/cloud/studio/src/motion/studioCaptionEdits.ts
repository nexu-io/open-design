import type { CaptionSourceCommand, CaptionSourceOptions, CaptionStyleDraft } from '../../../packages/edit-core/captions';
import type { StudioShellValue } from '../contexts/StudioContext';
import type { RemoteFileRead } from '../hooks/remoteFileReads';
import { mountedPeerFileVersion } from '../player/peerTimingPreview';
import { createPreviewAdapter } from '../player/lib/previewAdapter';
import { confirmedSource } from '../utils/confirmedTextSources';
import { projectedTimelineText } from '../utils/orderedTimelineEdits';
import { readStudioEditSource } from '../utils/studioTextEdits';
import { editPanelComposition } from './compositionPanelEdits';
import { useCaptionWorkspace } from './captionWorkspace';

export type StudioCaptionEdit = CaptionSourceOptions & { command: CaptionSourceCommand; transcriptId?: string };

let operations: ReturnType<typeof loadOperations> | undefined;
function loadOperations() {
  return Promise.all([
    import('../../../packages/edit-core/captions'), import('@hyperframes/parsers/html-attribute-spans'), import('htmlparser2'),
  ]).then(([core, parser, dom]) => core.createCaptionSourceOperations(parser, dom.parseDocument));
}
function captionOperations() {
  return operations ??= loadOperations().catch(error => { operations = undefined; throw error; });
}

export async function readStudioCaptionTracks(project: string, path: string, remote?: RemoteFileRead, includeCues = false) {
  const [ops, html] = await Promise.all([
    captionOperations(), projectedTimelineText(project, path) ?? (remote?.(project, path) ?? readStudioEditSource(project, path)).then(file => file.content ?? ''),
  ]);
  return ops.captionTracks(html, undefined, includeCues);
}

function previewAppearance(shell: StudioShellValue, frame: HTMLIFrameElement, drafts: CaptionStyleDraft[]) {
  const sourceFile = shell.activeCompPath || 'index.html';
  // A second click may arrive after the first save, while its replacement frame is still loading.
  const fileVersion = mountedPeerFileVersion(frame, sourceFile) ?? confirmedSource(shell.projectId, sourceFile)?.version;
  const adapter = createPreviewAdapter({ iframe: frame });
  if (!fileVersion || adapter.projectId !== shell.projectId) return;
  const pending: string[] = [];
  for (const draft of drafts) {
    const editId = crypto.randomUUID();
    if (adapter.send('inspector-styles', { phase: 'show', editId, sourceFile, fileVersion, ...draft })) pending.push(editId);
  }
  return (saved: boolean) => {
    for (const editId of pending) adapter.send('inspector-styles', { phase: 'settle', editId, saved });
  };
}

export function editStudioCaptions(shell: StudioShellValue, edit: StudioCaptionEdit, onProjected?: (id: string) => void) {
  // Re-preparing a queued add must refer to the same track shown to the user.
  const id = edit.transcriptId ?? crypto.randomUUID();
  const label = edit.command === 'caption_add' ? edit.textKind === 'text' ? 'Add text' : 'Add captions'
    : edit.remove ? 'Remove caption track' : 'Update captions';
  const frame = edit.appearanceTarget && shell.previewIframeRef.current;
  let drafts: CaptionStyleDraft[] | undefined;
  let settle: ((saved: boolean) => void) | undefined;
  return editPanelComposition(shell, label, async html => {
    const ops = await captionOperations();
    drafts = frame ? [] : undefined;
    return ops.editCaptionSource(html, edit.command, id, edit, drafts).content;
  }, () => {
    if (frame?.isConnected && shell.previewIframeRef.current === frame && drafts?.length) {
      settle = previewAppearance(shell, frame, drafts);
    }
    useCaptionWorkspace.getState().changed();
    onProjected?.(id);
  }).then(result => {
    settle?.(true);
    return result;
  }).catch(error => {
    settle?.(false);
    useCaptionWorkspace.getState().changed();
    throw error;
  });
}
