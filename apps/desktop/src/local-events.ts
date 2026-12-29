import { setTimeout as wait } from "node:timers/promises";
import type { Cloud, LocalEvent } from "./local-cloud.js";

// Keep the full unacknowledged suffix in main. Never silently evict an event.
// Acknowledged history can always be recovered from the Studio conversation.
export class LocalEvents {
  private readonly cloud: Cloud;
  private readonly id: string;
  private readonly push: (value: LocalEvent) => void;
  private readonly pending: LocalEvent[] = [];
  // Keep a bounded overlap so an acknowledgment racing a page reload
  // cannot create a gap between its cloud snapshot and replay.
  private readonly recent: LocalEvent[] = [];
  private recentBytes = 0;
  private seq = 0;
  private ack = 0;
  private bytes = 0;
  private window = 0;
  private count = 0;
  private saving: Promise<void> | undefined;
  private timer: NodeJS.Timeout | undefined;
  private closing = false;
  private readonly stop = new AbortController();
  private delta: Record<string, string | boolean> | undefined;
  private deltaTimer: NodeJS.Timeout | undefined;
  private readonly fail: () => void;

  constructor(id: string, cloud: Cloud, push: (event: LocalEvent) => void, fail: () => void) {
    this.id = id;
    this.cloud = cloud;
    this.push = push;
    this.fail = fail;
  }

  add(event: LocalEvent["event"]): void {
    if (event.type === "message.delta" && typeof event.delta === "string") {
      if (this.delta && this.delta.messageId === event.messageId &&
          String(this.delta.delta).length + event.delta.length < 4000) {
        this.delta.delta += event.delta;
        return;
      }
      this.flushDelta();
      this.delta = event;
      this.deltaTimer = setTimeout(() => {
        try { this.flushDelta(); } catch { this.fail(); }
      }, 60);
      return;
    }
    this.flushDelta();
    this.append(event);
  }

  private flushDelta(): void {
    clearTimeout(this.deltaTimer);
    const event = this.delta;
    this.delta = undefined;
    if (event) this.append(event);
  }

  private append(event: LocalEvent["event"]): void {
    const now = performance.now();
    if (now - this.window > 1000) { this.count = 0; this.window = now; }
    const value = { turnId: this.id, seq: this.seq + 1, event };
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (++this.count > 60 || bytes > 65536 || this.bytes + bytes > 4_194_304 || this.pending.length >= 4096)
      throw Error("Local event quota exceeded");
    this.seq++;
    this.bytes += bytes;
    this.pending.push(value);
    this.push(value);
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      void this.drain();
    }, 150);
  }

  replay(after: number): { ackSeq: number; events: LocalEvent[] } {
    return { ackSeq: this.ack, events: [...this.recent, ...this.pending].filter(item => item.seq > after).slice(0, 8) };
  }

  private drain(): Promise<void> {
    this.saving ??= this.send().finally(() => { this.saving = undefined; });
    return this.saving;
  }

  private async send(): Promise<void> {
    const { signal } = this.stop;
    let backoff = 200;
    while (this.pending.length && !signal.aborted) {
      const batch = this.pending.slice(0, 8);
      try {
        const ack = await this.cloud.save(batch, signal);
        if (ack <= this.ack || ack > batch.at(-1)!.seq) throw Error("Invalid acknowledgment");
        for (const saved of this.pending.splice(0, ack - this.ack)) {
          const bytes = Buffer.byteLength(JSON.stringify(saved));
          this.bytes -= bytes;
          this.recentBytes += bytes;
          this.recent.push(saved);
        }
        while (this.recent.length > 256 || this.recentBytes > 1_048_576)
          this.recentBytes -= Buffer.byteLength(JSON.stringify(this.recent.shift()));
        this.ack = ack;
        backoff = 200;
      } catch {
        if (signal.aborted) return;
        if (backoff >= 800) { this.stop.abort(); this.fail(); return; }
        await wait(backoff, undefined, { signal }).catch(() => signal.aborted);
        backoff = Math.min(3000, backoff * 2);
      }
    }
  }

  discard(): void {
    clearTimeout(this.timer);
    clearTimeout(this.deltaTimer);
    this.stop.abort();
  }

  expedite(): void {
    if (this.closing) this.stop.abort();
  }

  async close(timeout: number): Promise<boolean> {
    this.closing = true;
    clearTimeout(this.timer);
    clearTimeout(this.deltaTimer);
    const timer = setTimeout(() => this.stop.abort(), timeout);
    try {
      await this.drain();
      return !this.pending.length;
    } finally { clearTimeout(timer); this.stop.abort(); }
  }
}
