import { Router, type Express, type Request } from 'express';
import { MIGRATION_TICKET_HEADER } from '@open-design/contracts';
import type { createCloudMigration } from '../cloud-migration/index.js';
import { MigrationError } from '../cloud-migration/policy.js';

function trusted(origin: string) {
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) return false;
    if (process.env.CLOUD_MIGRATION_ALLOWED_ORIGINS?.split(',').some(value => value.trim() === origin)) return true;
    if (url.protocol === 'http:') return ['localhost', '127.0.0.1'].includes(url.hostname);
    return !url.port && (url.hostname === 'open-design-cloud.powerformer.net' ||
      url.hostname.endsWith('.open-design.powerformer.net') ||
      url.hostname === 'open-design.ai' || url.hostname.endsWith('.open-design.ai'));
  } catch {
    return false;
  }
}

function readTicket(req: Request): string | undefined {
  const fromHeader = req.header(MIGRATION_TICKET_HEADER);
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();
  const body = req.body as { ticket?: unknown } | undefined;
  if (body && typeof body.ticket === 'string' && body.ticket.trim()) return body.ticket.trim();
  return undefined;
}

export function registerCloudMigrationRoutes(app: Express, service: ReturnType<typeof createCloudMigration>) {
  const router = Router();
  router.use((req, res, next) => {
    res.vary('Origin');
    res.set('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!trusted(origin)) return res.sendStatus(403);
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-OD-Migration-Ticket',
        'Access-Control-Allow-Private-Network': 'true',
      });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  router.get('/account', async (req, res) => res.json(await service.account(readTicket(req))));
  router.post('/scan', async (req, res) => res.json(await service.scan(req.body ?? {}, readTicket(req))));
  router.post('/approve-external', async (req, res) => res.json(await service.approveExternalFiles(req.body ?? {}, readTicket(req))));
  router.post('/manifest', async (req, res) => res.json(await service.buildApprovedManifest(req.body ?? {}, readTicket(req))));
  router.get('/blobs/:snapshotId/:sha256', async (req, res) => {
    const bytes = await service.readApprovedBlob(req.params, readTicket(req));
    res.type('application/octet-stream').send(bytes);
  });
  router.post('/receipts', async (req, res) => res.json(await service.updateReceipts(req.body ?? {}, readTicket(req))));
  router.post('/soft-hide', async (req, res) => res.json(await service.setLocalSoftHide(req.body ?? {}, readTicket(req))));
  router.get('/ledger', async (req, res) => res.json(await service.getLedger(readTicket(req))));
  router.post('/ledger', async (req, res) => res.json(await service.updateLedger(req.body ?? {}, readTicket(req))));
  router.use((error: unknown, _req: import('express').Request, res: import('express').Response, _next: import('express').NextFunction) => {
    if (error instanceof MigrationError) {
      return res.status(error.status).json({
        error: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }
    res.status(500).json({ error: 'Local migration failed' });
  });
  app.use('/api/cloud-migration', router);
}
