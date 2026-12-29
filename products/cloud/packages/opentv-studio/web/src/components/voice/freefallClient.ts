// Client-side Freefall helpers:
// - Live Accessibility/DOM Element Table (#1..#N, modeled on freefall/elements.py)
// - Downscaled screen capture + 96x60 ChangeGate frame diff (modeled on freefall/capture/gate.py)
// - Shared Freefall protocol types for Drive / Guide / Dry-run / Safety Gate

export type FreefallMode = 'drive' | 'guide' | 'dry-run';

export interface AccessibilityElement {
  n: number;
  role: string;
  name?: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  layer?: 'dialog' | 'popover' | 'menu' | 'sheet';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FreefallModelOption {
  spec: string;
  label: string;
  vendor: 'provider' | 'builtin-local' | 'ollama' | 'amr';
  group: 'opendesign' | 'byok' | 'local-builtin' | 'local-ollama';
  groupLabel: string;
  providerId?: string;
  providerName?: string;
  model: string;
  available: boolean;
  installed?: boolean;
  running?: boolean;
  starting?: boolean;
  note?: string;
}

export interface FreefallCommand {
  verb:
    | 'el_click'
    | 'el_type'
    | 'el_focus'
    | 'pointer'
    | 'click'
    | 'double'
    | 'drag'
    | 'scroll'
    | 'type'
    | 'key'
    | 'wait'
    | 'say'
    | 'done'
    | 'answer'
    | 'guide_point'
    | 'guide_box'
    | 'guide_step'
    | 'open_os'
    | 'clear';
  raw: string;
  elementId?: number;
  doubleClick?: boolean;
  target?: string;
  text?: string;
  combo?: string;
  label?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  dx?: number;
  dy?: number;
  ms?: number;
  stepNum?: number;
  risk?: 'allow' | 'confirm';
  riskReason?: string;
  targetDesc?: string;
}

export interface GuideAnnotation {
  id: string;
  kind: 'box' | 'point' | 'step';
  // Viewport pixels
  x: number;
  y: number;
  w?: number;
  h?: number;
  label?: string;
  stepNum?: number;
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input:not([type="hidden"])',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="link"]',
  '[role="textbox"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="option"]',
  '.react-flow__node[data-id]',
  '[data-testid]',
].join(', ');

function inferRole(el: HTMLElement): string {
  if (el.classList.contains('react-flow__node')) return 'node';
  const ariaRole = el.getAttribute('role');
  if (ariaRole) return ariaRole.toLowerCase();
  const tag = el.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'button') return 'button';
  if (tag === 'textarea' || el.isContentEditable) return 'textbox';
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'search') return 'searchbox';
    return 'textbox';
  }
  if (tag === 'select') return 'combobox';
  return 'element';
}

function inferLayer(el: HTMLElement): AccessibilityElement['layer'] | undefined {
  if (el.closest('[role="dialog"], [aria-modal="true"], .modal, [class*="modal"]')) return 'dialog';
  if (el.closest('[role="menu"], [role="listbox"], [class*="dropdown"]')) return 'menu';
  if (el.closest('[class*="popover"], [data-radix-popper-content-wrapper]')) return 'popover';
  return undefined;
}

function inferName(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-tooltip');
  if (aria && aria.trim()) return aria.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (el.classList.contains('react-flow__node')) {
    const nodeId = el.getAttribute('data-id') || '';
    const text = (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    return text ? `${text} (${nodeId})` : `Canvas node ${nodeId}`;
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el.placeholder) return el.placeholder.trim().slice(0, 48);
  }
  const placeholder = el.getAttribute('data-placeholder') || el.getAttribute('placeholder');
  if (placeholder && placeholder.trim()) return placeholder.trim().slice(0, 48);
  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  return text.slice(0, 56);
}

function isVisibleInViewport(el: HTMLElement, vw: number, vh: number): DOMRect | null {
  const rect = el.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return null;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  if (cx < 0 || cx > vw || cy < 0 || cy > vh) return null;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') < 0.05) {
    return null;
  }
  return rect;
}

