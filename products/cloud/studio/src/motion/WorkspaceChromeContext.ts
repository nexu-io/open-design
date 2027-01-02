import type { SkillCategory } from './skillCategories';
import type { TemplateCollection } from './workspacePageRouting';
import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';
import type { useWorkspace } from './useWorkspace';
import type { GalleryTemplate } from '../../../shared/catalog';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import type { ProviderSetupEntry } from '../../../shared/workspace-url';
import type { McpEntry } from './pageTracking';
import type { EntitlementHookId } from '../../../shared/entitlement-hooks';

export type GuestSignInIntent = {
  action: 'use_template' | 'create_project' | 'create_brief' | 'create_game' | 'open_editor';
  templateId?: string;
  instruction?: string;
  idempotencyKey?: string;
  /** The button that started sign-in. Without one, templates report `template_use`, creation `studio_generate`. */
  hookId?: EntitlementHookId;
  /** Caller-seeded v2 entry_id pairing the direct click with downstream sign-in handoff. */
  entryId?: string;
  /** True when the direct trigger button already emitted v2 `element_clicked(sign_in)` with `entryId`. */
  signInClickTracked?: boolean;
  /** Optional one-shot callback when in-place sign-in succeeds without a full-page reload. */
  onAuthSuccess?: () => void | Promise<void>;
};

export type WorkspaceSurfaceKey =
  | 'explore'
  | 'html-community'
  | 'profile'
  | 'agent'
  | 'design'
  | 'motion'
  | 'cinema'
  | 'creative'
  | 'scenarios'
  | 'assets'
  | 'skills'
  | 'brand-kit'
  | 'mcp'
  | 'settings'
  | 'game';

export type WorkspaceChrome = {
  workspace: ReturnType<typeof useWorkspace>;
  switchingDisabled: boolean;
  guestMode?: boolean;
  startGuestSignIn?: (intent: GuestSignInIntent) => void;
  saveState: string;
  openLibrary: (trigger?: HTMLElement, template?: GalleryTemplate, collection?: TemplateCollection, industry?: string) => void;
  /** Opens the MCP connection page; `entry` records which control opened it. */
  openConnections: (entry: McpEntry) => void;
  openModelSettings: () => void;
  openProviderSettings?: (provider?: string, entryFrom?: ProviderSetupEntry) => void;
  openAccountSettings?: () => void;
  openSubscriptionSettings?: () => void;
  openFreeImageStudio?: (modelId?: string | null) => void;
  openHome: () => void;
  openHtmlCommunity?: () => void;
  openProfile?: (tab?: 'links' | 'saved' | 'following') => void;
  openAssets: () => void;
  /** Opens one asset (and optionally one version) in Assets. */
  openAsset?: (assetId: string, assetVersion: string | null) => void;
  openInSuperAgent?: (payload: SuperAgentHandoffPayload) => void;
  /** Opens one existing Super Agent conversation. */
  openSuperAgentChat?: (chatId: string) => void;
  preloadSurface?: (surface: WorkspaceSurfaceKey) => void;
  assetsOpen: boolean;
  openSkills: (category?: SkillCategory | null, trigger?: HTMLElement) => void;
  skillsOpen: boolean;
  toggleSidebar: () => void;
  sidebarOpen: boolean;
  navigationCollapsed: boolean;
  projectNavigation?: ReactNode;
  settingsOpen?: boolean;
  setGameTriggerHost?: (element: HTMLSpanElement | null) => void;
  setSidebarTriggerHost?: (element: HTMLSpanElement | null) => void;
  setAccountRetryVisible?: (visible: boolean) => void;
  setSourceUpdateAnchor?: (element: HTMLElement | null) => void;
  registerEditor: (guard: EditorGuard | null) => void;
  beforeViewChange: () => Promise<void>;
};
export type EditorGuard = { waitForSaves: () => Promise<void>; blocked: boolean; saveState: string; message: string };
export const WorkspaceChromeContext = createContext<WorkspaceChrome | null>(null);
export const useOptionalWorkspaceChrome = () => useContext(WorkspaceChromeContext);
export function useWorkspaceChrome() {
  const value = useContext(WorkspaceChromeContext);
  if (!value) throw new Error('Workspace controls require WorkspaceFrame');
  return value;
}

export function useAccountRetryVisible(visible: boolean) {
  const setVisible = useOptionalWorkspaceChrome()?.setAccountRetryVisible;
  useLayoutEffect(() => {
    if (!visible || !setVisible) return;
    setVisible(true);
    return () => setVisible(false);
  }, [visible, setVisible]);
}
