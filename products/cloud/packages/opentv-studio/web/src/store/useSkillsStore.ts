import { createStore, useStore, type StoreApi } from 'zustand';
import {
  publicSkillTrackingId,
  type SkillCatalogSourceInfo,
  type SkillCategory,
  type SkillExecutionBoundary,
  type SkillInstallTargetInfo,
  type SkillMediaType,
  type SkillRecord,
} from '@shared/skill-catalog';
import {
  deleteSkill,
  importSkill,
  installAllSkillsToHost,
  installSkillToHost,
  listSkills,
  setSkillEnabled,
  syncSkillsCatalog,
} from '../api/skills';
import type { UiClickElement } from '@shared/tracking-registry';
import { trackUiClick } from '../tracking/tracert';
import { agentDraftScope, currentAgentContext, useAppStore } from './useAppStore';

export interface SkillsState {
  skills: SkillRecord[];
  skillsLoaded: boolean;
  skillsLoading: boolean;
  skillsError: string | null;
  skillSource: SkillCatalogSourceInfo | null;
  skillInstallTargets: SkillInstallTargetInfo[];
  pendingSkillIds: string[];

  refreshSkills: () => Promise<void>;
  syncSkills: () => Promise<void>;
  toggleSkillEnabled: (id: string, enabled: boolean) => Promise<SkillRecord | undefined>;
  installSkill: (id: string, host?: string, force?: boolean) => Promise<boolean>;
  installAllSkills: (host?: string, force?: boolean) => Promise<number>;
  importCustomSkill: (input: {
    sourceDir: string;
    id?: string;
    category?: SkillCategory;
    mediaType?: SkillMediaType;
    executionBoundary?: SkillExecutionBoundary;
    force?: boolean;
  }) => Promise<SkillRecord | undefined>;
  deleteCustomSkill: (id: string) => Promise<boolean>;
  mountSkillForComposer: (id: string, source: 'marketplace' | 'home_slash' | 'agent_slash') => void;
  clearPendingSkills: () => void;
  trackSkillMarketplaceAction: (
    element: UiClickElement<'skill_marketplace'>,
    properties?: Record<string, unknown>,
  ) => void;
}

