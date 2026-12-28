export function getGameRoot(): ParentNode {
  return document;
}

export function gamePortalRoot(target: 'body' | 'studio' = 'body'): Element {
  return target === 'studio' ? document.querySelector('[data-motion-studio]') ?? document.body : document.body;
}

export function gameStageAnchor(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.om-app-stage-body');
}

export function focusRunningTask(): boolean {
  const item = document.querySelector<HTMLElement>('.om-app-sidebar .om-sa-chat-item, .om-app-sidebar [data-state="running"]');
  if (!item) return false;
  item.scrollIntoView({ behavior: 'smooth', block: 'center' });
  item.focus?.();
  return true;
}

export function currentGameUrl(): URL {
  return new URL(window.location.href);
}

export function replaceGameUrl(url: string | URL): void {
  window.history.replaceState(window.history.state, '', url);
}

export function gameArtifactPath(pathname: string): string {
  return pathname;
}

export function notifyGameBuild(title: string, body: string, _chatId: () => string | null, tag: string): void {
  if (typeof document === 'undefined' || !document.hidden) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const note = new Notification(title, { body, tag });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    // fail-open: Some embedded browsers expose Notification but refuse to construct it.
  }
}
