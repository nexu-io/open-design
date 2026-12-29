import { existsSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import { emitEvent } from '../events.ts';
import type { ProjectStore } from './store.ts';

interface WatchedProject {
  projectId: string;
  rootDir: string;
  watcher: FSWatcher;
}

export class ProjectWatcher {
  private watchers: Map<string, WatchedProject> = new Map();
  private rootWatcher: FSWatcher | null = null;
  private rootDir: string | null = null;
  private rootDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private rootPollTimer: ReturnType<typeof setInterval> | null = null;
  private knownProjectIds: Set<string> = new Set();
  private debounceTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private suppressedUntil: Map<string, number> = new Map();
  private debounceMs: number;
  private generation = 0;
  private refreshRoot?: () => void;

  refresh(): void {
    this.refreshRoot?.();
  }

  constructor(debounceMs = 250) {
    this.debounceMs = debounceMs;
  }

  markInternalWrite(projectId: string, windowMs = 600): void {
    this.suppressedUntil.set(projectId, Date.now() + windowMs);
  }

  watchProjectsRoot(store: ProjectStore, pollIntervalMs = 60_000): void {
    const dir = store.projectsRoot;
    if (this.rootWatcher && this.rootDir === dir) return;
    if (this.rootWatcher) {
      try {
        this.rootWatcher.close();
      } catch {
        // ignore
      }
      this.rootWatcher = null;
    }
    if (this.rootPollTimer) {
      clearInterval(this.rootPollTimer);
      this.rootPollTimer = null;
    }
    if (!existsSync(dir)) return;
    this.rootDir = dir;

    const generation = ++this.generation;
    let running = false;
    let pending = false;
    const reconcile = async () => {
      if (generation !== this.generation) return;
      if (running) {
        pending = true;
        return;
      }
      running = true;
      const changed = await this.syncProjects(store).catch(() => false);
      running = false;
      if (pending) {
        pending = false;
        void reconcile();
      }
      if (changed && generation === this.generation) {
        emitEvent({
          type: 'project:updated',
          payload: { source: 'fs-watch', reason: 'projects-root-changed' },
        });
      }
    };

    this.refreshRoot = () => {
      if (this.rootDebounceTimer) clearTimeout(this.rootDebounceTimer);
      this.rootDebounceTimer = setTimeout(() => {
        this.rootDebounceTimer = null;
        void reconcile();
      }, this.debounceMs);
    };
    try {
      const watcher = watch(dir, { recursive: false }, (_eventType, filename) => {
        const name = filename ? String(filename) : '';
        if (name && (name.endsWith('.DS_Store') || name.includes('.tmp-') || name.endsWith('.lock'))) return;
        this.refresh();
      });
      watcher.on('error', () => {
        if (this.rootWatcher === watcher) {
          this.rootWatcher = null;
          this.rootDir = null;
        }
      });
      this.rootWatcher = watcher;
    } catch {
      // ignore unsupported fs watch
    }

    if (pollIntervalMs > 0) {
      this.rootPollTimer = setInterval(() => {
        void reconcile();
      }, pollIntervalMs);
      this.rootPollTimer.unref?.();
    }
  }

  async syncProjects(store: ProjectStore): Promise<boolean> {
    const generation = this.generation;
    const projects = await store.listProjects();
    if (generation !== this.generation) return false;
    const activeIds = new Set(projects.map((p) => p.id));
    const changed =
      activeIds.size !== this.knownProjectIds.size ||
      [...activeIds].some((id) => !this.knownProjectIds.has(id));
    this.knownProjectIds = activeIds;

    for (const [id] of this.watchers) {
      if (!activeIds.has(id)) {
        this.unwatchProject(id);
      }
    }
    for (const project of projects) {
      this.watchProject(project);
    }
    return changed;
  }

  watchProject(project: ProjectMetadata): void {
    const existing = this.watchers.get(project.id);
    if (existing && existing.rootDir === project.rootDir) {
      return;
    }
    if (existing) {
      this.unwatchProject(project.id);
    }
    if (!existsSync(project.rootDir)) {
      return;
    }

    try {
      const watcher = watch(
        project.rootDir,
        { recursive: true },
        (_eventType, filename) => {
          this.handleFsEvent(project.id, filename ? String(filename) : '');
        },
      );
      watcher.on('error', () => {
        this.unwatchProject(project.id);
      });
      this.watchers.set(project.id, {
        projectId: project.id,
        rootDir: project.rootDir,
        watcher,
      });
    } catch {
      // Ignore recursive watch unsupported errors on exotic filesystems
    }
  }

  unwatchProject(projectId: string): void {
    const watched = this.watchers.get(projectId);
    if (watched) {
      try {
        watched.watcher.close();
      } catch {
        // Ignore close errors
      }
      this.watchers.delete(projectId);
    }
  }

  closeAll(): void {
    this.generation++;
    this.refreshRoot = undefined;
    if (this.rootDebounceTimer) {
      clearTimeout(this.rootDebounceTimer);
      this.rootDebounceTimer = null;
    }
    if (this.rootPollTimer) {
      clearInterval(this.rootPollTimer);
      this.rootPollTimer = null;
    }
    if (this.rootWatcher) {
      try {
        this.rootWatcher.close();
      } catch {
        // Ignore close errors
      }
      this.rootWatcher = null;
      this.rootDir = null;
    }
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    for (const id of [...this.watchers.keys()]) {
      this.unwatchProject(id);
    }
  }

  private handleFsEvent(projectId: string, filename: string): void {
    const normalized = filename.split(path.sep).join('/');
    if (
      !normalized ||
      normalized.includes('.tmp-') ||
      normalized === 'assets/thumbnails' ||
      normalized.startsWith('assets/thumbnails/') ||
      normalized.endsWith('.DS_Store') ||
      normalized === 'assets-index.json'
    ) {
      return;
    }

    const suppressDeadline = this.suppressedUntil.get(projectId) ?? 0;
    if (Date.now() < suppressDeadline) {
      return;
    }

    let kind: 'canvas' | 'assets' | 'project' = 'project';
    let canvasId: string | undefined;

    if (normalized.startsWith('canvases/') && normalized.endsWith('.canvas.json')) {
      kind = 'canvas';
      canvasId = path.basename(normalized, '.canvas.json');
    } else if (normalized.startsWith('assets/')) {
      kind = 'assets';
    } else if (normalized !== 'project.json') {
      return;
    }

    const key = `${projectId}:${kind}:${canvasId ?? ''}`;
    const prev = this.debounceTimers.get(key);
    if (prev) {
      clearTimeout(prev);
    }

    const timer = setTimeout(() => {
      this.debounceTimers.delete(key);
      if (kind === 'canvas') {
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId,
          payload: { source: 'fs-watch', file: normalized },
        });
      } else if (kind === 'assets') {
        emitEvent({
          type: 'assets:updated',
          projectId,
          payload: { source: 'fs-watch', file: normalized },
        });
      } else {
        emitEvent({
          type: 'project:updated',
          projectId,
          payload: { source: 'fs-watch', file: normalized },
        });
      }
    }, this.debounceMs);

    this.debounceTimers.set(key, timer);
  }
}