// Build a live numbered DOM Accessibility Table (#1..#90) in 0-1000 grid coordinates.
export function collectVisibleElementTable(limit = 90): {
  elements: AccessibilityElement[];
  map: Map<number, HTMLElement>;
} {
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const rawNodes = Array.from(document.querySelectorAll<HTMLElement>(INTERACTIVE_SELECTOR));

  interface Candidate {
    el: HTMLElement;
    role: string;
    name: string;
    value?: string;
    placeholder?: string;
    disabled: boolean;
    layer?: AccessibilityElement['layer'];
    rect: DOMRect;
    priority: number;
  }

  const candidates: Candidate[] = [];
  const seenKey = new Set<string>();

  for (const el of rawNodes) {
    // Exclude our own Voice HUD and Freefall guide overlay so the agent never clicks itself.
    if (el.closest('[data-testid="voice-companion-hud"], [data-testid="freefall-overlay"]')) continue;
    const rect = isVisibleInViewport(el, vw, vh);
    if (!rect) continue;

    // Skip huge container divs with data-testid unless they are actual controls or canvas nodes.
    const isNode = el.classList.contains('react-flow__node');
    if (
      !isNode &&
      el.tagName === 'DIV' &&
      !el.isContentEditable &&
      !el.getAttribute('role') &&
      (rect.width > vw * 0.65 || rect.height > vh * 0.55)
    ) {
      continue;
    }

    const role = inferRole(el);
    const name = inferName(el);
    const placeholder =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.placeholder || undefined
        : el.getAttribute('data-placeholder') || undefined;
    const value =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value.slice(0, 40) || undefined
        : el.isContentEditable
          ? (el.innerText || '').trim().slice(0, 40) || undefined
          : undefined;

    if (!name && !placeholder && !value && role !== 'textbox' && role !== 'node') continue;

    // Deduplicate near-identical overlapping wrappers (same center +-6px and same text).
    const dedup = `${Math.round((rect.left + rect.width / 2) / 10)}:${Math.round((rect.top + rect.height / 2) / 10)}:${name.slice(0, 16)}`;
    if (seenKey.has(dedup)) continue;
    seenKey.add(dedup);

    const layer = inferLayer(el);
    const disabled =
      (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';

    // Prioritize top-layer modals/popovers first, then inputs/buttons/nodes, then secondary elements.
    let priority = 10;
    if (layer) priority += 50;
    if (role === 'textbox' || role === 'searchbox') priority += 20;
    if (role === 'button' || role === 'node' || role === 'tab' || role === 'link') priority += 12;
    if (disabled) priority -= 15;

    candidates.push({ el, role, name, value, placeholder, disabled, layer, rect, priority });
  }

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (Math.abs(a.rect.top - b.rect.top) > 16) return a.rect.top - b.rect.top;
    return a.rect.left - b.rect.left;
  });

  const elements: AccessibilityElement[] = [];
  const map = new Map<number, HTMLElement>();

  for (let i = 0; i < Math.min(limit, candidates.length); i++) {
    const c = candidates[i];
    const n = i + 1;
    map.set(n, c.el);
    elements.push({
      n,
      role: c.role,
      ...(c.name ? { name: c.name } : {}),
      ...(c.value ? { value: c.value } : {}),
      ...(c.placeholder && c.placeholder !== c.name ? { placeholder: c.placeholder } : {}),
      ...(c.disabled ? { disabled: true } : {}),
      ...(c.layer ? { layer: c.layer } : {}),
      x: Math.max(0, Math.min(1000, Math.round((c.rect.left / vw) * 1000))),
      y: Math.max(0, Math.min(1000, Math.round((c.rect.top / vh) * 1000))),
      w: Math.max(1, Math.min(1000, Math.round((c.rect.width / vw) * 1000))),
      h: Math.max(1, Math.min(1000, Math.round((c.rect.height / vh) * 1000))),
    });
  }

  return { elements, map };
}

// Capture a downscaled JPEG frame (800x450 for fast VLM prefill, 1280x720 for Dexter) + 96x60 ChangeGate grayscale thumb.
export function captureFrameAndThumb(
  video: HTMLVideoElement | null,
  width = 800,
  height = 450,
  quality = 0.72,
): { jpegBase64: string; thumb: Uint8Array } | null {
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  const jpegBase64 = canvas.toDataURL('image/jpeg', quality);

  // 96x60 grayscale thumbnail (exact Freefall ChangeGate dimensions).
  const tCanvas = document.createElement('canvas');
  tCanvas.width = 96;
  tCanvas.height = 60;
  const tCtx = tCanvas.getContext('2d');
  const thumb = new Uint8Array(96 * 60);
  if (tCtx) {
    tCtx.drawImage(canvas, 0, 0, 96, 60);
    const pixels = tCtx.getImageData(0, 0, 96, 60).data;
    for (let i = 0, p = 0; i < thumb.length; i++, p += 4) {
      thumb[i] = Math.round(0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]);
    }
  }
  return { jpegBase64, thumb };
}

// Downscale an Electron webContents.capturePage() data URL into the same VLM frame + 96x60 ChangeGate thumb.
export async function captureFrameAndThumbFromDataUrl(
  dataUrl: string,
  width = 800,
  height = 450,
  quality = 0.72,
): Promise<{ jpegBase64: string; thumb: Uint8Array } | null> {
  if (!dataUrl) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image decode failed'));
      el.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    const jpegBase64 = canvas.toDataURL('image/jpeg', quality);
    const tCanvas = document.createElement('canvas');
    tCanvas.width = 96;
    tCanvas.height = 60;
    const tCtx = tCanvas.getContext('2d');
    const thumb = new Uint8Array(96 * 60);
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, 96, 60);
      const pixels = tCtx.getImageData(0, 0, 96, 60).data;
      for (let i = 0, p = 0; i < thumb.length; i++, p += 4) {
        thumb[i] = Math.round(0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]);
      }
    }
    return { jpegBase64, thumb };
  } catch {
    // fail-open: corrupt or unsupported image data URL falls back to null so caller retries cleanly.
    return null;
  }
}

// Mean absolute difference of two 96x60 grayscale thumbnails (0..255). Matches freefall/capture/gate.py.
export function computeThumbDiffScore(a: Uint8Array | null, b: Uint8Array): number {
  if (!a || a.length !== b.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}
