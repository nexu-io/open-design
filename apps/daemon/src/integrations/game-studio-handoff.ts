import { createHash } from 'node:crypto';
import {
  GAME_STUDIO_HANDOFF_SCHEMA,
  GAME_STUDIO_HTML_MAX_BYTES,
  gameStudioHandoffSchema,
  gameStudioSelectionSchema,
  type GameStudioHandoff,
} from '@open-design/contracts';

export interface GameStudioHandoffPackage {
  manifest: GameStudioHandoff;
  /** Selected HTML export bytes only; never a project tree or local path. */
  html?: Buffer;
}

/**
 * Build a handoff package from a confirmed selection. For a local source the
 * caller supplies the exact user-reviewed HTML export bytes (no file reads).
 * No discovery, project lookup, upload, network call or HTML execution.
 */
export function prepareGameStudioHandoff(
  selection: unknown,
  selectedHtml?: Uint8Array,
): GameStudioHandoffPackage {
  const { requestId, destinationWorkspaceId, source } = gameStudioSelectionSchema.parse(selection);
  const header = { schema: GAME_STUDIO_HANDOFF_SCHEMA, requestId, destinationWorkspaceId };
  if (source.kind !== 'local-html-export') {
    if (selectedHtml !== undefined) throw new Error('Unexpected HTML attachment');
    return { manifest: gameStudioHandoffSchema.parse({ ...header, source }) };
  }
  if (!(selectedHtml instanceof Uint8Array) || !selectedHtml.byteLength || selectedHtml.byteLength > GAME_STUDIO_HTML_MAX_BYTES) {
    throw new Error('Missing or oversized HTML export');
  }
  const html = Buffer.from(selectedHtml);
  const manifest = gameStudioHandoffSchema.parse({
    ...header,
    source: {
      ...source,
      sha256: createHash('sha256').update(html).digest('hex'),
      byteLength: html.byteLength,
    },
  });
  return { manifest, html };
}
