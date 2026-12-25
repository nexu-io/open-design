import path from 'node:path';
import type {
  MigrationAccountResponse,
  MigrationApprovalRequest,
  MigrationApprovalResponse,
  MigrationDesktopPrincipal,
  MigrationLedgerResponse,
  MigrationLedgerUpdateRequest,
  MigrationLimits,
  MigrationManifestRequest,
  MigrationManifestResponse,
  MigrationReceiptsRequest,
  MigrationReceiptsResponse,
  MigrationScanRequest,
  MigrationScanResponse,
  MigrationSoftHideRequest,
  MigrationSoftHideResponse,
} from '@open-design/contracts';
import { createReceiptStore } from './receipts.js';
import { createScanner, type Source } from './scanner.js';
import {
  createMigrationTicketVerifier,
  type MigrationTicketClaims,
  type MigrationTicketVerifier,
} from './ticket.js';

export interface CreateCloudMigrationOptions {
  dataDir: string;
  stateFilePath?: string;
  sources: () => Source[];
  desktopEmail?: () => string;
  desktopPrincipal?: () => MigrationDesktopPrincipal | null;
  ticketVerifier?: MigrationTicketVerifier;
  requireTicket?: boolean;
  allowExternal?: boolean;
  snapshotTtlMs?: number;
  limits?: MigrationLimits;
}

export function createCloudMigration(options: CreateCloudMigrationOptions) {
  const override = options.stateFilePath ?? process.env.OPEN_DESIGN_MIGRATION_STATE_PATH;
  const store = createReceiptStore(
    override ?? path.join(options.dataDir, 'cloud-migration.json'),
    override
      ? () => [
        path.join(options.dataDir, 'projects'),
        ...options.sources().map(source => source.directory),
        ...(process.env.OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS ?? '').split(path.delimiter).filter(Boolean),
      ]
      : undefined,
  );
  const scanner = createScanner(options.sources, options.allowExternal ?? true, options.dataDir, {
    store,
    ...(options.snapshotTtlMs !== undefined ? { snapshotTtlMs: options.snapshotTtlMs } : {}),
    ...(options.limits !== undefined ? { limits: options.limits } : {}),
  });
  const verifier = options.ticketVerifier ?? createMigrationTicketVerifier();
  const requireTicket = options.requireTicket ?? true;

  function resolvePrincipal(): MigrationDesktopPrincipal | null {
    return options.desktopPrincipal?.() ?? null;
  }

  function resolveEmail(): string {
    const principal = resolvePrincipal();
    if (principal?.email?.trim()) return principal.email.trim();
    return options.desktopEmail?.()?.trim() ?? '';
  }

  async function verifyCaller(
    ticket: string | undefined,
    verifyOptions?: { expectedWorkspaceId?: string },
  ): Promise<MigrationTicketClaims | null> {
    const trimmed = typeof ticket === 'string' ? ticket.trim() : '';
    if (!requireTicket && !trimmed) return null;
    return verifier.verify(trimmed, resolvePrincipal(), verifyOptions);
  }

  return {
    read: store.read,
    revokeTicketJti: verifier.revokeJti,

    async account(ticket?: string): Promise<MigrationAccountResponse> {
      const principal = resolvePrincipal();
      const sources = options.sources();
      let teamProjectCount = 0;
      let personalProjectCount = 0;
      let unboundProjectCount = 0;
      for (const source of sources) {
        if (source.workspaceVisibility === 'team') teamProjectCount++;
        else if (source.workspaceVisibility === 'personal') personalProjectCount++;
        else unboundProjectCount++;
      }
      let principalVerified = false;
      if (ticket?.trim()) {
        await verifier.verify(ticket, principal);
        principalVerified = true;
      }
      return {
        desktopEmail: resolveEmail(),
        desktopUserId: principal?.appUserId ?? null,
        amrProfile: principal?.profile ?? null,
        ticketRequired: requireTicket,
        principalVerified,
        localProjectCount: sources.length,
        totalIndexedProjectCount: sources.length,
        teamProjectCount,
        personalProjectCount,
        unboundProjectCount,
      };
    },

    async scan(input: MigrationScanRequest, ticket?: string): Promise<MigrationScanResponse> {
      const claims = await verifyCaller(ticket ?? input.ticket);
      const principal = resolvePrincipal();
      const principalSubject = claims?.sub ?? principal?.appUserId;
      const scanResult = await scanner.scan(input, principalSubject ? { principalSubject } : undefined);
      return {
        ...scanResult,
        desktopEmail: resolveEmail(),
        desktopUserId: principal?.appUserId ?? null,
        ...store.read(),
      };
    },

    async approveExternalFiles(input: MigrationApprovalRequest, ticket?: string): Promise<MigrationApprovalResponse> {
      const claims = await verifyCaller(ticket ?? input.ticket);
      return scanner.approveExternalFiles(input, claims?.sub ? { principalSubject: claims.sub } : undefined);
    },

    async buildApprovedManifest(input: MigrationManifestRequest, ticket?: string): Promise<MigrationManifestResponse> {
      const claims = await verifyCaller(ticket ?? input.ticket);
      return scanner.buildApprovedManifest(input, {
        ...(claims?.sub ? { principalSubject: claims.sub } : {}),
        ...(claims?.workspaceId ? { targetWorkspaceId: claims.workspaceId } : {}),
      });
    },

    async readApprovedBlob(
      input: { snapshotId: string; sha256: string },
      ticket?: string,
    ): Promise<Buffer> {
      const claims = await verifyCaller(ticket);
      return scanner.readApprovedBlob(input, claims?.sub ? { principalSubject: claims.sub } : undefined);
    },

    async updateReceipts(input: MigrationReceiptsRequest, ticket?: string): Promise<MigrationReceiptsResponse> {
      const claims = await verifyCaller(ticket ?? input.ticket);
      if (claims?.workspaceId && Array.isArray(input.upsert)) {
        for (const entry of input.upsert) {
          if (entry && typeof entry.workspaceId === 'string') {
            await verifier.verify(ticket ?? input.ticket, resolvePrincipal(), {
              expectedWorkspaceId: entry.workspaceId,
            });
          }
        }
      }
      return store.updateReceipts(input, claims?.sub ? { principalSubject: claims.sub } : undefined);
    },

    async setLocalSoftHide(input: MigrationSoftHideRequest, ticket?: string): Promise<MigrationSoftHideResponse> {
      await verifyCaller(ticket ?? input.ticket);
      return store.setLocalSoftHide(input);
    },

    async getLedger(ticket?: string): Promise<MigrationLedgerResponse> {
      await verifyCaller(ticket);
      return store.getLedger();
    },

    async updateLedger(input: MigrationLedgerUpdateRequest, ticket?: string): Promise<MigrationLedgerResponse> {
      const claims = await verifyCaller(
        ticket ?? input.ticket,
        input.targetWorkspaceId ? { expectedWorkspaceId: input.targetWorkspaceId } : undefined,
      );
      return store.updateLedger(input, claims?.sub ? { principalSubject: claims.sub } : undefined);
    },
  };
}
