import '../common/confirm-dialog.css';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../../api/client';
import { buildWorkspacePath } from '../../router/paths';
import { availableDrafts, claimDraft, draftAlreadySaved, draftMatches, draftScope, readDraft, discardOrphan, type CanvasDraft, type DraftKey } from '../../store/canvasDrafts';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';

export function CanvasDraftRecovery() {
  const t = useI18n();
  const copy = t.canvasDraft;
  const navigate = useNavigate();
  const location = useLocation();
  const home = location.pathname === '/' && !location.search;
  const scope = useAppStore(s => s.bootstrapped && s.standalone ? draftScope(s.accountStatus) : undefined);
  const projects = useAppStore(s => s.projects);
  const current = useAppStore(s => s.route === 'workspace' ? s.getActiveCanvas() : undefined);
  const restore = useAppStore(s => s.restoreCanvasDraft);
  const pushToast = useAppStore(s => s.pushToast);
  const [offer, setOffer] = useState<{ key: DraftKey; draft: CanvasDraft }>();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState<string>();
  const projectId = home ? undefined : current?.projectId;
  const canvasId = home ? undefined : current?.id;
  const eligible = scope && dismissed !== location.key && (home || Boolean(projectId && canvasId));

  useEffect(() => {
    setOffer(undefined);
    if (!scope || !eligible) return;
    const lookup = new AbortController();
    async function findDraft(account: string) {
      for (const key of await availableDrafts(account)) {
        if (lookup.signal.aborted) return;
        if (!home && (key[2] !== projectId || key[3] !== canvasId)) continue;
        const project = projects.find(p => p.id === key[2] && p.rootDir === key[1]);
        if (!project?.canvases.some(c => c.id === key[3])) continue;
        const draft = await readDraft(key);
        if (!draft || lookup.signal.aborted) continue;
        // The open canvas may already contain new, unsaved edits. Compare
        // against disk on both routes.
        // fail-open: when offline the user must still be able to recover the draft.
        const saved = await api.getCanvas(key[2], key[3], lookup.signal).catch(() => undefined);
        if (lookup.signal.aborted) return;
        if (saved && draftAlreadySaved(draft.canvas, saved)) {
          try {
            await discardOrphan(key);
          } catch {
            // fail-open: leave a busy or undeletable slot for a later scan.
            // Other drafts may still contain unsaved edits.
          }
          continue;
        }
        setOffer({ key, draft });
        return;
      }
    }
    void findDraft(scope).catch(() => {
      // fail-open: the save path warns once if local storage is unavailable.
      if (!lookup.signal.aborted) setOffer(undefined);
    });
    return () => lookup.abort();
  }, [scope, eligible, home, projects, projectId, canvasId]);

  const project = projects.find(p => p.id === offer?.key[2]);
  if (!eligible || !offer || !project || !draftMatches(offer.key, scope, project.rootDir, offer.draft.canvas)) return null;
  const { key, draft } = offer;
  if (!home && (!current || !draftMatches(key, scope, project.rootDir, current))) return null;
  const conflict = current?.revision !== draft.canvas.revision;
  const dismiss = () => setDismissed(location.key);
  async function decide(discard: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      if (home) {
        await navigate(buildWorkspacePath(key[2], 'canvas', key[3]));
        return;
      }
      if (discard) await discardOrphan(key);
      else if (current && !await claimDraft(key, latest => restore(key, latest, current))) {
        pushToast(copy.blocked, 'error');
      }
      dismiss();
    } catch {
      pushToast(discard ? copy.discardFailed : copy.unavailable, 'error');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      size="sm"
      title={copy.title}
      confirmLoading={busy}
      labels={{ close: t.app.close }}
      className="otv-confirm-dialog"
      onOpenChange={open => { if (!open && !pending.current) dismiss(); }}
      footer={(
        <>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={dismiss}>{copy.later}</Button>
          {!home && (
            <Button type="button" variant="ghost" size="sm" data-testid="canvas-draft-discard"
              disabled={busy} onClick={() => void decide(true)}>{copy.discard}</Button>
          )}
          <Button type="button" variant="primary" size="sm" data-testid={home ? 'canvas-draft-open' : 'canvas-draft-restore'}
            disabled={busy} onClick={() => void decide(false)}>{home ? copy.open : copy.restore}</Button>
        </>
      )}
    >
      <div className="otv-confirm-body" onKeyDown={e => { if (e.key !== 'Escape') e.stopPropagation(); }}>
        <strong style={{ overflowWrap: 'anywhere' }}>{project.name} / {draft.canvas.name}</strong>
        <p className="otv-confirm-description">
          {home ? copy.home : conflict ? (draft.base ? copy.conflict : copy.replace) : copy.same}
        </p>
      </div>
    </Modal>
  );
}
