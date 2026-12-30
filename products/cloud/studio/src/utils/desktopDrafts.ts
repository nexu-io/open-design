/**
 * Tells the desktop client whether closing this page would lose work, so it does not have to guess from page fields.
 * The client reads `window.odDraftsV1` from the top-level page only and falls back to its own check without it.
 * Only a state and an edit count leave the page: never text, project names or accounts. Browsers and older clients
 * never read it, and `beforeunload` keeps protecting the page for them.
 */
export type DraftState = 'saved' | 'saving' | 'unsaved' | 'unknown';
export type DraftStatus = {
  state: DraftState;
  revision: number;
  /** Saved on this device only. Reopening as the same account restores it, switching accounts does not. */
  localOnly?: true;
};
export type DraftFlush = { state: 'saved' | 'unsaved'; revision: number };
type SourceState = 'saved' | 'local' | 'saving' | 'unsaved';
export type DraftSource = {
  status(): SourceState;
  /** Save now. The state is read again afterwards, so the result is ignored. */
  flush?(): Promise<unknown> | undefined;
  /** The workspace shell knows about every composer. Without it no answer can be complete. */
  workspace?: boolean;
};

/** Marks a field whose content a registered source reports, even when submitted text stays visible in it. */
export const trackedDraftField = { 'data-draft-tracked': '' } as const;

const sources = new Set<DraftSource>();
const strayFields = new Set<HTMLElement>();
let revision = 0;
let composing = false;
let published = false;

const controls = /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/;

function editable(target: EventTarget | null) {
  const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const field = element?.closest<HTMLElement>('input,textarea,[contenteditable]:not([contenteditable="false"])');
  // A checkbox or slider always has a value, but holds no text to lose.
  if (field instanceof HTMLInputElement && controls.test(field.type)) return null;
  return field?.closest('[data-draft-tracked]') ? null : field;
}

function onEdit(event: Event) {
  if (!event.isTrusted) return;
  revision++;
  // Removing a field mid-composition can swallow its compositionend.
  if (event instanceof InputEvent && !event.isComposing) composing = false;
  const field = editable(event.target);
  if (!field || strayFields.has(field)) return;
  // Nothing reads the status in a browser, so release removed fields here too.
  for (const old of strayFields) if (!old.isConnected) strayFields.delete(old);
  strayFields.add(field);
}

function onComposition(event: Event) {
  // Chromium reports its own compositionend as untrusted.
  if (!event.isTrusted && event.type === 'compositionstart') return;
  revision++;
  composing = event.type === 'compositionstart';
}

function hasStrayText() {
  for (const field of strayFields) {
    const text = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;
    if (field.isConnected && text?.trim()) return true;
    strayFields.delete(field);
  }
  return false;
}

export function desktopDraftStatus(): DraftStatus {
  const states = new Set<SourceState>();
  let complete = false;
  for (const source of sources) {
    complete ||= source.workspace === true;
    try {
      states.add(source.status());
    } catch {
      // fail-open: the client falls back to its own page check when a source cannot answer.
      complete = false;
      break;
    }
  }
  if (composing || states.has('unsaved')) return { state: 'unsaved', revision };
  if (states.has('saving')) return { state: 'saving', revision };
  // Text in a field that no source reports may or may not be saved. Let the client check the page itself.
  if (!complete || hasStrayText()) return { state: 'unknown', revision };
  return { state: 'saved', revision, ...(states.has('local') ? { localOnly: true as const } : {}) };
}

export async function flushDesktopDrafts(deadlineMs: number): Promise<DraftFlush> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(resolve => { timer = setTimeout(resolve, Math.min(Math.max(deadlineMs, 0), 5000)); });
  const saves = [...sources].map(async source => source.flush?.());
  await Promise.race([Promise.allSettled(saves), timeout]);
  clearTimeout(timer);
  const status = desktopDraftStatus();
  return { state: status.state === 'saved' ? 'saved' : 'unsaved', revision: status.revision };
}

/** Canvas saves of an embedded Film & Drama page. */
export function registerCanvasFrame(frame: () => HTMLIFrameElement | null): () => void {
  const canvas = () => frame()?.contentWindow as (Window & {
    hasUnsavedCanvas?: () => boolean; flushCanvasSaves?: () => Promise<boolean>;
  }) | null | undefined;
  return registerDraftSource({
    status: () => (canvas()?.hasUnsavedCanvas?.() ? 'saving' : 'saved'),
    flush: () => canvas()?.flushCanvasSaves?.(),
  });
}

function publish() {
  if (published || typeof window === 'undefined' || window.top !== window) return;
  published = true;
  for (const type of ['input', 'beforeinput', 'paste']) window.addEventListener(type, onEdit, true);
  for (const type of ['compositionstart', 'compositionend']) window.addEventListener(type, onComposition, true);
  Object.defineProperty(window, 'odDraftsV1', {
    configurable: true, value: Object.freeze({ status: desktopDraftStatus, flush: flushDesktopDrafts }),
  });
}

export function registerDraftSource(source: DraftSource): () => void {
  sources.add(source);
  publish();
  return () => { sources.delete(source); };
}
