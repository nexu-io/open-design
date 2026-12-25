export type StorageFailure = "full" | "readonly" | "denied";

export function storageFailure(error: unknown): StorageFailure | undefined {
  const e = error as { code?: string; errcode?: number } | null;
  switch (e?.code) {
    case "ENOSPC": case "EDQUOT": return "full";
    case "EROFS": return "readonly";
    case "EACCES": case "EPERM": return "denied";
    case "ERR_SQLITE_ERROR":
      switch ((e.errcode ?? 0) & 255) {
        case 13: return "full";
        case 8: return "readonly";
        case 3: return "denied";
      }
  }
}
