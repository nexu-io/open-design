import { anySignal, timeoutSignal } from "@/lib/abort-signal";
export type SharePreviewPhase = "loading" | "recovering" | "ready" | "error";
export type SharePreviewMode = "initial" | "automatic" | "manual";
export type SharePreviewState = {
  phase: SharePreviewPhase;
  mode: SharePreviewMode;
  resourceUrl?: string;
  failure?: "timeout" | "budget" | "network";
};

/** One explicit preview attempt, independent of auth/viewport bridge resets. */
export class SharePreviewLifecycle {
  state: SharePreviewState;
  private readonly lifetime = new AbortController();
  private work = new AbortController();
  private deadline: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private checking = false;
  private switched = false;
  private stopped = false;
  private reads = 0;
  private metadataReads = 0;
  private readonly expiresAt: number;

  constructor(
    private readonly changed: (state: SharePreviewState) => void,
    private readonly check: () => void,
    mode: "initial" | "manual" = "initial",
    private readonly clock = {
      now: () => Date.now(),
      schedule: (fn: () => void, ms: number) => setTimeout(fn, ms),
      cancel: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
    },
  ) {
    this.state = { phase: "loading", mode };
    this.expiresAt = clock.now() + 120_000;
    this.deadline = clock.schedule(() => this.fail("timeout"), 120_000);
    this.queue();
    this.emit();
  }

  /** Applies only to pending-preview reads; normal ready-page polling is unchanged. */
  readonly fetch: typeof fetch = async (input, init) => {
    if (this.state.phase === "ready") return fetch(input, init);
    if (this.stopped || this.lifetime.signal.aborted) throw this.aborted();
    // A two-minute attempt can run 23 five-second recovery rounds. A
    // bundle retry reads metadata twice plus comments; budget for the whole
    // window rather than terminating valid retries around the first minute.
    if (
      ++this.reads > 256 ||
      (String(input).includes("shareAlias=1") && ++this.metadataReads > 52)
    ) {
      this.fail("budget");
      throw this.aborted();
    }
    const remaining = this.expiresAt - this.clock.now();
    if (remaining <= 0) {
      this.fail("timeout");
      throw this.aborted();
    }
    return fetch(input, {
      ...init,
      signal: anySignal([
        this.lifetime.signal,
        timeoutSignal(Math.min(10_000, remaining)),
        ...(init?.signal ? [init.signal] : []),
      ]),
    });
  };

  switchTo(resourceUrl: string) {
    if (this.stopped || this.switched) return false;
    this.switched = true;
    this.state = { ...this.state, mode: "automatic" };
    return this.navigate(resourceUrl);
  }

  navigate(resourceUrl: string) {
    if (this.stopped) return false;
    this.state = {
      phase: this.state.mode === "automatic" ? "recovering" : "loading",
      mode: this.state.mode,
      resourceUrl,
    };
    this.emit();
    return true;
  }

  recovering() {
    if (this.stopped) return;
    this.state = { ...this.state, phase: "recovering", mode: "automatic" };
    this.emit();
  }

  ready(resourceUrl: string) {
    if (this.stopped || resourceUrl !== this.state.resourceUrl) return false;
    this.clearTimers();
    this.work.abort();
    this.state = { ...this.state, phase: "ready", failure: undefined };
    this.emit();
    return true;
  }

  /** Auth changes invalidate results, not the navigation deadline or displayed document. */
  scopeChanged() {
    this.work.abort();
    this.work = new AbortController();
    this.checking = false;
  }

  async recover<T>(
    read: (signal: AbortSignal) => Promise<T | null>,
    apply: (value: T) => void,
  ) {
    if (
      this.stopped ||
      this.checking ||
      this.switched ||
      this.state.phase === "ready" ||
      this.state.mode === "manual"
    )
      return;
    const own = this.work;
    this.checking = true;
    try {
      const value = await read(own.signal);
      if (value && !own.signal.aborted && !this.stopped) apply(value);
    } finally {
      if (own === this.work) this.checking = false;
    }
  }

  /** Load/announcements join the pending task, never bypass its check cadence. */
  wake() {
    this.queue();
  }

  fail(failure: SharePreviewState["failure"] = "network") {
    if (this.stopped || this.state.phase === "ready") return;
    this.stopped = true;
    this.clearTimers();
    this.lifetime.abort();
    this.work.abort();
    this.state = { ...this.state, phase: "error", failure };
    this.emit();
  }

  dispose() {
    this.stopped = true;
    this.clearTimers();
    this.work.abort();
    this.lifetime.abort();
  }

  private queue() {
    if (
      this.timer !== null ||
      this.stopped ||
      this.switched ||
      this.state.mode === "manual" ||
      this.state.phase === "ready"
    )
      return;
    this.timer = this.clock.schedule(() => {
      this.timer = null;
      if (this.stopped || this.switched || this.state.phase === "ready") return;
      this.check();
      this.queue();
    }, 5000);
  }
  private clearTimers() {
    if (this.deadline !== null) this.clock.cancel(this.deadline);
    if (this.timer !== null) this.clock.cancel(this.timer);
    this.deadline = this.timer = null;
  }
  private emit() {
    this.changed(this.state);
  }
  private aborted() {
    return new DOMException("Preview attempt ended", "AbortError");
  }
}
