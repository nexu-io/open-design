import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CloudDataOwner } from '../../shared/cloud-data-dir.ts';
import type { CloudTrackingBridgeActor } from '../../shared/cloud-tracking-bridge.ts';
import type { AmrPilotSession } from '../auth/amr-pilot-auth.ts';

export type SaveChatUpload = (
  owner: CloudDataOwner,
  file: { name: string; relativePath: string; chatId?: string; mimeType: string; sizeBytes: number },
  bytes: Buffer,
) => Promise<unknown>;

export interface CloudBridgeRequestHandler {
  handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
    owner: CloudDataOwner,
    session?: AmrPilotSession,
    trackingActor?: CloudTrackingBridgeActor,
    requestOptions?: { oauthRestricted?: boolean },
  ): Promise<void>;
}
