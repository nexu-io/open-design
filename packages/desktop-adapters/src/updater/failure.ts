type FailureKind = "date" | "disk" | "network" | "verification" | "reinstall" | "launch" | "other";

export class UpdateFailure extends Error {
  readonly kind: FailureKind;
  constructor(kind: FailureKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

// Never pass native tool output, the URL or a local path to the dialog.
export function updateFailureKind(error: unknown): FailureKind {
  if (error instanceof UpdateFailure) return error.kind;
  if (error instanceof Error && "code" in error) {
    switch (error.code) {
      case "CERT_HAS_EXPIRED":
      case "CERT_NOT_YET_VALID":
      case "ERR_CERT_DATE_INVALID": return "date";
      case "ENOSPC":
      case "EDQUOT": return "disk";
      case "ENOTFOUND":
      case "EAI_AGAIN":
      case "ENETUNREACH":
      case "EHOSTUNREACH":
      case "ETIMEDOUT":
      case "ECONNREFUSED":
      case "ECONNRESET": return "network";
    }
  }
  return "other";
}
