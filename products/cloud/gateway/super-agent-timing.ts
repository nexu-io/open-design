type Interval = { startedAt: number; finishedAt?: number };

/** One turn, independent of the chat's bounded message history. */
export class TurnTiming {
  startedAt?: number;
  finishedAt?: number;
  providerDurationMs?: unknown;
  private readonly waits = new Map<string, Interval>();

  recordWait(id: string, startedAt: number, finishedAt?: number) {
    this.waits.set(id, { startedAt, finishedAt });
  }

  modelDurationMs(): number | undefined {
    const direct = this.providerDurationMs;
    if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) return Math.round(direct);

    const { startedAt, finishedAt } = this;
    if (startedAt === undefined || finishedAt === undefined || finishedAt < startedAt) return undefined;

    // Accumulate gaps between waits. Parallel tools and nested approvals
    // must only exclude the overlapping portion once.
    let cursor = startedAt;
    let duration = 0;
    for (const wait of [...this.waits.values()].sort((a, b) => a.startedAt - b.startedAt)) {
      if (wait.startedAt >= finishedAt) break;
      if (wait.finishedAt === undefined || wait.finishedAt < wait.startedAt) return undefined;
      duration += Math.max(0, wait.startedAt - cursor);
      cursor = Math.max(cursor, wait.finishedAt);
    }
    return duration + Math.max(0, finishedAt - cursor);
  }
}
