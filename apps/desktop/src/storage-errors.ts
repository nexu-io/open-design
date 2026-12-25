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

export function storageMessage(reason: StorageFailure, zh: boolean, startup = false): string {
  if (startup) {
    if (reason === "full") return zh ? "应用数据盘空间不足。请释放空间后重试。" : "Free space on the app data drive and retry.";
    if (reason === "readonly") return zh ? "应用数据盘为只读。请恢复写入后重试。" : "The app data drive is read-only. Enable writing and retry.";
    return zh ? "无权写入应用数据目录。请检查权限后重试。" : "No permission to write app data. Check permissions and retry.";
  }
  if (reason === "full") return zh ? "保存位置空间不足。" : "Not enough space at the save location.";
  if (reason === "readonly") return zh ? "保存位置为只读。" : "The save location is read-only.";
  return zh ? "无权写入保存位置。" : "No permission to write to the save location.";
}
