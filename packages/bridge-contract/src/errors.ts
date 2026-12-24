import { z } from "zod";

export const ERROR_FAMILIES = [
  "UNAUTHORIZED",
  "FORBIDDEN",
  "INVALID_INPUT",
  "CONFLICT",
  "LIFECYCLE_CANCELLED",
  "PRECONDITION_FAILED",
  "QUOTA_EXCEEDED",
  "TRANSIENT_IO",
  "EXEC_FAILED",
  "INTERNAL_ERROR",
] as const;

export type ErrorFamily = (typeof ERROR_FAMILIES)[number];

export const WELL_KNOWN_SUBCODES = [
  "user_cancelled",
  "network_offline",
  "clock_skew",
  "shell_upgrade_required",
  "account_switching",
  "active_cloud_job",
  "storage_corrupt",
] as const;

export type WellKnownSubcode = (typeof WELL_KNOWN_SUBCODES)[number];

/** Only user_cancelled and network_offline are excluded from Cohort-Completion auto-brake denominators. */
export const BRAKE_EXCLUDED_SUBCODES: readonly WellKnownSubcode[] = [
  "user_cancelled",
  "network_offline",
] as const;

export type LocalSubcode = `${string}.${string}`;
export type ErrorSubcode = WellKnownSubcode | LocalSubcode;

export interface ErrorCatalogEntry {
  readonly code: ErrorFamily;
  readonly retryable: boolean;
  readonly messages: {
    readonly en: string;
    readonly zh: string;
  };
}

export const ERROR_CATALOG: Readonly<Record<ErrorFamily, ErrorCatalogEntry>> = {
  UNAUTHORIZED: {
    code: "UNAUTHORIZED",
    retryable: false,
    messages: {
      en: "Authentication is required to perform this action.",
      zh: "需要登录后才能执行此操作。",
    },
  },
  FORBIDDEN: {
    code: "FORBIDDEN",
    retryable: false,
    messages: {
      en: "This action is blocked by desktop security policy.",
      zh: "该操作已被桌面端安全策略拒绝。",
    },
  },
  INVALID_INPUT: {
    code: "INVALID_INPUT",
    retryable: false,
    messages: {
      en: "The provided request parameters are invalid.",
      zh: "请求参数格式或内容无效。",
    },
  },
  CONFLICT: {
    code: "CONFLICT",
    retryable: false,
    messages: {
      en: "A conflicting state change or cloud job is already active.",
      zh: "当前存在冲突的状态变更或活跃的云端任务。",
    },
  },
  LIFECYCLE_CANCELLED: {
    code: "LIFECYCLE_CANCELLED",
    retryable: false,
    messages: {
      en: "The operation was cancelled due to a lifecycle or navigation change.",
      zh: "由于生命周期变化或页面导航，操作已取消。",
    },
  },
  PRECONDITION_FAILED: {
    code: "PRECONDITION_FAILED",
    retryable: false,
    messages: {
      en: "A required system or version precondition was not met.",
      zh: "未满足所需的系统或版本前置条件。",
    },
  },
  QUOTA_EXCEEDED: {
    code: "QUOTA_EXCEEDED",
    retryable: false,
    messages: {
      en: "Disk, memory, or rate-limit quota was exceeded.",
      zh: "已超出磁盘、内存或调用频率配额。",
    },
  },
  TRANSIENT_IO: {
    code: "TRANSIENT_IO",
    retryable: true,
    messages: {
      en: "A temporary network or filesystem error occurred. Please retry.",
      zh: "发生临时网络或文件系统错误，请重试。",
    },
  },
  EXEC_FAILED: {
    code: "EXEC_FAILED",
    retryable: false,
    messages: {
      en: "The local execution task failed to complete.",
      zh: "本地执行任务未能成功完成。",
    },
  },
  INTERNAL_ERROR: {
    code: "INTERNAL_ERROR",
    retryable: false,
    messages: {
      en: "An unexpected internal desktop error occurred.",
      zh: "桌面端发生未预期的内部错误。",
    },
  },
} as const;

export interface CanonicalError {
  readonly code: ErrorFamily;
  readonly subcode?: ErrorSubcode | undefined;
  readonly retryable: boolean;
  readonly incidentId: string;
  readonly messageKey: string;
}

const wellKnownSet: ReadonlySet<string> = new Set<string>(WELL_KNOWN_SUBCODES);
const brakeExcludedSet: ReadonlySet<string> = new Set<string>(BRAKE_EXCLUDED_SUBCODES);
const localSubcodeRe = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*$/;

export function isWellKnownSubcode(value: string): value is WellKnownSubcode {
  return wellKnownSet.has(value);
}

export function isValidErrorSubcode(value: string): value is ErrorSubcode {
  return isWellKnownSubcode(value) || localSubcodeRe.test(value);
}

export function isExcludedFromBrakeDenominator(subcode: string | undefined): boolean {
  return subcode !== undefined && brakeExcludedSet.has(subcode);
}

export const CanonicalErrorSchema: z.ZodType<CanonicalError> = z.strictObject({
  code: z.enum(ERROR_FAMILIES),
  subcode: z
    .string().max(128)
    .refine(isValidErrorSubcode, "Subcode must be a WellKnownSubcode or <capability>.<snake_case>")
    .optional(),
  retryable: z.boolean(),
  incidentId: z.string().min(8).max(128).regex(/^\S+$/),
  messageKey: z.string().min(1).max(192),
}).refine(e => {
  const key = "desktop.error." + e.code.toLowerCase() + (e.subcode ? "." + e.subcode : "");
  return e.retryable === ERROR_CATALOG[e.code].retryable && e.messageKey === key;
}) as z.ZodType<CanonicalError>;

export function createCanonicalError(
  code: ErrorFamily,
  incidentId: string,
  subcode?: ErrorSubcode,
): CanonicalError {
  const entry = ERROR_CATALOG[code];
  return subcode === undefined
    ? {
        code,
        retryable: entry.retryable,
        incidentId,
        messageKey: `desktop.error.${code.toLowerCase()}`,
      }
    : {
        code,
        subcode,
        retryable: entry.retryable,
        incidentId,
        messageKey: `desktop.error.${code.toLowerCase()}.${subcode}`,
      };
}
