// What the snapshot content route may hand a browser inline.
//
// Issue #10059: `.svg` is a `sketch` artifact, so its chat card renders the
// frozen snapshot through `<img>`. The route forced every non-raster type to
// `application/octet-stream`, and an `<img>` cannot decode that, so every SVG
// card was a broken image even though the bytes had been captured correctly.
//
// The carve-out has to stay narrow. SVG is a document that can carry script,
// so it is served under its own type ONLY together with a sandboxing CSP and
// the attachment disposition: `<img>` still renders it, while a direct
// navigation downloads it instead of rendering a scriptable document in the
// app's own origin. Everything else keeps the octet-stream download.

import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { closeDatabase, openDatabase } from '../src/db.js';
import { createChatArtifactBlobStore } from '../src/chat-artifacts/blob-store.js';
import { captureChatArtifactSnapshotFromBytes } from '../src/chat-artifacts/capture.js';

const SVG_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'
  + '<rect width="8" height="8" fill="red"/></svg>',
  'utf8',
);
const HTML_BYTES = Buffer.from('<!doctype html><html><body>cover</body></html>', 'utf8');

const SANDBOXED_SVG_CSP =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";

describe('chat artifact snapshot renderability', () => {
  let server: http.Server;
  let baseUrl: string;
  const projectId = 'proj-snapshot-content-type';
  let svgSnapshotId = '';
  let htmlCoverSnapshotId = '';

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;

    const created = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: projectId, name: projectId }),
    });
    expect(created.status).toBe(200);

    const dataDir = process.env.OD_DATA_DIR!;
    const db = openDatabase(dataDir, { dataDir });
    const blobs = createChatArtifactBlobStore({ dataDir });

    // What the run-terminal capture actually stores for a `.svg` artifact
    // (`kindFor` buckets it as `sketch`, `mimeFor` declares image/svg+xml).
    const svg = await captureChatArtifactSnapshotFromBytes({ db, blobs }, {
      projectId,
      projectRelativePath: 'icons/mark.svg',
      kind: 'sketch',
      mime: 'image/svg+xml',
      bytes: SVG_BYTES,
    });
    expect(svg.state).toBe('ready');
    svgSnapshotId = svg.snapshotId;

    // A cover is the one way a document-shaped type reaches the store without
    // being the artifact's original bytes. It exists here as the counter-
    // control for "not every type got cheaper to inline".
    const cover = await captureChatArtifactSnapshotFromBytes({ db, blobs }, {
      projectId,
      projectRelativePath: 'deck.html',
      kind: 'html',
      mime: 'text/html; charset=utf-8',
      bytes: HTML_BYTES,
      role: 'thumbnail',
      advanceWorkspaceLatest: false,
    });
    expect(cover.state).toBe('ready');
    htmlCoverSnapshotId = cover.snapshotId;
  }, 60_000);

  afterAll(async () => {
    closeDatabase();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 60_000);

  it('serves an SVG snapshot as a renderable image under a sandboxing CSP', async () => {
    const res = await fetch(
      `${baseUrl}/api/projects/${projectId}/chat-artifact-snapshots/${svgSnapshotId}/content`,
    );
    expect(res.status).toBe(200);
    // An <img> can only render a real image type.
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    // A direct navigation to this URL must keep downloading, not render.
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-disposition')).toContain('mark.svg');
    // And if anything ever does render it, the document gets no script and no
    // network access.
    expect(res.headers.get('content-security-policy')).toBe(SANDBOXED_SVG_CSP);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(SVG_BYTES);
  });

  it('still serves a document-shaped snapshot as an attachment', async () => {
    const res = await fetch(
      `${baseUrl}/api/projects/${projectId}/chat-artifact-snapshots/${htmlCoverSnapshotId}/thumbnail`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(Buffer.from(await res.arrayBuffer())).toEqual(HTML_BYTES);
  });
});
