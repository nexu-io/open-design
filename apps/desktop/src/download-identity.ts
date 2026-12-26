import type { BigIntStats } from "node:fs";

// On Windows bigint preserves the full volume/file ID. Include creation time
// for recycled IDs. A volume returning no file ID cannot authorize deletion.
export function downloadIdentity(stat: BigIntStats): string | undefined {
  return stat.ino === 0n ? undefined : [stat.dev, stat.ino, stat.birthtimeNs].join("/");
}
