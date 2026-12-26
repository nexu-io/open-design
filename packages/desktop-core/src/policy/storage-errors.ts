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

export function startupFailure(error: unknown): StorageFailure | "busy" | "conflict" | "longPath" | "unsupported" | "open" | undefined {
  const e = error as { code?: string; errcode?: number } | null;
  if (e?.code === "ENOTSUP" || e?.code === "ENOSYS" || e?.code === "EXDEV") return "unsupported";
  if (e?.code === "ENAMETOOLONG") return "longPath";
  if (e?.code === "ENOTDIR" || e?.code === "EEXIST" || e?.code === "ELOOP") return "conflict";
  if (e?.code === "EBUSY") return "busy";
  if (e?.code === "ERR_SQLITE_ERROR") {
    switch ((e.errcode ?? 0) & 255) {
      case 5: case 6: return "busy";
      case 14: return "open";
    }
  }
  return storageFailure(error);
}
