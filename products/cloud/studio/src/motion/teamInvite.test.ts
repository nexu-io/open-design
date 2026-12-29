// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  TEAM_INVITE_COOLDOWN_KEYS,
  buildTeamConsoleUrl,
  buildTeamInviteUrl,
  canInviteToWorkspace,
  dismissInvitePrompt,
  isInvitePromptDismissed,
  shouldShowSoloTeamInvitePrompt,
} from './teamInvite';

function makeAccount(overrides: Partial<CloudAccountSummary> = {}): CloudAccountSummary {
  return {
    state: 'signed-in',
    consoleUrl: 'https://account.opendesign.ai',
    activeWorkspace: {
      id: 'ws-1',
      slug: 'personal',
      name: 'Personal',
      role: 'owner',
      externalWorkspaceId: 'ext-ws-1',
    },
    ...overrides,
  };
}

describe('teamInvite helpers', () => {
  beforeEach(() => {
    safeLocalStorage()?.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds the AMR /team URLs for members management, invite, and create workspace intents', () => {
    expect(buildTeamConsoleUrl(makeAccount(), 'members')).toBe(
      'https://account.opendesign.ai/team?workspaceId=ext-ws-1',
    );
    expect(buildTeamConsoleUrl(makeAccount(), 'create')).toBe(
      'https://account.opendesign.ai/team?workspace=create',
    );
    expect(buildTeamConsoleUrl(makeAccount(), 'create', { source: 'user_menu' })).toBe(
      'https://account.opendesign.ai/team?workspace=create&source=user_menu',
    );
    expect(buildTeamInviteUrl(makeAccount())).toBe(
      'https://account.opendesign.ai/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite',
    );
    expect(buildTeamInviteUrl(makeAccount(), { source: 'project_header' })).toBe(
      'https://account.opendesign.ai/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite&source=project_header',
    );
    expect(buildTeamInviteUrl(makeAccount(), { source: 'invalid-source!' })).toBe(
      'https://account.opendesign.ai/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite',
    );
    expect(buildTeamInviteUrl(makeAccount({ consoleUrl: 'https://account.opendesign.ai/settings/' }))).toBe(
      'https://account.opendesign.ai/team?workspaceId=ext-ws-1&invite=auto&workspaceScope=invite',
    );
    expect(buildTeamInviteUrl(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 'p', name: 'P', role: 'owner', externalWorkspaceId: null } }))).toBeNull();
    expect(buildTeamConsoleUrl(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 'p', name: 'P', role: 'owner', externalWorkspaceId: null } }), 'members')).toBeNull();
    expect(buildTeamConsoleUrl(makeAccount({ activeWorkspace: null }), 'create')).toBe(
      'https://account.opendesign.ai/team?workspace=create',
    );
    expect(buildTeamInviteUrl(makeAccount({ consoleUrl: 'javascript:alert(1)' }))).toBeNull();
  });

  it('requires hosted workspace with externalWorkspaceId, checks roles, and hides solo prompts when memberCount >= 2', () => {
    expect(canInviteToWorkspace(makeAccount())).toBe(true);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'admin', externalWorkspaceId: 'ext-ws-2' } }))).toBe(true);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'owner', externalWorkspaceId: null } }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: null }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: undefined }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'editor', externalWorkspaceId: 'ext-ws-2' } }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'viewer', externalWorkspaceId: 'ext-ws-2' } }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'owner', externalWorkspaceId: 'ext-ws-2', effectiveWriteAccess: 'read_only' } }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'admin', externalWorkspaceId: 'ext-ws-2', effectiveWriteAccess: 'read_only' } }))).toBe(false);
    expect(canInviteToWorkspace(makeAccount({ state: 'signed-out' }))).toBe(false);

    expect(shouldShowSoloTeamInvitePrompt(makeAccount())).toBe(true);
    expect(shouldShowSoloTeamInvitePrompt(makeAccount({ activeWorkspace: null }))).toBe(false);
    expect(shouldShowSoloTeamInvitePrompt(makeAccount({
      activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'owner', externalWorkspaceId: 'ext-ws-1', memberCount: 1 },
    }))).toBe(true);
    expect(shouldShowSoloTeamInvitePrompt(makeAccount({
      activeWorkspace: { id: 'ws-1', slug: 't', name: 'T', role: 'owner', externalWorkspaceId: 'ext-ws-1', memberCount: 2 },
    }))).toBe(false);
  });

  it('persists and respects 14-day cooldown dismissal', () => {
    const key = TEAM_INVITE_COOLDOWN_KEYS.exportBanner;
    expect(isInvitePromptDismissed(key)).toBe(false);
    dismissInvitePrompt(key, 14);
    expect(isInvitePromptDismissed(key)).toBe(true);
    safeLocalStorage()?.setItem(key, String(Date.now() - 1000));
    expect(isInvitePromptDismissed(key)).toBe(false);
  });
});
