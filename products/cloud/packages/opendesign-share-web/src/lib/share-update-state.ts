export type ShareUpdatePhase =
  | "idle"
  | "available"
  | "loading"
  | "success"
  | "error";

/** Owns refresh presentation transitions and the success-only 1500ms dismissal. */
export class ShareUpdateState {
  private phaseValue: ShareUpdatePhase = "idle";
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onChange: (phase: ShareUpdatePhase) => void,
    private readonly schedule: (
      callback: () => void,
      delay: number,
    ) => ReturnType<typeof setTimeout> = (callback, delay) =>
      setTimeout(callback, delay),
    private readonly cancel: (timer: ReturnType<typeof setTimeout>) => void = (
      timer,
    ) => clearTimeout(timer),
  ) {}

  get phase() {
    return this.phaseValue;
  }
  begin() {
    if (this.busy) return false;
    this.busy = true;
    this.clearTimer();
    this.set("loading");
    return true;
  }
  succeeded() {
    if (!this.busy) return;
    this.busy = false;
    this.set("success");
    this.timer = this.schedule(() => {
      this.timer = null;
      this.set("idle");
    }, 1500);
  }
  cancelled() {
    if (!this.busy) return;
    this.busy = false;
    this.set("available");
  }
  /** Initial recovery consumes only announcements its complete bundle caught up to. */
  recovered(hasNewerAnnouncement: boolean) {
    this.busy = false;
    this.clearTimer();
    this.set(hasNewerAnnouncement ? "available" : "idle");
  }
  failed() {
    if (!this.busy) return;
    this.busy = false;
    this.set("error");
  }
  announced() {
    if (this.phaseValue === "loading") return;
    this.clearTimer();
    this.set("available");
  }
  dispose() {
    this.busy = false;
    this.clearTimer();
  }
  private set(phase: ShareUpdatePhase) {
    this.phaseValue = phase;
    this.onChange(phase);
  }
  private clearTimer() {
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
  }
}
