import { z } from 'zod';

// Draft, fixture-only protocol. No runtime endpoint or transport is registered.
export const GAME_STUDIO_HANDOFF_SCHEMA = 'open-design.game-studio-handoff.v1';
export const GAME_STUDIO_HTML_MAX_BYTES = 16 * 1024 * 1024;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const localSelection = z.object({
  product: z.literal('open-design'),
  kind: z.literal('local-html-export'),
}).strict();
const localSource = localSelection.extend({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteLength: z.number().int().positive().max(GAME_STUDIO_HTML_MAX_BYTES),
}).strict();

// A sourceRef is issued by the Game source picker, not constructed from a
// bookmark, project ID or URL. It conveys no authorization by itself.
const sourceRef = z.string().min(16).max(2048).regex(/^[A-Za-z0-9._~-]+$/);
const cloudSelection = z.object({
  product: z.literal('opengame'),
  kind: z.literal('cloud-project'),
  sourceRef,
}).strict();
const templateSelection = cloudSelection.extend({
  kind: z.literal('template'),
}).strict();

const destination = {
  requestId: z.string().uuid().transform((value) => value.toLowerCase()),
  destinationWorkspaceId: id,
};

export const gameStudioSelectionSchema = z.object({
  ...destination,
  // The calling surface must collect explicit user confirmation; this flag
  // alone is not proof of intent or authorization.
  confirmed: z.literal(true),
  source: z.discriminatedUnion('kind', [localSelection, cloudSelection, templateSelection]),
}).strict();

export const gameStudioHandoffSchema = z.object({
  schema: z.literal(GAME_STUDIO_HANDOFF_SCHEMA),
  ...destination,
  source: z.discriminatedUnion('kind', [localSource, cloudSelection, templateSelection]),
}).strict();

export type GameStudioHandoff = z.infer<typeof gameStudioHandoffSchema>;
export type GameStudioSelection = z.infer<typeof gameStudioSelectionSchema>;

// Canonical identity after the receiving service verifies the source.
// Neither the caller nor the old client's local project ID supplies this.
export interface GameStudioHandoffReceipt {
  requestId: string;
  destinationWorkspaceId: string;
  gameProjectId: string;
  source: {
    product: 'open-design';
    kind: 'local-html-export';
    sha256: string;
  } | {
    product: 'opengame';
    kind: 'cloud-project' | 'template';
    sourceId: string;
    revision: string;
  };
}
