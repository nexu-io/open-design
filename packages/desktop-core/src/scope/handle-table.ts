import { randomBytes } from "node:crypto";
import type { DisposableScope } from "./disposable-scope.js";

export const HANDLE_OPS = {
  READ: 1,
  UPLOAD: 2,
  DRAG_OUT: 4,
  DELETE: 8,
} as const;

export type HandleOpFlag = (typeof HANDLE_OPS)[keyof typeof HANDLE_OPS];

export interface ScopedHandleBinding {
  readonly accountId: string;
  readonly workspaceId: string;
  readonly origin: string;
  readonly docGeneration: number;
}

export interface CoreScopedHandle<TMeta = unknown> extends ScopedHandleBinding {
  readonly handleId: string;
  readonly opsMask: number;
  readonly exportable: boolean;
  readonly expiresAtMs: number;
  readonly meta: TMeta;
}

export interface IssueCoreHandleParams<TMeta> extends ScopedHandleBinding {
  readonly scope: DisposableScope;
  readonly opsMask: number;
  readonly exportable: boolean;
  readonly ttlMs: number;
  readonly monotonicNowMs: number;
  readonly meta: TMeta;
}

export type HandleResolveResult<TMeta> =
  | { readonly ok: true; readonly handle: CoreScopedHandle<TMeta> }
  | {
      readonly ok: false;
      readonly reason: "not_found" | "expired" | "binding_mismatch" | "op_forbidden" | "not_exportable";
    };

/**
 * Pure 128-bit CSPRNG handle registry bound to hierarchical DisposableScope trees.
 * Disposing AccountScope or ViewScope synchronously revokes all attached handles in <1ms.
 */
export class ScopedHandleTable<TMeta = unknown> {
  private readonly records = new Map<string, {
    handle: CoreScopedHandle<TMeta>;
    scope: DisposableScope;
    detach: () => void;
  }>();

  public issue(params: IssueCoreHandleParams<TMeta>): CoreScopedHandle<TMeta> {
    if (params.scope.isDisposed) {
      throw new Error("Cannot issue handle into a disposed scope");
    }
    const { opsMask, monotonicNowMs, ttlMs } = params;
    const expiresAtMs = monotonicNowMs + ttlMs;
    if (!Number.isFinite(monotonicNowMs) || monotonicNowMs <= 0 ||
        !Number.isFinite(ttlMs) || ttlMs <= 0 || !Number.isFinite(expiresAtMs) || expiresAtMs <= monotonicNowMs) {
      throw new RangeError("Invalid handle lifetime");
    }
    const allowed = HANDLE_OPS.READ | HANDLE_OPS.UPLOAD | HANDLE_OPS.DRAG_OUT | HANDLE_OPS.DELETE;
    if (!Number.isInteger(opsMask) || opsMask <= 0 || (opsMask & allowed) !== opsMask) {
      throw new RangeError("Invalid handle operations");
    }
    if (this.records.size >= 1024) {
      for (const [id, entry] of this.records) {
        if (entry.scope.isDisposed || entry.handle.expiresAtMs <= monotonicNowMs) this.revoke(id);
      }
      if (this.records.size >= 1024) throw new RangeError("Handle table at capacity");
    }
    const handleId = `hdl_${randomBytes(16).toString("hex")}`;
    const record: CoreScopedHandle<TMeta> = Object.freeze({
      handleId,
      accountId: params.accountId,
      workspaceId: params.workspaceId,
      origin: params.origin,
      docGeneration: params.docGeneration,
      opsMask: params.opsMask,
      exportable: params.exportable,
      expiresAtMs,
      meta: params.meta,
    });

    const detach = params.scope.addCleanup(() => {
      this.records.delete(handleId);
    });
    this.records.set(handleId, { handle: record, scope: params.scope, detach });
    return record;
  }

  public resolve(
    handleId: string,
    caller: ScopedHandleBinding,
    requiredOp: HandleOpFlag,
    monotonicNowMs: number,
  ): HandleResolveResult<TMeta> {
    const entry = this.records.get(handleId);
    if (entry === undefined || entry.scope.isDisposed) {
      return { ok: false, reason: "not_found" };
    }
    const record = entry.handle;
    if (!Number.isFinite(monotonicNowMs) || monotonicNowMs <= 0) return { ok: false, reason: "expired" };
    if (monotonicNowMs >= record.expiresAtMs) {
      this.revoke(handleId);
      return { ok: false, reason: "expired" };
    }
    if (
      record.accountId !== caller.accountId ||
      record.workspaceId !== caller.workspaceId ||
      record.origin !== caller.origin ||
      record.docGeneration !== caller.docGeneration
    ) {
      return { ok: false, reason: "binding_mismatch" };
    }
    if (!Object.values(HANDLE_OPS).includes(requiredOp) || (record.opsMask & requiredOp) !== requiredOp) {
      return { ok: false, reason: "op_forbidden" };
    }
    if (requiredOp === HANDLE_OPS.DRAG_OUT && !record.exportable) {
      return { ok: false, reason: "not_exportable" };
    }
    return { ok: true, handle: record };
  }

  public revoke(handleId: string): boolean {
    const entry = this.records.get(handleId);
    if (!entry) return false;
    this.records.delete(handleId);
    entry.detach();
    return true;
  }

  public get size(): number {
    return this.records.size;
  }
}
