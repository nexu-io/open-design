import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { resolveTrackingBillingRoute, toTrackingWorkId } from '../../../packages/opentv-shared/tracking-config.ts';
import type { OpenTvTracker } from './tracking.ts';
import type { GenerationFinished } from './tracking-inputs.ts';

type Start = Pick<GenerationFinished, 'workId' | 'chatId' | 'turnId' | 'nodeType' | 'caller' | 'runScope' | 'ctx'>;
type Result = Pick<GenerationFinished, 'model' | 'modelProvider' | 'attemptNo' | 'estimatedCostUsd' | 'outcome' | 'error'>;
type Stage = 'prepare' | 'queue' | 'submit' | 'generate' | 'save';

// Scope provider observations to one attempt, including concurrent workflow siblings.
// Never attach the trace to a job, provider payload, saved take or SSE event.
const active = new AsyncLocalStorage<GenerationTrace>();
export const currentGeneration = () => active.getStore();

export class GenerationTrace {
  private readonly id = randomUUID();
  private readonly tracker?: OpenTvTracker;
  private input?: Start;
  private finished = false;
  private stage: Stage = 'prepare';
  private last = performance.now();
  private readonly elapsed = { prepare: 0, queue: 0, submit: 0, generate: 0, save: 0 };
  private taskId?: string;
  private status = 0;
  private requeues = 0;
  private provider?: string;
  private providerKind?: string;
  private model?: string;
  private actualCost?: number;
  private chargedBatch = false;
  private previousEstimate = 0;
  private unchargedEstimates = 0;

  constructor(tracker?: OpenTvTracker, input?: Start) {
    this.tracker = tracker;
    if (input) this.start(input);
  }

  run<T>(callback: () => T): T {
    return active.run(this, callback);
  }

  get started() { return this.input !== undefined; }

  start(input: Start) {
    if (this.input) return;
    this.input = input;
    if (input.nodeType === 'stage3d') this.stage = 'generate';
    // The executor defers emission until it can rule out cache hits and recovery.
    // Keep the time already spent preparing inputs and validating providers.
    this.tracker?.capture('generation_started', {
      generation_id: this.id, work_id: toTrackingWorkId(input.workId),
      chat_id: input.chatId, turn_id: input.turnId, node_type: input.nodeType,
      caller: input.caller ?? 'ui', run_scope: input.runScope ?? 'single_node',
    }, input.ctx);
  }

  move(stage: Stage) {
    const now = performance.now();
    this.elapsed[this.stage] += now - this.last;
    this.stage = stage;
    this.last = now;
  }

  resolved(model: string, provider: string, kind?: string) {
    this.providerKind = kind;
    this.model = model;
    this.provider = provider;
    const media = ['image', 'video', 'audio'].includes(this.input?.nodeType ?? '');
    this.move(media && (kind ?? provider) === 'opendesign-account' ? 'prepare' : 'generate');
  }

  response(status: number) { this.status = status; }
  textResponse(status: number) {
    // Auxiliary adaptation reviews can share the async context of a media task.
    if (['text', 'script', 'director'].includes(this.input?.nodeType ?? '')) this.response(status);
  }
  requeued() { this.requeues++; }

  accepted(taskId: string) {
    // Only the platform task endpoint supplies this identifier. Never use a URL or BYOK prediction ID.
    this.taskId = typeof taskId === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(taskId) ? taskId : undefined;
    this.move('generate');
  }

  recordCharge(cost?: number) {
    if (cost === undefined || !Number.isFinite(cost) || cost < 0) return;
    this.actualCost = (this.actualCost ?? 0) + cost;
    this.chargedBatch = true;
  }

  // A provider may deliver the same receipt to the workflow. Only fill a missing
  // settlement once, including when Remake or Retake has no workflow callback.
  videoReceipt({ status, actualCostUsd, estimatedCostUsd }: { status: string; actualCostUsd?: number; estimatedCostUsd?: number }) {
    if (!this.chargedBatch && status === 'succeeded' && actualCostUsd === undefined && estimatedCostUsd && estimatedCostUsd > 0) {
      this.recordCharge(estimatedCostUsd);
    }
  }

  // Estimates round settled charges. Add only the unpriced batch's share of the
  // running estimate, retaining full precision even when a later download fails.
  batchCompleted(cumulativeEstimate: number) {
    if (!this.chargedBatch) this.unchargedEstimates += Math.max(0, cumulativeEstimate - this.previousEstimate);
    this.previousEstimate = cumulativeEstimate;
    this.chargedBatch = false;
  }

  finish(result: Result) {
    if (!this.input || !this.tracker || this.finished) return;
    this.finished = true;
    this.move('save');
    const { prepare, queue, submit, generate, save } = this.elapsed;
    const stages = [prepare, queue, submit, generate, save].map(Math.round);
    const model = this.model || result.model;
    const localFrame = !this.provider && model === 'local:previous-frame';
    const modelProvider = localFrame ? undefined : this.provider || result.modelProvider ||
      (model?.startsWith('opendesign:') ? 'opendesign-account' : undefined);
    const details = result.error as { status?: number; statusCode?: number } | undefined;
    const status = details?.status ?? details?.statusCode;
    const cost = this.actualCost === undefined ? result.estimatedCostUsd : this.actualCost + this.unchargedEstimates;
    const billingRoute = localFrame ? 'local' : modelProvider ? resolveTrackingBillingRoute(modelProvider, this.providerKind) : undefined;
    // A catalog miss also returns 0. Only count zero for known free/local work or an explicit charge.
    const unpriced = cost === 0 && model && this.actualCost === undefined &&
      billingRoute !== 'local' && !model.startsWith('local:');
    this.tracker.trackGenerationFinished({
      ...this.input, ...result, model, modelProvider, providerKind: this.providerKind, generationId: this.id,
      taskId: this.taskId, stages, requeues: this.requeues,
      httpStatus: status && Number.isInteger(status) && status >= 100 && status <= 599 ? status : this.status,
      durationMs: stages.reduce((sum, ms) => sum + ms, 0),
      billingRoute,
      estimatedCostUsd: unpriced ? undefined : cost,
    });
  }
}
