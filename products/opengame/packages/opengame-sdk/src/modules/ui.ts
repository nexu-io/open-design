/**
 * Native & lightweight fallback UI dialogs/toasts (`GameBridge.ui`).
 * Delegates platform-native toasts/modals to `ctx.driver?.ui` and falls back to
 * safe opaque DOM overlays on Web (never blocks non-DOM environments).
 */
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export interface ToastOptions {
  title: string;
  icon?: 'success' | 'error' | 'none';
  durationMs?: number;
}

export interface ModalOptions {
  title: string;
  content: string;
  confirmText?: string;
  cancelText?: string;
  showCancel?: boolean;
}

export interface GameBridgeUi {
  readonly provider: string;
  showToast(options: ToastOptions): Promise<SdkResult>;
  showModal(options: ModalOptions): Promise<SdkResult<{ confirmed: boolean }>>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

export function createUiModule(): SdkModule<'ui', GameBridgeUi> {
  return {
    name: 'ui',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      const host = ctx.host;
      const provider = ctx.env.host;
      const driverUi = ctx.driver?.ui ?? null;
      const activeNodes = new Set<{ remove?(): void }>();
      const activeTimers = new Set<ReturnType<typeof setTimeout>>();
      let disposed = false;
      /** Resolvers for open DOM modals so `dispose()` can settle their pending promises. */
      const pendingModalSettle = new Set<() => void>();

      const api: GameBridgeUi = {
        get provider() {
          return provider;
        },

        async showToast(options: ToastOptions): Promise<SdkResult> {
          const title = typeof options?.title === 'string' ? options.title.trim() : '';
          if (!title) return { ok: false, provider, code: 'INVALID_ARGUMENT' };
          const durationMs = Math.max(500, Math.min(8000, Math.round(options.durationMs ?? 2000)));
          const icon = options.icon ?? 'none';

          if (driverUi?.showToast) {
            const res = await driverUi.showToast({ title, icon, durationMs });
            if (res.ok) ctx.emit('ui', 'toast', { title, provider });
            return res;
          }

          if (ctx.env.hasDom && isObject(host.document)) {
            const doc = host.document as unknown as Document;
            if (doc.body) {
              const toast = doc.createElement('div');
              toast.setAttribute('role', 'status');
              toast.setAttribute('data-og-sdk-toast', '1');
              toast.textContent = title;
              toast.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483646;background:#181c26;color:#f8fafc;padding:9px 16px;border-radius:999px;font:600 13px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,0.45);pointer-events:none;max-width:86vw;text-align:center;';
              doc.body.appendChild(toast);
              activeNodes.add(toast);
              const timer = setTimeout(() => {
                activeTimers.delete(timer);
                activeNodes.delete(toast);
                try { toast.remove(); } catch { /* ignore */ }
              }, durationMs);
              activeTimers.add(timer);
              ctx.emit('ui', 'toast', { title, provider });
              return { ok: true, provider };
            }
          }

          ctx.emit('ui', 'toast', { title, provider });
          return { ok: true, provider };
        },

        async showModal(options: ModalOptions): Promise<SdkResult<{ confirmed: boolean }>> {
          if (disposed) return { ok: false, provider, code: 'UI_DISPOSED', data: { confirmed: false } };
          const title = typeof options?.title === 'string' ? options.title.trim() : '';
          const content = typeof options?.content === 'string' ? options.content.trim() : '';
          if (!title && !content) return { ok: false, provider, code: 'INVALID_ARGUMENT', data: { confirmed: false } };
          const confirmText = options.confirmText?.trim() || 'OK';
          const cancelText = options.cancelText?.trim() || 'Cancel';
          const showCancel = options.showCancel !== false;

          if (driverUi?.showModal) {
            return driverUi.showModal({ title, content, confirmText, cancelText, showCancel });
          }

          if (ctx.env.hasDom && isObject(host.document)) {
            const doc = host.document as unknown as Document;
            if (doc.body) {
              return new Promise((resolve) => {
                let settled = false;
                const settle = (res: SdkResult<{ confirmed: boolean }>) => {
                  if (settled) return;
                  settled = true;
                  pendingModalSettle.delete(onDispose);
                  resolve(res);
                };
                const scrim = doc.createElement('div');
                scrim.setAttribute('role', 'dialog');
                scrim.setAttribute('aria-modal', 'true');
                scrim.setAttribute('data-og-sdk-modal', '1');
                scrim.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(10,12,18,0.76);display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,-apple-system,sans-serif;';
                const card = doc.createElement('div');
                card.style.cssText = 'width:100%;max-width:340px;background:#181d29;color:#f8fafc;border-radius:16px;padding:20px;display:flex;flex-direction:column;gap:12px;box-shadow:0 18px 46px rgba(0,0,0,0.55);';
                if (title) {
                  const h = doc.createElement('div');
                  h.textContent = title;
                  h.style.cssText = 'font-size:16px;font-weight:700;';
                  card.appendChild(h);
                }
                if (content) {
                  const p = doc.createElement('div');
                  p.textContent = content;
                  p.style.cssText = 'font-size:13.5px;color:#cbd5e1;line-height:1.5;';
                  card.appendChild(p);
                }
                const actions = doc.createElement('div');
                actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:4px;';
                const done = (confirmed: boolean) => {
                  activeNodes.delete(scrim);
                  try { scrim.remove(); } catch { /* ignore */ }
                  settle({ ok: true, provider, data: { confirmed } });
                };
                if (showCancel) {
                  const cancelBtn = doc.createElement('button');
                  cancelBtn.type = 'button';
                  cancelBtn.setAttribute('data-og-sdk-modal-action', 'cancel');
                  cancelBtn.textContent = cancelText;
                  cancelBtn.style.cssText = 'height:36px;padding:0 14px;border:0;border-radius:9px;background:#2a3244;color:#e2e8f0;font-weight:600;cursor:pointer;';
                  cancelBtn.onclick = () => done(false);
                  actions.appendChild(cancelBtn);
                }
                const okBtn = doc.createElement('button');
                okBtn.type = 'button';
                okBtn.setAttribute('data-og-sdk-modal-action', 'confirm');
                okBtn.textContent = confirmText;
                okBtn.style.cssText = 'height:36px;padding:0 16px;border:0;border-radius:9px;background:#3b82f6;color:#ffffff;font-weight:700;cursor:pointer;';
                okBtn.onclick = () => done(true);
                actions.appendChild(okBtn);
                card.appendChild(actions);
                scrim.appendChild(card);
                doc.body.appendChild(scrim);
                activeNodes.add(scrim);
                const onDispose = () => {
                  activeNodes.delete(scrim);
                  try { scrim.remove(); } catch { /* ignore */ }
                  settle({ ok: false, provider, code: 'UI_DISPOSED', data: { confirmed: false } });
                };
                pendingModalSettle.add(onDispose);
              });
            }
          }

          return { ok: false, provider, code: 'UI_UNAVAILABLE', data: { confirmed: false } };
        },
      };

      return {
        api,
        dispose() {
          disposed = true;
          for (const timer of [...activeTimers]) clearTimeout(timer);
          activeTimers.clear();
          for (const settleModal of [...pendingModalSettle]) {
            try { settleModal(); } catch { /* ignore */ }
          }
          pendingModalSettle.clear();
          for (const node of [...activeNodes]) {
            try { node.remove?.(); } catch { /* ignore */ }
          }
          activeNodes.clear();
        },
      };
    },
  };
}
