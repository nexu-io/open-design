import { useLayoutEffect, useMemo, type RefObject } from 'react';
import type { GenerationJob } from '../../../shared/gateway';
import { GAME_PRODUCT_ID } from '../../../shared/product-identity';
import { publicToolName } from '../../../shared/public-names.mjs';
import { readPublicBase } from '../../../shared/public-base';
import { desktopJobsBridge, mayReceiveDesktopJobs, subscribeDesktopJobs, subscribeDesktopReady, type Report, type State } from '../utils/desktopJobs';
import { WORKSPACE_LOCATION_CHANGED } from '../utils/workspaceHistory';
import { hasSavedGeneration } from './assetTasks';
import { gatewayRequest } from './gatewayClient';
import { getPrivateCacheEpoch, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from './swrCache';
import { readWorkspacePage } from './workspacePageRouting';

type Job = GenerationJob & { progress?: number };
type Sample = Pick<Report, 'state' | 'progress'>;
type Submission = { id: string; jobId: string; updatedAt: number; initial: Sample };
type Entry = Submission & {
  latest: Sample;
  last?: Sample;
  terminalDeliveryUnknown?: boolean;
  checkedAt: number;
  revision: number;
  seq: number;
  phase: 'idle' | 'sending' | 'paused';
  failures: number;
  notBefore: number;
  sentAt: number;
  timer?: ReturnType<typeof setTimeout>;
};

const heartbeat = 30_000;
const retryDelay = 1100;
const maxFailures = 3;
const maxActiveJobs = 16;
const maxRetained = 512;
type Target = Pick<Submission, 'id' | 'jobId'>;
type PageUpdates = {
  targets: (values: Target[]) => void;
  snapshot: (job: Job) => void;
  unavailable: () => void;
  removed: (id: string) => void;
};

function currentScene() {
  const prefix = readPublicBase()?.pagePrefix ?? '';
  if (location.href.includes('#') || window.top !== window || window.opener || navigator.serviceWorker?.controller) return;
  if (prefix === '/studio' ? location.origin !== 'https://open-design.ai'
    : prefix !== '' || location.origin !== 'https://apps.open-design.ai') return;
  return desktopJobScene();
}

export function desktopJobScene(pathname = globalThis.location?.pathname ?? '') {
  const destination = readWorkspacePage('', '', pathname).studio;
  if (!destination) return;
  const { studio, scene } = destination;
  if (studio.surface !== 'media' || (scene.modality !== 'image' && scene.modality !== 'video')
    || !studio.scenes.some(id => id === scene.id)) return;
  const prefix = readPublicBase()?.pagePrefix ?? '';
  if (pathname === `${prefix}/create/${scene.id}` || pathname === `${prefix}/${studio.id}/${scene.id}`) return scene.id;
}

function sample(job: Job): Sample | undefined {
  switch (job.state) {
    case 'queued':
    case 'running': {
      const state: State = job.state === 'queued' ? 'QUEUED' : 'RUNNING';
      return !job.savePending && typeof job.progress === 'number' && job.progress >= 0 && job.progress < 100
        ? { state, progress: job.progress / 100 } : { state };
    }
    case 'completed':
      if (job.savePending) return { state: 'RUNNING' };
      return hasSavedGeneration(job) ? { state: 'SUCCEEDED' } : undefined;
    case 'failed': return { state: 'FAILED' };
    case 'cancelled': return { state: 'CANCELLED' };
  }
}

function submission(job: Job): Submission | undefined {
  if ((job.modality !== 'image' && job.modality !== 'video') || job.library?.conversationId
    || (job.state !== 'queued' && job.state !== 'running') || typeof job.id !== 'string' || !/^[a-zA-Z0-9._:-]+$/.test(job.id)) return;
  // jobs.v1 uses a fixed wire namespace independent of the distribution identity.
  const jobId = `${GAME_PRODUCT_ID}/${job.modality}/${job.id}`;
  if (jobId.length > 256) return;
  return { id: job.id, jobId, updatedAt: job.updatedAt, initial: sample(job)! };
}

export function queuePendingMediaJob(pending: Map<string, Submission>, job: GenerationJob, overflow?: Map<string, Submission>) {
  const value = submission(job);
  if (!value || pending.has(job.id) || overflow?.has(job.id)) return;
  if (pending.size < maxActiveJobs) pending.set(job.id, value);
  else if (overflow && pending.size + overflow.size < maxRetained) overflow.set(job.id, value);
}

function terminal(value: Sample) {
  return value.state !== 'QUEUED' && value.state !== 'RUNNING';
}

async function readStatus(jobId: string, signal: AbortSignal, relevant: () => boolean) {
  const read = () => gatewayRequest<{ job: Job }>('phase1/call', 'POST', {
    name: publicToolName('motion_assets_use'), arguments: { action: 'status', jobId }, channel: 'gui',
  }, { suppressAuthRecovery: true, signal, timeoutMs: 20_000 });
  try { return (await read()).job; }
  catch (error) {
    if ((error as { status?: number } | null)?.status !== 404 || signal.aborted) throw error;
    await new Promise<void>(resolve => setTimeout(resolve, 1500));
    if (!signal.aborted && relevant()) return (await read()).job;
  }
}

function createReporter(scene: string, epoch: number) {
  const storageEpoch = getPrivateStorageEpoch();
  let registration = desktopJobsBridge();
  const waiting = new Map<string, Entry>();
  const expirations: number[] = [];
  let promotion: ReturnType<typeof setTimeout> | undefined;
  let warned = false;
  const jobs = new Map<string, Entry>();
  const targets = new Map<string, Target>();
  const calls: number[] = [];
  let page: PageUpdates | undefined;
  const finished = new Set<string>();
  let controller = new AbortController();
  let interval: ReturnType<typeof setTimeout> | undefined;
  let refreshing = false;
  let lastRecovery = -Infinity;
  let revision = 0;

  function current() {
    return epoch === getPrivateCacheEpoch() && isCurrentPrivateStorageEpoch(storageEpoch) && scene === currentScene();
  }

  function promote() {
    clearTimeout(promotion);
    if (!waiting.size || !current() || !desktopJobsBridge()) return;
    const now = performance.now();
    while (expirations.length && expirations[0] <= now) expirations.shift();
    for (const [id, entry] of waiting) {
      if (jobs.size + expirations.length >= maxActiveJobs) {
        if (expirations.length) promotion = setTimeout(promote, Math.ceil(expirations[0] - now));
        break;
      }
      if (finished.size + jobs.size >= maxRetained) break;
      waiting.delete(id);
      jobs.set(id, entry);
      flush(entry);
    }
  }

  function retire(id: string, reason: 'complete' | 'rejected' | 'missing') {
    const entry = jobs.get(id);
    clearTimeout(entry?.timer);
    if (reason === 'missing') {
      // A 404 is not a terminal report. Allow the last native sample to expire before reusing its slot.
      if (entry?.last || entry?.phase === 'sending') expirations.push(performance.now() + 90_000);
      page?.removed(id);
    }
    jobs.delete(id);
    finished.add(id);
    if (reason !== 'complete' && targets.delete(id)) page?.targets([...targets.values()]);
    promote();
    schedule();
  }

  function schedule() {
    const needed = document.hidden && navigator.onLine && current() && desktopJobsBridge()
      && [...jobs.values()].some(entry => entry.last && entry.phase !== 'paused');
    if (needed && interval === undefined) interval = setTimeout(() => {
      interval = undefined;
      void refresh('heartbeat').then(schedule);
    }, heartbeat);
    if (!needed) {
      clearTimeout(interval);
      interval = undefined;
    }
  }

  async function send(host: NonNullable<ReturnType<typeof desktopJobsBridge>>, entry: Entry, value: Sample) {
    const registrationAtSend = registration;
    entry.phase = 'sending';
    entry.sentAt = performance.now();
    entry.notBefore = entry.sentAt + 500;
    calls.push(entry.sentAt);
    if (!targets.has(entry.id)) {
      targets.set(entry.id, { id: entry.id, jobId: entry.jobId });
      page?.targets([...targets.values()]);
    }
    let result: 'accepted' | 'retry' | 'unknown' | 'rejected';
    try {
      const response = await host.report({ jobId: entry.jobId, seq: entry.seq++, ...value });
      if (response?.ok === true && response.data === null) result = 'accepted';
      else if (response?.ok === false && !response.error) result = 'unknown';
      else result = response?.ok === false && response.error?.retryable !== false ? 'retry' : 'rejected';
    } catch {
      result = 'unknown';
    }
    if (jobs.get(entry.id) !== entry || !current()) return;
    if (registration !== registrationAtSend && !terminal(value)) {
      entry.phase = 'idle';
      entry.notBefore = 0;
      return flush(entry);
    }
    if (result === 'rejected' || (result === 'accepted' && terminal(value))) {
      // A lost terminal acknowledgement can make the retry a duplicate of a delivered notification.
      retire(entry.id, result === 'rejected' && !entry.terminalDeliveryUnknown ? 'rejected' : 'complete');
      return;
    } else if (result === 'retry' || result === 'unknown') {
      if (result === 'unknown' && terminal(value)) entry.terminalDeliveryUnknown = true;
      // The native rate window starts after dispatch. Wakeups must respect the full delay.
      entry.notBefore = performance.now() + retryDelay;
      entry.phase = ++entry.failures >= maxFailures ? 'paused' : 'idle';
      if (entry.phase === 'paused') lastRecovery = -Infinity;
    } else {
      entry.last = value;
      entry.failures = 0;
      entry.phase = 'idle';
    }
    schedule();
    if (entry.phase === 'idle') flush(entry);
  }

  function flush(entry: Entry) {
    if (jobs.get(entry.id) !== entry || entry.phase !== 'idle' || entry.timer !== undefined || !navigator.onLine || !current()) return;
    // The desktop requires an acknowledged active sample and silently expires it after 90 seconds.
    const value = !entry.last && terminal(entry.latest) ? entry.initial : entry.latest;
    const now = performance.now();
    if (entry.last && !entry.failures && now - entry.sentAt < heartbeat
      && entry.last.state === value.state && entry.last.progress === value.progress) return;
    while (calls.length && calls[0] <= now - 1000) calls.shift();
    if (calls.length >= 60) entry.notBefore = Math.max(entry.notBefore, calls[0] + 1000);
    if (now < entry.notBefore) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        flush(entry);
      }, Math.ceil(entry.notBefore - now));
      return;
    }
    const host = desktopJobsBridge();
    if (host) void send(host, entry, value);
    else schedule();
  }

  function observe(job: Job, request: number) {
    const entry = jobs.get(job.id) ?? waiting.get(job.id);
    if (!entry || !navigator.onLine || job.updatedAt < entry.updatedAt
      || (job.updatedAt === entry.updatedAt && request < entry.revision)) return;
    if (job.modality !== entry.jobId.split('/')[1]) return;
    entry.revision = request;
    entry.checkedAt = Date.now();
    entry.updatedAt = job.updatedAt;
    const next = sample(job);
    // Saving maps to RUNNING for heartbeats, but is not a submission sample.
    if (next && (entry.last || !job.savePending)) entry.latest = next;
    flush(entry);
    return true;
  }

  async function refresh(reason: 'heartbeat' | 'missing' | 'recover' | 'paused') {
    if (!current() || !desktopJobsBridge()) return schedule();
    if (refreshing || !navigator.onLine || !jobs.size) return;
    refreshing = true;
    const signal = controller.signal;
    const request = ++revision;
    await Promise.all([...jobs].map(async ([jobId, entry]) => {
      const paused = entry.phase === 'paused';
      if (paused && reason !== 'recover' && reason !== 'paused') return;
      if (!paused && (reason === 'paused' || (document.hidden && !entry.last))) return;
      if (reason === 'missing' && Date.now() - entry.checkedAt < heartbeat) return;
      entry.checkedAt = Date.now();
      try {
        const job = await readStatus(jobId, signal, () => current() && jobs.get(jobId) === entry && request >= entry.revision);
        if (signal.aborted || job?.id !== jobId || jobs.get(jobId) !== entry || !current()) return;
        // Retry once after a recovery read. A failed attempt returns to paused.
        if (paused) entry.phase = 'idle';
        if (observe(job, request) && terminal(entry.latest)) page?.snapshot(job);
      } catch (error) {
        const status = (error as { status?: number } | null)?.status;
        if (signal.aborted || !current() || jobs.get(jobId) !== entry) return;
        if (status === 401 || status === 403) reset();
        if (status === 404 && request >= entry.revision) retire(jobId, 'missing');
      }
    }));
    if (!signal.aborted) refreshing = false;
  }

  function invalidate() {
    lastRecovery = -Infinity;
    controller.abort();
    controller = new AbortController();
    refreshing = false;
    schedule();
  }

  function reset() {
    invalidate();
    for (const entry of jobs.values()) clearTimeout(entry.timer);
    clearTimeout(promotion);
    expirations.length = 0;
    waiting.clear();
    warned = false;
    jobs.clear();
    finished.clear();
    targets.clear();
    page?.targets([]);
    schedule();
  }

  function recover(reason: 'recover' | 'paused') {
    if (!current() || !desktopJobsBridge()) return schedule();
    if (!jobs.size || !navigator.onLine) return;
    const now = performance.now();
    if (now - lastRecovery < 500) return;
    invalidate();
    lastRecovery = now;
    const signal = controller.signal;
    void refresh(reason).then(() => {
      if (!signal.aborted) for (const entry of jobs.values()) flush(entry);
    });
  }

  function ready() {
    schedule();
    const host = desktopJobsBridge();
    if (!host || !current()) return;
    if (registration !== host) {
      registration = host;
      expirations.length = 0;
      // Active acknowledgements and the per-job send window belong to the old bridge.
      for (const entry of jobs.values()) {
        if (!entry.last) continue;
        entry.initial = entry.last;
        entry.last = undefined;
        entry.notBefore = 0;
        clearTimeout(entry.timer);
        entry.timer = undefined;
      }
      for (const id of finished) targets.delete(id);
      finished.clear();
      warned = false;
      page?.targets([...targets.values()]);
    }
    promote();
    for (const entry of jobs.values()) flush(entry);
    if ([...jobs.values()].some(entry => entry.phase === 'paused')) recover('paused');
  }

  function reconnect() { recover('recover'); }

  function visibility() {
    schedule();
    if (!document.hidden) reconnect();
  }

  function track(value: Submission, latest?: Job) {
    const { id } = value;
    if (!current() || finished.has(id) || jobs.has(id) || waiting.has(id)) return;
    if (!warned && page && finished.size + jobs.size + waiting.size >= maxRetained) {
      warned = true;
      page.unavailable();
    }
    if (waiting.size >= maxRetained) return;
    const entry: Entry = {
      ...value, latest: value.initial, checkedAt: Date.now(), revision: ++revision,
      seq: 0, failures: 0, phase: 'idle', sentAt: -Infinity, notBefore: 0,
    };
    waiting.set(id, entry);
    if (latest?.id === id) observe(latest, entry.revision);
    promote();
  }

  window.addEventListener('focus', visibility);
  window.addEventListener('online', reconnect);
  window.addEventListener('offline', invalidate);
  window.addEventListener('pageshow', reconnect);
  const unsubscribe = subscribeDesktopJobs(window, 'reconcile', reconnect);
  document.addEventListener('visibilitychange', visibility);

  return {
    reset, ready, track,
    async resolveTarget(id: string, signal: AbortSignal) {
      const target = targets.get(id);
      const entry = jobs.get(id);
      const request = ++revision;
      const fresh = () => !entry || entry.revision <= request;
      const valid = () => !signal.aborted && current() && !!desktopJobsBridge() && !!target && targets.get(id) === target;
      if (!valid()) return false;
      try {
        const job = await readStatus(id, signal, () => valid() && fresh());
        if (!valid()) return false;
        if (!fresh()) return true;
        if (job?.id === id && job.modality === target?.jobId.split('/')[1] && !job.library?.conversationId) {
          page?.snapshot(job);
          return true;
        }
      } catch (error) {
        if (!valid()) return false;
        if (!fresh()) return true;
        const status = (error as { status?: number } | null)?.status;
        if (status === 401 || status === 403) reset();
        else if (status === 404) retire(id, 'missing');
      }
      page?.unavailable();
      return false;
    },
    bind(updates: PageUpdates) {
      page = updates;
      if (targets.size) page.targets([...targets.values()]);
      return () => {
        if (page === updates) page = undefined;
        if (targets.size) updates.targets([]);
      };
    },
    beginPoll() {
      const signal = controller.signal;
      if (!navigator.onLine) return;
      const request = ++revision;
      return (incoming: Job[]) => {
        if (signal.aborted || !current()) return;
        for (const job of incoming) observe(job, request);
        if (!document.hidden && [...jobs.values()].some(entry => Date.now() - entry.checkedAt >= heartbeat)) {
          void refresh('missing');
        }
      };
    },
    created(job: Job, latest?: Job) {
      const value = submission(job);
      if (value) track(value, latest);
    },
    dispose() {
      reset();
      window.removeEventListener('focus', visibility);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', invalidate);
      window.removeEventListener('pageshow', reconnect);
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}

type Reporter = ReturnType<typeof createReporter>;
let shared: { scene: string; epoch: number; reporter: Reporter; users: number } | undefined;

export function acquireMediaJobReporter() {
  const scene = currentScene();
  if (!scene || !desktopJobsBridge()) return;
  const epoch = getPrivateCacheEpoch();
  if (!shared || shared.scene !== scene || shared.epoch !== epoch) {
    shared?.reporter.dispose();
    shared = { scene, epoch, reporter: createReporter(scene, epoch), users: 0 };
  }
  const owner = shared;
  owner.users++;
  return {
    reporter: owner.reporter,
    release() {
      if (--owner.users === 0 && owner === shared) {
        owner.reporter.dispose();
        shared = undefined;
      }
    },
  };
}

function pageSession(scene: string, epoch: number, knownJobs: RefObject<GenerationJob[]>, updates?: PageUpdates) {
  const storageEpoch = getPrivateStorageEpoch();
  const pending = new Map<string, Submission>();
  const overflow = new Map<string, Submission>();
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  let lease: ReturnType<typeof acquireMediaJobReporter>;
  let active = false;
  let subscription: AbortController;
  let unbind: (() => void) | undefined;
  const current = () => active && epoch === getPrivateCacheEpoch() && isCurrentPrivateStorageEpoch(storageEpoch) && scene === currentScene();
  const latest = (id: string) => knownJobs.current.find(job => job.id === id);

  function register() {
    if (!current()) return;
    if (lease) return lease.reporter.ready();
    lease = acquireMediaJobReporter();
    if (!lease) return;
    const { signal } = subscription;
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, checkRoute, { signal });
    navigation?.addEventListener('currententrychange', checkRoute, { signal });
    window.addEventListener('popstate', checkRoute, { signal });
    window.addEventListener('hashchange', checkRoute, { signal });
    navigator.serviceWorker?.addEventListener('controllerchange', checkRoute, { signal });
    if (updates) unbind = lease.reporter.bind(updates);
    for (const value of [...pending.values(), ...overflow.values()]) lease.reporter.track(value, latest(value.id));
    pending.clear();
    overflow.clear();
  }

  function leave() {
    active = false;
    pending.clear();
    overflow.clear();
    unbind?.();
    unbind = undefined;
    lease?.release();
    lease = undefined;
    subscription.abort();
  }

  function checkRoute() {
    if (!current()) leave();
  }

  return {
    attach() {
      active = true;
      subscription = new AbortController();
      subscription.signal.addEventListener('abort', subscribeDesktopReady(register));
      register();
      return leave;
    },
    get connected() { return Boolean(lease && current() && desktopJobsBridge()); },
    beginPoll() { return lease?.reporter.beginPoll(); },
    resolveTarget(id: string, signal: AbortSignal) {
      return lease?.reporter.resolveTarget(id, signal);
    },
    reset() {
      pending.clear();
      overflow.clear();
      lease?.reporter.reset();
    },
    created(job: Job) {
      if (!current()) return;
      if (lease) lease.reporter.created(job, latest(job.id));
      else queuePendingMediaJob(pending, job, overflow);
    },
  };
}

export function useMediaJobReporter(active: boolean, knownJobs: RefObject<GenerationJob[]>, updates?: PageUpdates) {
  const scene = active && globalThis.location && mayReceiveDesktopJobs() ? currentScene() : undefined;
  const epoch = getPrivateCacheEpoch();
  const session = useMemo(() => scene ? pageSession(scene, epoch, knownJobs, updates) : undefined, [scene, epoch, knownJobs, updates]);
  useLayoutEffect(() => session?.attach(), [session]);
  return session;
}