function createSkillsStore(
  appStore: ReturnType<typeof currentAgentContext>['store'],
  signal: AbortSignal,
): StoreApi<SkillsState> {
  const isZh = () => appStore.getState().locale === 'zh-CN';
  const pushToast = (message: string, kind: 'success' | 'error' | 'info') => {
    if (!signal.aborted) appStore.getState().pushToast(message, kind);
  };

  let sourceGeneration = 0;
  let fallbackToastId: string | undefined;
  async function loadSkills(manual: boolean) {
    const generation = sourceGeneration;
    const { skillsLoading, skillSource: previous } = store.getState();
    if (!manual && skillsLoading) return;
    store.setState({ skillsLoading: true, skillsError: null });
    try {
      const res = await (manual ? syncSkillsCatalog() : listSkills());
      if (signal.aborted || generation !== sourceGeneration) return;
      const current = store.getState().skillSource;
      if (current && current !== previous) {
        // A concurrent response won the race. Compare revisions, not request or fetch times.
        const incoming = Date.parse(res.source.generatedAt ?? '');
        const shown = Date.parse(current.generatedAt ?? '');
        const sameRevision = incoming === shown && res.source.catalogVersion === current.catalogVersion;
        const improvesSource = current.stale && !res.source.stale;
        const confirmsRefresh = manual && Boolean(current.stale) === Boolean(res.source.stale);
        if (!(incoming > shown || (sameRevision && (improvesSource || confirmsRefresh)))) return;
      }
      store.setState({
        skills: res.skills,
        skillsLoaded: true,
        skillsLoading: false,
        skillsError: null,
        skillSource: res.source,
        skillInstallTargets: res.hosts,
      });
      if (fallbackToastId && (manual || !res.source.stale)) {
        appStore.getState().dismissToast(fallbackToastId);
        fallbackToastId = undefined;
      }
      if (!manual) return;
      if (res.source.stale) {
        const cached = res.source.mode === 'cached';
        const message = isZh()
          ? (cached ? '刷新失败，已显示缓存技能' : '刷新失败，已显示内置技能')
          : (cached ? 'Refresh failed. Showing cached skills.' : 'Refresh failed. Showing bundled skills.');
        pushToast(message, 'info');
        fallbackToastId = appStore.getState().toasts.find(t => t.kind === 'info' && t.message === message)?.id;
      } else {
        pushToast(isZh() ? '技能目录已同步' : 'Skills catalog synced', 'success');
      }
    } catch (err) {
      if (signal.aborted || generation !== sourceGeneration || store.getState().skillSource !== previous) return;
      const msg = err instanceof Error ? err.message : (manual ? 'Sync failed' : 'Failed to load skills');
      store.setState({ skillsLoading: false, skillsError: msg });
      if (manual) pushToast(msg, 'error');
    }
  }

  const store = createStore<SkillsState>((set, get) => ({
    skills: [],
    skillsLoaded: false,
    skillsLoading: false,
    skillsError: null,
    skillSource: null,
    skillInstallTargets: [],
    pendingSkillIds: [],

    refreshSkills: () => loadSkills(false),
    syncSkills: () => loadSkills(true),

    toggleSkillEnabled: async (id, enabled) => {
      try {
        const updated = await setSkillEnabled(id, enabled);
        if (signal.aborted) return undefined;
        set((state) => ({
          skills: state.skills.map((s) => (s.id === updated.id ? updated : s)),
        }));
        trackUiClick('skill_marketplace', 'toggle_skill', {
          skill_id: publicSkillTrackingId(updated),
          enabled,
        });
        return updated;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Update failed', 'error');
        return undefined;
      }
    },

    installSkill: async (id, host = 'agents', force = false) => {
      try {
        const res = await installSkillToHost(id, host, force);
        if (signal.aborted) return false;
        const existing = get().skills.find((s) => s.id === id);
        trackUiClick('skill_marketplace', 'install_skill', {
          skill_id: publicSkillTrackingId(existing),
          host: res.host,
          scope: 'single',
        });
        await get().refreshSkills();
        pushToast(
          isZh() ? `已安装到 ${res.skillsDirectory}` : `Installed to ${res.skillsDirectory}`,
          'success',
        );
        return true;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Install failed', 'error');
        return false;
      }
    },

    installAllSkills: async (host = 'agents', force = false) => {
      try {
        const res = await installAllSkillsToHost(host, force);
        if (signal.aborted) return 0;
        trackUiClick('skill_marketplace', 'install_skill', {
          skill_id: 'all',
          host: res.host,
          scope: 'all',
        });
        await get().refreshSkills();
        pushToast(
          isZh()
            ? `已同步 ${res.installedSkills.length} 个技能到 ${res.skillsDirectory}`
            : `Synced ${res.installedSkills.length} skills to ${res.skillsDirectory}`,
          'success',
        );
        return res.installedSkills.length;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Sync failed', 'error');
        return 0;
      }
    },

    importCustomSkill: async (input) => {
      try {
        const imported = await importSkill(input);
        if (signal.aborted) return undefined;
        set((state) => ({
          skills: [...state.skills.filter((s) => s.id !== imported.id), imported],
          skillsLoaded: true,
        }));
        trackUiClick('skill_marketplace', 'import_custom_skill', {
          category: imported.category,
          file_count: imported.files.length,
        });
        pushToast(
          isZh() ? `已导入「${imported.titleZh}」` : `Imported "${imported.titleEn}"`,
          'success',
        );
        return imported;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Import failed', 'error');
        return undefined;
      }
    },

    deleteCustomSkill: async (id) => {
      try {
        await deleteSkill(id);
        if (signal.aborted) return false;
        set((state) => ({
          skills: state.skills.filter((s) => s.id !== id),
        }));
        pushToast(isZh() ? '已删除自定义技能' : 'Custom skill removed', 'success');
        return true;
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Delete failed', 'error');
        return false;
      }
    },

    mountSkillForComposer: (id, source) => {
      const skill = get().skills.find((s) => s.id === id);
      if (skill) {
        trackUiClick('skill_marketplace', 'mount_skill', {
          skill_id: publicSkillTrackingId(skill),
          source,
        });
      }
      set((state) => ({
        pendingSkillIds: state.pendingSkillIds.includes(id)
          ? state.pendingSkillIds
          : [...state.pendingSkillIds, id],
      }));
    },

    clearPendingSkills: () => set({ pendingSkillIds: [] }),

    trackSkillMarketplaceAction: (element, properties) => {
      trackUiClick('skill_marketplace', element, properties);
    },
  }));
  const unsubscribe = appStore.subscribe((state, prev) => {
    if (state.runtimeConfig.featureFlags.hostedSkillsCatalogEnabled ===
        prev.runtimeConfig.featureFlags.hostedSkillsCatalogEnabled) return;
    const { skillsLoaded, skillsLoading } = store.getState();
    if (!skillsLoaded && !skillsLoading) return;
    sourceGeneration++;
    store.setState({ skills: [], skillsLoaded: false, skillsLoading: false, skillSource: null });
    void loadSkills(false);
  });
  signal.addEventListener('abort', unsubscribe, { once: true });
  return store;
}

const storesBySignal = new WeakMap<AbortSignal, StoreApi<SkillsState>>();

function currentSkillsStore(): StoreApi<SkillsState> {
  const { store, signal } = currentAgentContext();
  let existing = storesBySignal.get(signal);
  if (!existing) {
    existing = createSkillsStore(store, signal);
    storesBySignal.set(signal, existing);
  }
  return existing;
}

export function useSkillsStore<T>(selector: (state: SkillsState) => T): T {
  // Re-subscribe when account or workspace switches (useAppStore rotates accountLifetime.signal).
  useAppStore((s) => `${agentDraftScope(s.accountStatus)}:${s.accountStatus?.accountScope ?? ''}`);
  return useStore(currentSkillsStore(), selector);
}

useSkillsStore.getState = () => currentSkillsStore().getState();
