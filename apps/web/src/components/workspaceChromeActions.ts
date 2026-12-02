export const WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID = 'workspace-chrome-account-actions';
export const WORKSPACE_CHROME_PANE_CONTROLS_ID = 'workspace-chrome-pane-controls';

export function workspaceChromeAccountActionsHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.getElementById(WORKSPACE_CHROME_ACCOUNT_ACTIONS_ID);
}

export function workspaceChromePaneControlsHost(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.getElementById(WORKSPACE_CHROME_PANE_CONTROLS_ID);
}
