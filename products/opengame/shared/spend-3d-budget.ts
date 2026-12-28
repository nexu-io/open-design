/**
 * Shared contract and process-wide registry for the 3D generation weighted budget guard (OPEND-6572).
 *
 * Kept under `shared/` with zero `gateway/` imports so `tsconfig.cloud.json` can wire the Redis
 * multi-replica store in `src/entrypoints/api.ts` while `gateway/capability-center.ts` falls back
 * to its single-process in-memory Map when no shared store is configured (local desktop mode).
 */

export type Reserve3dSpendSlotInput = {
  workspaceDir: string;
  scopeId: string;
  requestId: string;
  units: number;
  capUnits: number;
  operation: string;
  capabilityId: string;
  allowOverCap?: boolean;
};

export type Reserve3dSpendSlotResult =
  | {
      allowed: true;
      deduplicated: boolean;
      owned: boolean;
      usedUnits: number;
      requestedUnits: number;
      projectedUnits: number;
      capUnits: number;
      remainingUnits: number;
      scopeId: string;
    }
  | {
      allowed: false;
      overCap: true;
      deduplicated: false;
      owned: false;
      usedUnits: number;
      requestedUnits: number;
      projectedUnits: number;
      capUnits: number;
      remainingUnits: number;
      scopeId: string;
    };

export interface Spend3dBudgetStore {
  reserve(input: Reserve3dSpendSlotInput): Promise<Reserve3dSpendSlotResult>;
  commit(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean>;
  isCommitted(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean>;
  rollback(workspaceDir: string, scopeId: string, requestId: string): Promise<boolean>;
  getUsage(workspaceDir: string, scopeId: string): Promise<{ usedUnits: number; requestIds: string[] }>;
  reset(workspaceDir?: string, scopeId?: string): Promise<void>;
}

let activeSpend3dBudgetStore: Spend3dBudgetStore | null = null;

export function set3dSpendBudgetStore(store: Spend3dBudgetStore | null): void {
  activeSpend3dBudgetStore = store;
}

export function get3dSpendBudgetStore(): Spend3dBudgetStore | null {
  return activeSpend3dBudgetStore;
}
