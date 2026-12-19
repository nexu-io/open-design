import { describe, expect, it } from 'vitest';
import {
  createScopedVelaTeamProjectCatalogClientCache,
  createVelaCliTeamProjectCatalog,
  createVelaCliTeamProjectCatalogClient,
  shouldUseVelaCliTeamProjectCatalog,
} from '../src/collab/vela-cli-team-projects.js';

describe('Vela CLI team-project catalog adapter', () => {
  it('gets one project through the exact workspace-scoped command', async () => {
    const calls: Array<{
      args: string[];
      workspaceId: string | undefined;
    }> = [];
    const catalog = createVelaCliTeamProjectCatalog({
      run: async (args, workspaceId) => {
        calls.push({ args, workspaceId });
        return JSON.stringify({
          projectId: 'p1',
          ownerMemberId: 'wm-owner',
          displayName: 'Electric Studio 2',
          syncState: 'synced',
          createdAt: '2026-07-01T00:00:00.000Z',
          updatedAt: '2026-07-02T00:00:00.000Z',
        });
      },
    });

    await expect(catalog.get('p1', 'team-captured')).resolves.toMatchObject({
      projectId: 'p1',
      ownerMemberId: 'wm-owner',
      name: 'Electric Studio 2',
    });
    expect(calls).toEqual([
      {
        args: ['get', 'p1', '--json'],
        workspaceId: 'team-captured',
      },
    ]);
  });

  it('returns null for an authoritative not-found without listing', async () => {
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      run: async (args) => {
        calls.push(args);
        throw new Error(
          'get team project: API request failed with status 404: team_project_not_found',
        );
      },
    });

    await expect(catalog.get('missing', 'team-1')).resolves.toBeNull();
    expect(calls).toEqual([['get', 'missing', '--json']]);
  });

  it('caches exact-command capability fallback but not authorization failures', async () => {
    const capabilityCalls: string[][] = [];
    const capabilityCatalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        capabilityCalls.push(args);
        if (args[0] === 'get') {
          throw new Error('unknown command "get" for "team-projects"');
        }
        return JSON.stringify({
          projects: [
            {
              projectId: 'p1',
              ownerMemberId: 'wm-owner',
              syncState: 'synced',
              createdAt: '2026-07-01T00:00:00.000Z',
              updatedAt: '2026-07-01T00:00:00.000Z',
            },
          ],
        });
      },
    });

    await expect(capabilityCatalog.get('p1', 'team-1')).resolves.toMatchObject({
      projectId: 'p1',
    });
    await expect(capabilityCatalog.get('p1', 'team-1')).resolves.toMatchObject({
      projectId: 'p1',
    });
    expect(capabilityCalls).toEqual([
      ['get', 'p1', '--json'],
      ['list'],
      ['list'],
    ]);

    for (const message of [
      'get team project: API request failed with status 401: unauthenticated',
      'get team project: API request failed with status 403: workspace_forbidden',
      'get team project: API request failed with status 500',
      'connect ECONNRESET',
    ]) {
      let calls = 0;
      const catalog = createVelaCliTeamProjectCatalog({
        run: async () => {
          calls += 1;
          throw new Error(message);
        },
      });
      await expect(catalog.get('p1', 'team-1')).rejects.toThrow(message);
      await expect(catalog.get('p1', 'team-1')).rejects.toThrow(message);
      expect(calls).toBe(2);
    }
  });

  it('treats only a code-less API 404 as an old endpoint capability miss', async () => {
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'get') {
          throw new Error('get team project: API request failed with status 404');
        }
        return JSON.stringify({
          projects: [
            {
              projectId: 'p1',
              ownerMemberId: 'wm-owner',
              syncState: 'synced',
              createdAt: '2026-07-01T00:00:00.000Z',
              updatedAt: '2026-07-01T00:00:00.000Z',
            },
          ],
        });
      },
    });

    await expect(catalog.get('p1', 'team-1')).resolves.toMatchObject({
      projectId: 'p1',
    });
    expect(calls).toEqual([['get', 'p1', '--json'], ['list']]);
  });

  it('uses an explicitly captured workspace for an authoritative list', async () => {
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args, workspaceId) => {
        expect(args).toEqual(['list']);
        expect(workspaceId).toBe('team-captured');
        return JSON.stringify({ projects: [] });
      },
    });

    await expect(catalog.list('team-captured')).resolves.toEqual([]);
  });

  it('rejects catalog rows from another workspace before exposing a Personal member’s list or exact lookup', async () => {
    const foreign = {
      workspaceId: 'foreign-team', projectId: 'foreign-project', ownerMemberId: 'foreign-owner',
      syncState: 'synced', createdAt: '2026-07-01T00:00:00.000Z',
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => JSON.stringify(args[0] === 'list'
        ? { workspaceId: 'personal-workspace', projects: [foreign] }
        : foreign),
    });
    await expect(catalog.list('personal-workspace')).rejects.toThrow('workspace mismatch');
    await expect(catalog.get('foreign-project', 'personal-workspace')).rejects.toThrow('workspace mismatch');
  });

  it('keeps the rich membership list on its explicit principal when active workspace switches during capability detection', async () => {
    let activeWorkspaceId = 'team-a';
    const calls: Array<{ args: string[]; workspaceId: string | undefined }> = [];
    const client = createVelaCliTeamProjectCatalogClient({
      supportsTeamProjects: async () => {
        activeWorkspaceId = 'team-b';
        return true;
      },
      run: async (args, workspaceId) => {
        calls.push({ args, workspaceId });
        return JSON.stringify({ projects: [] });
      },
    });

    await expect(client.list({
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member',
      lifecycleState: 'active',
    })).resolves.toEqual([]);

    expect(activeWorkspaceId).toBe('team-b');
    expect(calls).toEqual([{ args: ['list'], workspaceId: 'team-a' }]);
  });

  it('keeps the catalog revision separate from the owner project metadata timestamp', async () => {
    const client = createVelaCliTeamProjectCatalogClient({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [{
          id: 'catalog-row-1',
          workspaceId: 'team-a',
          projectId: 'project-a',
          resourceId: 'resource-a',
          ownerMemberId: 'owner-a',
          displayName: 'Renamed by owner',
          syncState: 'synced',
          createdAt: '2026-08-01T00:00:00.000Z',
          // Catalog retries can restamp this row long after the human edit.
          updatedAt: '2026-08-04T09:30:00.000Z',
          metadata: { updatedAt: 1785776400000 },
        }],
      }),
    });

    await expect(client.list({
      memberId: 'reader-a',
      teamId: 'team-a',
      role: 'member',
      lifecycleState: 'active',
    })).resolves.toEqual([
      expect.objectContaining({
        projectId: 'project-a',
        displayName: 'Renamed by owner',
        updatedAt: '2026-08-04T09:30:00.000Z',
        originProjectUpdatedAt: 1785776400000,
      }),
    ]);
  });

  it('partitions cached client reads by the complete captured principal', async () => {
    const calls: string[] = [];
    const cached = createScopedVelaTeamProjectCatalogClientCache({
      list: async (principal) => {
        calls.push(principal.teamId);
        return [];
      },
      upsert: async () => null,
    });
    const principalA = {
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    const principalB = {
      memberId: 'member-b',
      teamId: 'team-b',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };

    await cached.list(principalA);
    await cached.list(principalB);
    await cached.list(principalA);

    expect(calls).toEqual(['team-a', 'team-b']);
  });

  it('drops the exact cached project list after a successful upsert', async () => {
    const principal = {
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    let projectIds = ['project-before'];
    let listCalls = 0;
    const cached = createScopedVelaTeamProjectCatalogClientCache({
      list: async () => {
        listCalls += 1;
        return projectIds.map((projectId) => ({
          id: `row-${projectId}`,
          workspaceId: principal.teamId,
          projectId,
          resourceId: `resource-${projectId}`,
          ownerMemberId: principal.memberId,
          displayName: projectId,
          syncState: 'synced' as const,
          lastSyncedVersionId: null,
          createdAt: '2026-07-01T00:00:00.000Z',
          originProjectUpdatedAt: null,
          updatedAt: '2026-07-01T00:00:00.000Z',
          access: {
            canView: true,
            canComment: true,
            canEdit: false,
            frozen: false,
          },
        }));
      },
      upsert: async (input) => {
        projectIds = [input.projectId];
        return null;
      },
    });

    await expect(cached.list(principal)).resolves.toMatchObject([
      { projectId: 'project-before' },
    ]);
    await cached.upsert({
      projectId: 'project-after',
      resourceId: 'resource-project-after',
    }, principal);
    await expect(cached.list(principal)).resolves.toMatchObject([
      { projectId: 'project-after' },
    ]);
    expect(listCalls).toBe(2);
  });

  it('drops every principal after an external catalog mutation', async () => {
    const calls: string[] = [];
    const cached = createScopedVelaTeamProjectCatalogClientCache({
      list: async (principal) => {
        calls.push(principal.teamId);
        return [];
      },
      upsert: async () => null,
    });
    const principalA = {
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    const principalB = {
      memberId: 'member-b',
      teamId: 'team-b',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };

    await cached.list(principalA);
    await cached.list(principalB);
    cached.invalidate();
    await cached.list(principalA);
    await cached.list(principalB);

    expect(calls).toEqual(['team-a', 'team-b', 'team-a', 'team-b']);
  });

  it('drops every member cache in one exact Workspace without evicting another Workspace', async () => {
    const calls: string[] = [];
    const cached = createScopedVelaTeamProjectCatalogClientCache({
      list: async (principal) => {
        calls.push(`${principal.teamId}:${principal.memberId}`);
        return [];
      },
      upsert: async () => null,
    });
    const principalA1 = {
      memberId: 'member-a1', teamId: 'team-a', role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    const principalA2 = {
      memberId: 'member-a2', teamId: 'team-a', role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    const principalB = {
      memberId: 'member-b', teamId: 'team-b', role: 'member' as const,
      lifecycleState: 'active' as const,
    };

    await cached.list(principalA1);
    await cached.list(principalA2);
    await cached.list(principalB);
    cached.invalidateWorkspace('team-a');
    await cached.list(principalA1);
    await cached.list(principalA2);
    await cached.list(principalB);

    expect(calls).toEqual([
      'team-a:member-a1', 'team-a:member-a2', 'team-b:member-b',
      'team-a:member-a1', 'team-a:member-a2',
    ]);
  });

  it('rejects a rich catalog with rows outside the explicit workspace as incomplete', async () => {
    const client = createVelaCliTeamProjectCatalogClient({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [
          {
            id: 'row-b',
            workspaceId: 'team-b',
            projectId: 'project-b',
            resourceId: 'resource-b',
            ownerMemberId: 'member-b',
            syncState: 'synced',
            createdAt: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          },
        ],
      }),
    });

    await expect(client.list({
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member',
      lifecycleState: 'active',
    })).rejects.toThrow(/incomplete team project catalog/);
  });

  it('rejects a partially parseable rich catalog instead of treating dropped rows as confirmed absence', async () => {
    const client = createVelaCliTeamProjectCatalogClient({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [
          {
            id: 'row-valid',
            workspaceId: 'team-a',
            projectId: 'project-valid',
            resourceId: 'resource-valid',
            ownerMemberId: 'member-a',
            syncState: 'synced',
            createdAt: '2026-07-01T00:00:00.000Z',
            updatedAt: '2026-07-01T00:00:00.000Z',
          },
          {
            id: 'row-malformed',
            workspaceId: 'team-a',
            projectId: 'project-malformed',
          },
        ],
      }),
    });

    await expect(client.list({
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member',
      lifecycleState: 'active',
    })).rejects.toThrow(/incomplete team project catalog/);
  });

  it('keeps catalog upsert and remove on their explicit principal across capability awaits', async () => {
    let activeWorkspaceId = 'team-a';
    const calls: Array<{ args: string[]; workspaceId: string | undefined }> = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: async () => {
        activeWorkspaceId = 'team-b';
        return true;
      },
      run: async (args, workspaceId) => {
        calls.push({ args, workspaceId });
        return '';
      },
    });
    const principal = {
      memberId: 'member-a',
      teamId: 'team-a',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };

    await catalog.upsert({ projectId: 'project-a' }, principal);
    activeWorkspaceId = 'team-a';
    await catalog.remove('project-a', principal);

    expect(calls).toEqual([
      {
        args: ['upsert', 'project-a', '--resource-id', 'project-project-a'],
        workspaceId: 'team-a',
      },
      {
        args: ['remove', 'project-a'],
        workspaceId: 'team-a',
      },
    ]);
  });

  it('maps list output into team-project DTOs', async () => {
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args, workspaceId) => {
        expect(args).toEqual(['list']);
        expect(workspaceId).toBe('team-selected');
        return JSON.stringify({
          projects: [
            {
              projectId: 'p1',
              ownerMemberId: 'wm-owner',
              displayName: 'Electric Studio 2',
              syncState: 'synced',
              metadata: {
                skillId: 'deck-builder',
                designSystemId: 'ds-emerald',
                createdAt: 1719820800000,
                updatedAt: 1719907200000,
                metadata: { kind: 'deck', entryFile: 'index.html' },
              },
              createdAt: '2026-07-01T00:00:00.000Z',
              updatedAt: '2026-07-02T00:00:00.000Z',
            },
          ],
        });
      },
    });

    await expect(catalog.list('team-selected')).resolves.toEqual([
      {
        projectId: 'p1',
        ownerMemberId: 'wm-owner',
        sharedAt: '2026-07-01T00:00:00.000Z',
        name: 'Electric Studio 2',
        skillId: 'deck-builder',
        designSystemId: 'ds-emerald',
        createdAt: 1719820800000,
        updatedAt: 1719907200000,
        metadata: { kind: 'deck', entryFile: 'index.html' },
      },
    ]);
  });

  it('uses published availability instead of the latest sync attempt for display', async () => {
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [
          {
            projectId: 'pending',
            ownerMemberId: 'wm-owner',
            displayName: 'Pending Upload',
            syncState: 'pending_upload',
            publishedVersionId: null,
            createdAt: '2026-07-01T00:00:00.000Z',
          },
          {
            projectId: 'failed',
            ownerMemberId: 'wm-owner',
            displayName: 'Last Published Version',
            syncState: 'failed',
            publishedVersionId: 'version-1',
            createdAt: '2026-07-01T00:00:00.000Z',
          },
          {
            projectId: 'synced',
            ownerMemberId: 'wm-owner',
            displayName: 'Ready Project',
            syncState: 'synced',
            publishedVersionId: 'version-2',
            createdAt: '2026-07-01T00:00:00.000Z',
          },
        ],
      }),
    });

    await expect(catalog.list('team-selected')).resolves.toEqual([
      {
        projectId: 'failed',
        ownerMemberId: 'wm-owner',
        sharedAt: '2026-07-01T00:00:00.000Z',
        name: 'Last Published Version',
        createdAt: Date.parse('2026-07-01T00:00:00.000Z'),
      },
      {
        projectId: 'synced',
        ownerMemberId: 'wm-owner',
        sharedAt: '2026-07-01T00:00:00.000Z',
        name: 'Ready Project',
        createdAt: Date.parse('2026-07-01T00:00:00.000Z'),
      },
    ]);
  });

  it('keeps old Vela responses compatible without treating a first failed publish as readable', async () => {
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [
          {
            projectId: 'legacy-minimal',
            ownerMemberId: 'wm-owner',
            createdAt: '2026-07-01T00:00:00.000Z',
          },
          {
            projectId: 'legacy-failed-after-success',
            ownerMemberId: 'wm-owner',
            syncState: 'failed',
            lastSyncedVersionId: 'version-1',
            createdAt: '2026-07-01T00:00:00.000Z',
          },
          {
            projectId: 'legacy-first-failure',
            ownerMemberId: 'wm-owner',
            syncState: 'failed',
            lastSyncedVersionId: null,
            createdAt: '2026-07-01T00:00:00.000Z',
          },
          {
            projectId: 'legacy-synced',
            ownerMemberId: 'wm-owner',
            syncState: 'synced',
            lastSyncedVersionId: null,
            createdAt: '2026-07-01T00:00:00.000Z',
          },
        ],
      }),
    });

    await expect(catalog.list('team-selected')).resolves.toEqual([
      expect.objectContaining({ projectId: 'legacy-minimal' }),
      expect.objectContaining({ projectId: 'legacy-failed-after-success' }),
      expect.objectContaining({ projectId: 'legacy-synced' }),
    ]);
  });

  it('preserves whether publishedVersionId is absent, null, or a version id', async () => {
    const client = createVelaCliTeamProjectCatalogClient({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        projects: [
          {
            id: 'legacy', workspaceId: 'team-a', projectId: 'legacy',
            resourceId: 'resource-legacy', ownerMemberId: 'owner', syncState: 'synced',
            createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z',
          },
          {
            id: 'empty', workspaceId: 'team-a', projectId: 'empty',
            resourceId: 'resource-empty', ownerMemberId: 'owner', syncState: 'failed',
            publishedVersionId: null,
            createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z',
          },
          {
            id: 'published', workspaceId: 'team-a', projectId: 'published',
            resourceId: 'resource-published', ownerMemberId: 'owner', syncState: 'failed',
            publishedVersionId: 'version-1',
            createdAt: '2026-07-01T00:00:00.000Z', updatedAt: '2026-07-01T00:00:00.000Z',
          },
        ],
      }),
    });

    const records = await client.list({
      memberId: 'reader', teamId: 'team-a', role: 'member', lifecycleState: 'active',
    });
    expect(records[0]).not.toHaveProperty('publishedVersionId');
    expect(records[1]).toHaveProperty('publishedVersionId', null);
    expect(records[2]).toHaveProperty('publishedVersionId', 'version-1');
  });

  it('uses Vela team-project commands for upsert and remove', async () => {
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return args[0] === 'remove' ? '{"ok":true}' : '{}';
      },
    });
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };

    await catalog.upsert({
      projectId: 'p1',
      displayName: 'Electric Studio 2',
      syncState: 'pending_upload',
      lastSyncedVersionId: 'v2',
      metadata: {
        skillId: 'deck-builder',
        designSystemId: 'ds-emerald',
        metadata: { kind: 'deck' },
      },
    }, principal);
    await catalog.remove('p1', principal);

    expect(calls).toEqual([
      [
        'upsert',
        'p1',
        '--resource-id',
        'project-p1',
        '--display-name',
        'Electric Studio 2',
        '--sync-state',
        'pending_upload',
        '--last-synced-version-id',
        'v2',
        '--metadata-json',
        JSON.stringify({
          skillId: 'deck-builder',
          designSystemId: 'ds-emerald',
          metadata: { kind: 'deck' },
        }),
      ],
      ['remove', 'p1'],
    ]);
  });

  it('rejects a null remove answer when get still reads the row', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' });
        }
        return '{}';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get']);
  });

  it('does not short-circuit on get not-found when list still finds the row', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('Command failed: vela team-projects get p1 --json\nError: API request failed with status 404: team_project_not_found\n');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [{ projectId: 'p1', workspaceId: 'team-1', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' }] });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('treats a null remove answer as success only when list also has no row', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [] });
      },
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('falls back to the catalog list when get is unavailable and still finds the row', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') throw new Error('unknown command "get"');
        return JSON.stringify({ workspaceId: 'team-1', projects: [{ projectId: 'p1', workspaceId: 'team-1', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' }] });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
  });

  it('reports unverified when get returns a row from another workspace', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        return JSON.stringify({ projectId: 'p1', workspaceId: 'team-2', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('reports unverified when neither get nor list can settle the row', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const unreadable = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return 'warning: deprecated flag\n{"ok":true,"project":null}';
        throw new Error('network unreachable');
      },
    });
    const refused = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({ ok: false, error: 'forbidden' }),
    });

    await expect(unreadable.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    await expect(refused.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('still finds a display-filtered failed row without a published version', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            syncState: 'failed',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    // The display list drops this row (failed sync, no readable published
    // version); the raw catalog read must still prove the row survived.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
  });

  it('still finds a row the display list hides for visibility', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'private',
            publishedVersionId: 'version-1',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
  });

  it('reports unverified when the raw catalog response cannot be trusted', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const noProjects = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1' });
      },
    });
    const foreignWorkspace = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-2', projects: [] });
      },
    });
    const unparseableRow = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: ['p1'] });
      },
    });

    // A missing `projects` array must never read as an empty catalog.
    await expect(noProjects.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    await expect(foreignWorkspace.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    await expect(unparseableRow.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('treats a level-tagged project:null and a real row as a conflict', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"level":"warn","project":null}\n{"ok":true,"project":{"projectId":"p1"}}\n';
      },
    });

    // The level-tagged record still carries a verdict field, so its null is
    // not dropped: null vs a row is a conflict, not a success.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('treats an earlier unlabeled ok:false and a later ok:true as ambiguous', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () =>
        '{"ok":false,"error":"retrying"}\n{"ok":true,"project":{"projectId":"p1"}}\n',
    });

    // Without a diagnostic `level`, both records are verdicts. Guessing which
    // one is real would hide either a failure or a false success.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('treats an explicit failure verdict as unverified before any null confirmation', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return JSON.stringify({ ok: false, project: null });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    // `ok: false` wins outright; the null field must not trigger a read that
    // could downgrade the failure into an idempotent success.
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('keeps a plain-text success that mentions a workspace-like brace', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => 'removed p1 from team {team-1}\n',
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('keeps a plain-text success that mentions the word project', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => 'removed p1; "project" metadata refreshed\n',
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('ignores a trailing diagnostic ok:false after a real success', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":true,"project":{"projectId":"p1"}}\n{"level":"warn","ok":false,"message":"cache stale"}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('ignores a trailing diagnostic ok:true after a real failure', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":false,"error":"forbidden"}\n{"level":"warn","ok":true}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('refuses to guess when non-diagnostic ok verdicts disagree', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":true,"project":{"projectId":"p1"}}\n{"ok":false,"error":"partial"}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('treats a non-boolean ok as ambiguous rather than success', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => '{"ok":"false"}\n',
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('reports unverified when the list envelope is a failure', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        // A failure envelope that still carries an empty `projects` array must
        // not read as an empty catalog; only `ok: false` decides this.
        return JSON.stringify({ ok: false, projects: [] });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('passes the confirmation budget to get/list and treats timeouts as unverified', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const seenTimeouts: number[] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args, _workspaceId, options) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        seenTimeouts.push(options?.timeoutMs ?? -1);
        throw new Error(`vela command timed out after ${options?.timeoutMs}ms`);
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(seenTimeouts).toEqual([15_000, 15_000]);
  });

  it('merges same-valued ok records and keeps project:null', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') {
          return '{"ok":true,"project":null}\n{"ok":true,"message":"cache stale"}\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'team',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    // The second record carries no `project`; it must not erase the null and
    // turn the answer into success without a catalog read.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('treats null and a concrete project as a conflict in both orders', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const orders = [
      '{"ok":true,"project":null}\n{"ok":true,"project":{"projectId":"p1"}}\n',
      '{"ok":true,"project":{"projectId":"p1"}}\n{"ok":true,"project":null}\n',
    ];

    for (const stdout of orders) {
      const calls: string[][] = [];
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          if (args[0] === 'remove') return stdout;
          if (args[0] === 'get') {
            throw new Error('API request failed with status 404: team_project_not_found');
          }
          return JSON.stringify({ workspaceId: 'team-1', projects: [] });
        },
      });

      await expect(catalog.remove('p1', principal)).rejects.toThrow(
        'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
      );
      // A conflicting pair must not trigger a read that could pick a side.
      expect(calls).toEqual([['remove', 'p1']]);
    }
  });

  it('keeps a lone project:null reading the catalog for all three outcomes', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalogWith = (
      get: () => string,
      list: () => string,
    ) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') return get();
        return list();
      },
    });
    const row = JSON.stringify({
      workspaceId: 'team-1',
      projects: [{
        projectId: 'p1',
        workspaceId: 'team-1',
        ownerMemberId: 'member-owner',
        visibility: 'team',
        createdAt: '2026-07-01T00:00:00.000Z',
      }],
    });
    const notFound = () => {
      throw new Error('API request failed with status 404: team_project_not_found');
    };
    const unreachable = () => {
      throw new Error('network unreachable');
    };

    await expect(catalogWith(notFound, () => row).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    await expect(
      catalogWith(notFound, () => JSON.stringify({ workspaceId: 'team-1', projects: [] }))
        .remove('p1', principal),
    ).resolves.toBeUndefined();
    await expect(catalogWith(unreachable, unreachable).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('merges same-valued ok records that carry the same project object', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const rows = [
      '{"ok":true,"project":{"projectId":"p1","workspaceId":"team-1"}}\n',
      '{"project":{"workspaceId":"team-1","projectId":"p1"},"ok":true}\n',
    ];

    for (const stdout of rows) {
      const calls: string[][] = [];
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          return `${stdout}{"ok":true,"project":{"projectId":"p1","workspaceId":"team-1"}}\n`;
        },
      });

      // Key order differs between the two records; equality is structural.
      await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
      expect(calls).toEqual([['remove', 'p1']]);
    }
  });

  it('merges same-valued ok records that carry no project', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => '{"ok":true}\n{"ok":true,"message":"cache stale"}\n',
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('merges an ok answer with a project-only null in both orders', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const orders = [
      '{"ok":true}\n{"project":null}\n',
      '{"project":null}\n{"ok":true}\n',
    ];
    const row = JSON.stringify({
      workspaceId: 'team-1',
      projects: [{
        projectId: 'p1',
        workspaceId: 'team-1',
        ownerMemberId: 'member-owner',
        visibility: 'team',
        createdAt: '2026-07-01T00:00:00.000Z',
      }],
    });
    const notFound = () => {
      throw new Error('API request failed with status 404: team_project_not_found');
    };

    for (const stdout of orders) {
      const calls: string[][] = [];
      const catalogWith = (list: () => string) => createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          if (args[0] === 'remove') return stdout;
          if (args[0] === 'get') return notFound();
          return list();
        },
      });

      // The project-only null must survive the merge and force a read.
      await expect(catalogWith(() => row).remove('p1', principal)).rejects.toThrow(
        'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      );
      expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);

      calls.length = 0;
      await expect(
        catalogWith(() => JSON.stringify({ workspaceId: 'team-1', projects: [] }))
          .remove('p1', principal),
      ).resolves.toBeUndefined();
      expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
    }
  });

  it('treats ok plus conflicting project-only records as unverified', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":true}\n{"project":null}\n{"project":{"projectId":"p1"}}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('confirms a lone project-only null through get/list', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalogWith = (
      get: () => string,
      list: () => string,
    ) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return '{"project":null}\n';
        if (args[0] === 'get') return get();
        return list();
      },
    });
    const row = JSON.stringify({
      workspaceId: 'team-1',
      projects: [{
        projectId: 'p1',
        workspaceId: 'team-1',
        ownerMemberId: 'member-owner',
        visibility: 'team',
        createdAt: '2026-07-01T00:00:00.000Z',
      }],
    });
    const notFound = () => {
      throw new Error('API request failed with status 404: team_project_not_found');
    };
    const unreachable = () => {
      throw new Error('network unreachable');
    };

    await expect(catalogWith(notFound, () => row).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    await expect(
      catalogWith(notFound, () => JSON.stringify({ workspaceId: 'team-1', projects: [] }))
        .remove('p1', principal),
    ).resolves.toBeUndefined();
    await expect(catalogWith(unreachable, unreachable).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
  });

  it('falls back to the raw list when get returns conflicting workspaces', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const row = JSON.stringify({
      workspaceId: 'team-1',
      projects: [{
        projectId: 'p1',
        workspaceId: 'team-1',
        ownerMemberId: 'member-owner',
        visibility: 'team',
        createdAt: '2026-07-01T00:00:00.000Z',
      }],
    });
    const catalogWith = (list: () => string) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          return '{"projectId":"p1","workspaceId":"team-1","project":null}\n'
            + '{"projectId":"p1","workspaceId":"team-2","project":null}\n';
        }
        return list();
      },
    });

    // A conflicted get answer is not trusted as a row; the workspace-scoped
    // raw list is the authority. It decides instead of assuming a workspace.
    await expect(catalogWith(() => row).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    await expect(
      catalogWith(() => JSON.stringify({ workspaceId: 'team-1', projects: [] }))
        .remove('p1', principal),
    ).resolves.toBeUndefined();
  });

  it('falls back to the raw list when get returns conflicting project ids', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const row = JSON.stringify({
      workspaceId: 'team-1',
      projects: [{
        projectId: 'p1',
        workspaceId: 'team-1',
        ownerMemberId: 'member-owner',
        visibility: 'team',
        createdAt: '2026-07-01T00:00:00.000Z',
      }],
    });
    const catalogWith = (list: () => string) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          return '{"projectId":"p1","workspaceId":"team-1","project":null}\n'
            + '{"projectId":"p2","workspaceId":"team-1","project":null}\n';
        }
        return list();
      },
    });

    await expect(catalogWith(() => row).remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    await expect(
      catalogWith(() => JSON.stringify({ workspaceId: 'team-1', projects: [] }))
        .remove('p1', principal),
    ).resolves.toBeUndefined();
  });

  it('keeps __proto__ from touching a prototype during merge', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () =>
        '{"__proto__":{"polluted":true},"ok":true,"project":{"projectId":"p1"}}\n'
        + '{"ok":true,"project":{"projectId":"p1"}}\n',
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
    expect(({} as { polluted?: unknown }).polluted).toBeUndefined();
  });

  it('ignores diagnostic levels regardless of case, whitespace, and numeric pino levels', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };

    for (const level of [' WARN ', 'warning', 10, 40, 50, 60]) {
      const calls: string[][] = [];
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          return '{"ok":true,"project":{"projectId":"p1"}}\n'
            + `{"level":${JSON.stringify(level)},"ok":false}\n`;
        },
      });

      await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
      expect(calls).toEqual([['remove', 'p1']]);
    }
  });

  it('does not extract a nested project object from a pretty-printed line', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{\n'
          + '  "ok": true,\n'
          + '  "project": {"projectId": "p1"},\n'
          + '  "metadata": {"project": null}\n'
          + '}\n';
      },
    });

    // The nested `{"project": null}` inside metadata is not a second verdict.
    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('does not promote a nested project object out of pretty-printed output', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{\n'
          + '  "error": "forbidden",\n'
          + '  "metadata": [\n'
          + '    {"project": {"projectId": "p1"}}\n'
          + '  ]\n'
          + '}\n';
      },
    });

    // The whole output parses, so the nested project array entry is metadata,
    // not a verdict; no get/list read may turn it into success.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('does not confirm a nested project null in pretty-printed output', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{\n'
          + '  "ok": true,\n'
          + '  "metadata": [\n'
          + '    {"project": null}\n'
          + '  ]\n'
          + '}\n';
      },
    });

    // The top-level verdict carries no project null, so this must not become
    // an INCOMPLETE confirmation read.
    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('does not promote a nested project object when pretty output has a text suffix', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{\n'
          + '  "error": "forbidden",\n'
          + '  "metadata": [\n'
          + '    {"project": {"projectId": "p1"}}\n'
          + '  ]\n'
          + '}\n'
          + 'done in 12ms\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('confirms a pretty-printed project:null followed by text output', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') {
          return '{\n  "ok": true,\n  "project": null\n}\ndone in 12ms\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'team',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('confirms a pretty-printed result followed by a JSON warning object', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') {
          return '{\n  "ok": true,\n  "project": null\n}\n'
            + '{"level":"warn","message":"cache stale"}\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'team',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('reads a verdict between a text prefix and a text suffix', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') {
          return 'warning: token refreshed\n{"ok":true,"project":null}\ndone in 12ms\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'team',
            createdAt: '2026-07-01T00:00:00.000Z',
          }],
        });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('reads line-oriented multi-object output with a leading warning', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') {
          return '{"level":"warn","message":"deprecated"}\n{"ok":true,"project":null}\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [] });
      },
    });

    // The warning is filtered, the project null survives, and the empty list
    // makes the retry idempotent.
    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('treats two different concrete project objects as a conflict', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":true,"project":{"projectId":"p1"}}\n{"ok":true,"project":{"projectId":"p2"}}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('compares project values structurally', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const cases: Array<{ stdout: string; outcome: 'success' | 'unverified' }> = [
      {
        stdout: '{"ok":true,"project":{"tags":["a","b"]}}\n{"ok":true,"project":{"tags":["b","a"]}}\n',
        outcome: 'unverified',
      },
      {
        stdout: '{"ok":true,"project":{"version":1}}\n{"ok":true,"project":{"version":"1"}}\n',
        outcome: 'unverified',
      },
      {
        // JSON `1` and `1.0` parse to the same number.
        stdout: '{"ok":true,"project":{"version":1}}\n{"ok":true,"project":{"version":1.0}}\n',
        outcome: 'success',
      },
    ];

    for (const { stdout, outcome } of cases) {
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async () => stdout,
      });
      if (outcome === 'success') {
        await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
      } else {
        await expect(catalog.remove('p1', principal)).rejects.toThrow(
          'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
        );
      }
    }
  });

  it('reads a single-line get row once after candidate dedupe', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') {
          return JSON.stringify({
            projectId: 'p1',
            workspaceId: 'team-1',
            ownerMemberId: 'member-owner',
            visibility: 'team',
            createdAt: '2026-07-01T00:00:00.000Z',
          });
        }
        throw new Error('network unreachable');
      },
    });

    // Without dedupe the single get row parses twice, the fallback sees two
    // records, and the answer is only decided by the (unreachable) list.
    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get']);
  });

  it('prefers the verdict object over a trailing JSON warning line', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') {
          return '{"ok":true,"project":null}\n{"level":"warn","message":"cache stale"}\n';
        }
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [{ projectId: 'p1', workspaceId: 'team-1', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' }] });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
  });

  it('treats truncated JSON as unverified and keeps plain-text legacy output', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const truncated = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => '{"ok":true,"project":null',
    });
    const warningOnly = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => '{"level":"warn","message":"no verdict"}',
    });
    const legacy = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => 'removed p1\n',
    });
    const silent = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => '',
    });

    await expect(truncated.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    await expect(warningOnly.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    await expect(legacy.remove('p1', principal)).resolves.toBeUndefined();
    await expect(silent.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('accepts a remove that returns the deleted row or an ok answer without project', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const deleted = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({
        ok: true,
        project: { projectId: 'p1', workspaceId: 'team-1' },
      }),
    });
    const noProjectKey = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async () => JSON.stringify({ ok: true }),
    });

    await expect(deleted.remove('p1', principal)).resolves.toBeUndefined();
    await expect(noProjectKey.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('reads a multi-line null remove answer after a warning prefix', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') {
          return 'warning: token refreshed\n{\n  "ok": true,\n  "project": null\n}\n';
        }
        return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1', ownerMemberId: 'member-owner', visibility: 'team', createdAt: '2026-07-01T00:00:00.000Z' });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
  });

  it('falls back to vela resource shared when the CLI lacks team-projects', async () => {
    const scopedId = `project-${Buffer.from(
      JSON.stringify(['team-1', 'member-owner', 'p-fallback']),
      'utf8',
    ).toString('base64url')}`;
    const teamCalls: string[][] = [];
    const resourceCalls: string[][] = [];
    const sharedOutput = JSON.stringify({
      resources: [
        {
          id: scopedId,
          teamId: 'team-1',
          kind: 'project',
          ownerMemberId: 'member-owner',
          metadata: {
            name: 'Fallback Project',
            skillId: 'deck-builder',
            createdAt: 1719820800000,
            updatedAt: 1719907200000,
            metadata: { kind: 'deck' },
          },
          createdAt: '2026-07-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    });
    const options = {
      run: async (args: string[]) => {
        teamCalls.push(args);
        throw new Error('unknown command "team-projects" for "vela"');
      },
      runResource: async (args: string[]) => {
        resourceCalls.push(args);
        return sharedOutput;
      },
    };

    const catalog = createVelaCliTeamProjectCatalog(options);
    await expect(catalog.list('team-1')).resolves.toEqual([
      {
        projectId: 'p-fallback',
        ownerMemberId: 'member-owner',
        sharedAt: '2026-07-01T00:00:00.000Z',
        name: 'Fallback Project',
        skillId: 'deck-builder',
        createdAt: 1719820800000,
        updatedAt: 1719907200000,
        metadata: { kind: 'deck' },
      },
    ]);
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'member' as const,
      lifecycleState: 'active' as const,
    };
    await expect(catalog.upsert({ projectId: 'p-fallback' }, principal)).rejects.toThrow('TEAM_PROJECT_CATALOG_UNAVAILABLE');
    await catalog.remove('p-fallback', principal);
    expect(teamCalls).toEqual([['--help']]);
    expect(resourceCalls).toEqual([['shared', '--json']]);

    const client = createVelaCliTeamProjectCatalogClient(options);
    await expect(client.list(principal)).resolves.toEqual([
      expect.objectContaining({
        workspaceId: 'team-1',
        projectId: 'p-fallback',
        resourceId: scopedId,
        ownerMemberId: 'member-owner',
        displayName: 'Fallback Project',
        syncState: 'synced',
      }),
    ]);
    await expect(client.upsert({
      projectId: 'p-fallback',
      resourceId: scopedId,
    }, principal)).resolves.toBeNull();
    expect(teamCalls).toEqual([['--help'], ['--help']]);
    expect(resourceCalls).toEqual([
      ['shared', '--json'],
      ['shared', '--json'],
    ]);
  });

  it('fails closed when remove prints JSON in a non-object shape', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const cases: string[] = [
      '[{"error":"forbidden"}]',
      '[]',
      '[{"ok":true}]',
      '[{"project":null}]',
      'null',
      '"forbidden"',
      '123',
      'true',
    ];

    for (const stdout of cases) {
      const calls: string[][] = [];
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          return stdout;
        },
      });

      // A printed array or scalar is an answer, not silence, so it neither
      // succeeds nor triggers the confirmation reads.
      await expect(catalog.remove('p1', principal)).rejects.toThrow(
        'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
      );
      expect(calls).toEqual([['remove', 'p1']]);
    }
  });

  it('lets the raw list decide when get answers with an array', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') return '[{"projectId":"p1"}]';
        return JSON.stringify({
          workspaceId: 'team-1',
          projects: [{ projectId: 'p1', workspaceId: 'team-1' }],
        });
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get', 'list']);
  });

  it('ignores pino info-level and unknown string-level log records', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const info = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') {
          return '{"level":30,"message":"starting"}\n{"ok":true,"project":null}\n';
        }
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
        throw new Error('network unreachable');
      },
    });
    const calls: string[][] = [];
    const notice = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"level":"notice","ok":false,"message":"advisory"}\n'
          + '{"ok":true,"project":{"projectId":"p1"}}\n';
      },
    });

    // The info line is a log record; the surviving null still confirms.
    await expect(info.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    // An unknown string level is still a log record, so its `ok:false` cannot
    // veto the real success answer.
    await expect(notice.remove('p1', principal)).resolves.toBeUndefined();
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('tolerates a get row without workspaceId as an older CLI build', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        if (args[0] === 'remove') return JSON.stringify({ ok: true, project: null });
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1' });
        throw new Error('network unreachable');
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(calls.map((args) => args[0])).toEqual(['remove', 'get']);
  });

  it('extracts only complete top-level objects from noisy output', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const cases: Array<{ stdout: string; expected: string }> = [
      {
        // Braces inside a string must not change the nesting depth.
        stdout: 'removed p1\n{"ok":true,"project":null,"message":"braces { } and } here"}\n',
        expected: 'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      },
      {
        // Escaped quotes must not end the string early.
        stdout: 'removed p1\n{"ok":true,"project":null,"message":"say \\"{ok:true}\\""}\n',
        expected: 'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      },
      {
        // A nested object inside a diagnostic is never promoted.
        stdout: '{"level":"warn","meta":{"project":null}}\n{"ok":true,"project":null}\n',
        expected: 'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      },
    ];

    for (const { stdout, expected } of cases) {
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          if (args[0] === 'remove') return stdout;
          if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
          throw new Error('network unreachable');
        },
      });
      await expect(catalog.remove('p1', principal)).rejects.toThrow(expected);
    }
  });

  it('reads a level-tagged verdict instead of discarding it as a log record', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const compactCalls: string[][] = [];
    const compact = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        compactCalls.push(args);
        if (args[0] === 'remove') return '{"level":"info","ok":true,"project":null}';
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
        throw new Error('network unreachable');
      },
    });
    const prefixedCalls: string[][] = [];
    const prefixed = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        prefixedCalls.push(args);
        if (args[0] === 'remove') return 'info: {"level":"info","ok":true,"project":null}';
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
        throw new Error('network unreachable');
      },
    });
    const deletedCalls: string[][] = [];
    const deleted = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        deletedCalls.push(args);
        return '{"level":"warn","ok":true,"project":{"projectId":"p1"}}';
      },
    });

    await expect(compact.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(compactCalls.map((args) => args[0])).toEqual(['remove', 'get']);
    // Same answer behind a text prefix: the scanner finds it and confirms too.
    await expect(prefixed.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    expect(prefixedCalls.map((args) => args[0])).toEqual(['remove', 'get']);
    // A level-tagged answer that already carries the deleted row is success.
    await expect(deleted.remove('p1', principal)).resolves.toBeUndefined();
    expect(deletedCalls).toEqual([['remove', 'p1']]);
  });

  it('confirms a level-tagged project:null when the row is gone', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return '{"level":"info","ok":true,"project":null}';
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [] });
      },
    });

    await expect(catalog.remove('p1', principal)).resolves.toBeUndefined();
  });

  it('keeps a level-tagged project conflict unverified', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const calls: string[][] = [];
    const catalog = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        calls.push(args);
        return '{"ok":true,"project":null}\n'
          + '{"level":"warn","ok":true,"project":{"projectId":"p1"}}\n';
      },
    });

    await expect(catalog.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(calls).toEqual([['remove', 'p1']]);
  });

  it('drops a log line ok when the real answer only carries project', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const withRow = (stdout: string) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return stdout;
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
        throw new Error('network unreachable');
      },
    });
    const withoutRow = (stdout: string) => createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') return stdout;
        if (args[0] === 'get') {
          throw new Error('API request failed with status 404: team_project_not_found');
        }
        return JSON.stringify({ workspaceId: 'team-1', projects: [] });
      },
    });
    const cases = [
      // A log line's `ok:false` cannot turn the null answer into a failure.
      '{"project":null}\n{"level":"warn","ok":false}\n',
      '{"project":null}\n{"level":"warn","ok":false,"project":null}\n',
      // Nor can its `ok:true` turn the null answer into a success.
      '{"project":null}\n{"level":"info","ok":true}\n',
    ];

    for (const stdout of cases) {
      await expect(withRow(stdout).remove('p1', principal)).rejects.toThrow(
        'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      );
      await expect(withoutRow(stdout).remove('p1', principal)).resolves.toBeUndefined();
    }
  });

  it('keeps the real ok answer authoritative next to a level verdict', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };
    const succeeded = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        if (args[0] === 'remove') {
          return '{"ok":true}\n{"level":"warn","ok":false,"project":null}\n';
        }
        if (args[0] === 'get') return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
        throw new Error('network unreachable');
      },
    });
    const failedCalls: string[][] = [];
    const failed = createVelaCliTeamProjectCatalog({
      supportsTeamProjects: () => true,
      run: async (args) => {
        failedCalls.push(args);
        return '{"ok":false}\n{"level":"info","ok":true,"project":null}\n';
      },
    });

    // ok:true wins for the outcome, the level null still forces a read.
    await expect(succeeded.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
    );
    // ok:false is a failure answer; a log line cannot upgrade it.
    await expect(failed.remove('p1', principal)).rejects.toThrow(
      'TEAM_PROJECT_CATALOG_REMOVE_UNVERIFIED',
    );
    expect(failedCalls).toEqual([['remove', 'p1']]);
  });

  it('reads numeric level-tagged verdicts at either end of the pino range', async () => {
    const principal = {
      memberId: 'member-owner',
      teamId: 'team-1',
      role: 'owner' as const,
      lifecycleState: 'active' as const,
    };

    for (const level of [10, 60]) {
      const calls: string[][] = [];
      const catalog = createVelaCliTeamProjectCatalog({
        supportsTeamProjects: () => true,
        run: async (args) => {
          calls.push(args);
          if (args[0] === 'remove') return `{"level":${level},"ok":true,"project":null}`;
          if (args[0] === 'get') {
            return JSON.stringify({ projectId: 'p1', workspaceId: 'team-1' });
          }
          throw new Error('network unreachable');
        },
      });

      await expect(catalog.remove('p1', principal)).rejects.toThrow(
        'TEAM_PROJECT_CATALOG_REMOVE_INCOMPLETE',
      );
      expect(calls.map((args) => args[0])).toEqual(['remove', 'get']);
    }
  });

  it('keeps Vela workspace context authoritative over legacy transport flags', () => {
    expect(shouldUseVelaCliTeamProjectCatalog({
      OD_WORKSPACE_CONTEXT_SOURCE: 'vela',
      OD_TEAM_PROJECTS_TRANSPORT: 'resource-hub',
    })).toBe(true);
  });
});
