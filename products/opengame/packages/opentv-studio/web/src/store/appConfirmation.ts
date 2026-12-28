import type { StoreApi } from 'zustand';
import { agentDraftScope, type AppState } from './useAppStore';

export interface ConfirmationState {
  confirmation?: { message: string; trigger: HTMLElement | null; finish: (confirmed: boolean) => void };
  requestConfirmation: (message: string) => Promise<boolean>;
}

export function createConfirmationRequest(getStore: () => StoreApi<AppState>, signal: AbortSignal) {
  return (message: string): Promise<boolean> => {
    const store = getStore();
    if (signal.aborted || store.getState().confirmation) return Promise.resolve(false);
    return new Promise(resolve => {
      const cancel = () => finish(false);
      const finish = (confirmed: boolean) => {
        if (store.getState().confirmation?.finish !== finish) return;
        unsubscribe();
        signal.removeEventListener('abort', cancel);
        store.setState({ confirmation: undefined });
        resolve(confirmed);
      };
      const unsubscribe = store.subscribe((state, previous) => {
        if (state.activeCanvasId !== previous.activeCanvasId || state.activeProjectId !== previous.activeProjectId ||
            state.route !== previous.route || agentDraftScope(state.accountStatus) !== agentDraftScope(previous.accountStatus) ||
            state.accountStatus?.accountScope !== previous.accountStatus?.accountScope) cancel();
      });
      signal.addEventListener('abort', cancel, { once: true });
      const active = typeof document === 'undefined' ? null : document.activeElement;
      const trigger = typeof HTMLElement !== 'undefined' && active instanceof HTMLElement ? active : null;
      store.setState({ confirmation: { message, trigger, finish } });
    });
  };
}
