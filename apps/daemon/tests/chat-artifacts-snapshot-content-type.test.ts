// What the snapshot content route may hand a browser inline, and for how long
// it may cache that answer.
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
//
// CACHE is pinned here too: the same snapshot id used to answer with a
// year-long immutable octet-stream, so a browser that cached that answer kept
// the broken image after the daemon changed. The SVG variant must therefore
// carry its own validator and revalidate, and the projected URL must move.

import type http from 'node:http';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { closeDatabase, openDatabase } from '../src/db.js';
import { createChatArtifactBlobStore } from '../src/chat-artifacts/blob-store.js';
import { captureChatArtifactSnapshotFromBytes } from '../src/chat-artifacts/capture.js';
import { projectChatArtifactRefs } from '../src/chat-artifacts/refs.js';
import { markSnapshotReady, replaceMessageArtifacts } from '../src/chat-artifacts/store.js';
import { SANDBOXED_IMAGE_CSP } from '../src/chat-artifacts/snapshot-delivery.js';

const SVG_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'
  + '<rect width="8" height="8" fill="red"/></svg>',
  'utf8',
);
const SVG_WITH_CHARSET_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><circle cx="2" cy="2" r="2"/></svg>',
  'utf8',
);
const HTML_BYTES = Buffer.from('<!doctype html><html><body>snapshot</body></html>', 'utf8');
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

const digestOf = (buf: Buffer) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;

describe('chat artifact snapshot renderability', () => {
  let server: http.Server;
  let baseUrl: string;
  let db: ReturnType<typeof openDatabase>;
  const projectId = 'proj-snapshot-content-type';
  const conversationId = 'conv-snapshot-content-type';
  const messageId = 'msg-snapshot-content-type';
  let svgSnapshotId = '';
  let svgWithCharsetSnapshotId = '';
  let htmlSnapshotId = '';
  let pngSnapshotId = '';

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
    db = openDatabase(dataDir, { dataDir });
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

    // A declared type may carry parameters; the parameters must not change
    // which type this is, and must survive on the response.
    const svgWithCharset = await captureChatArtifactSnapshotFromBytes({ db, blobs }, {
      projectId,
      projectRelativePath: 'icons/badge.svg',
      kind: 'sketch',
      mime: 'image/svg+xml; charset=utf-8',
      bytes: SVG_WITH_CHARSET_BYTES,
    });
    expect(svgWithCharset.state).toBe('ready');
    svgWithCharsetSnapshotId = svgWithCharset.snapshotId;

    // A document-shaped type only reaches the content column through legacy
    // rows, so seed one from bytes that are already installed: capture as a
    // cover, then promote the same digest to the content column.
    const documentBytes = await captureChatArtifactSnapshotFromBytes({ db, blobs }, {
      projectId,
      projectRelativePath: 'notes.html',
      kind: 'html',
      mime: 'text/html; charset=utf-8',
      bytes: HTML_BYTES,
      role: 'thumbnail',
      advanceWorkspaceLatest: false,
    });
    expect(documentBytes.state).toBe('ready');
    expect(documentBytes.contentDigest).toBe(digestOf(HTML_BYTES));
    htmlSnapshotId = documentBytes.snapshotId;
    markSnapshotReady(db, {
      id: htmlSnapshotId,
      contentDigest: documentBytes.contentDigest ?? null,
    });

    // An inert type with a declared parameter: the parameter must survive, and
    // the URL must stay exactly where it was before this change.
    const png = await captureChatArtifactSnapshotFromBytes({ db, blobs }, {
      projectId,
      projectRelativePath: 'shots/hero.png',
      kind: 'image',
      mime: 'image/png; charset=binary',
      bytes: PNG_BYTES,
    });
    expect(png.state).toBe('ready');
    pngSnapshotId = png.snapshotId;

    const now = Date.now();
    db.prepare(
      `INSERT INTO conversations (id, project_id, created_at, updated_at) VALUES (?, ?, ?, ?)`,
    ).run(conversationId, projectId, now, now);
    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, position, created_at)
       VALUES (?, ?, 'assistant', '', 0, ?)`,
    ).run(messageId, conversationId, now);
    replaceMessageArtifacts(db, messageId, [
      {
        label: 'icons/mark.svg',
        kind: 'sketch',
        displayPolicy: 'immutable_snapshot',
        snapshotId: svgSnapshotId,
        workspaceArtifactId: svg.workspaceArtifactId,
      },
      {
        label: 'shots/hero.png',
        kind: 'image',
        displayPolicy: 'immutable_snapshot',
        snapshotId: pngSnapshotId,
        workspaceArtifactId: png.workspaceArtifactId,
      },
    ]);
  }, 60_000);

  afterAll(async () => {
    // Close the listening socket and its keep-alive connections FIRST: the
    // global fetch dispatcher leaves sockets open, and closing the database
    // underneath them is what made this hook intermittently sit until timeout.
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
  }, 60_000);

  const contentUrl = (snapshotId: string) =>
    `${baseUrl}/api/projects/${projectId}/chat-artifact-snapshots/${snapshotId}/content`;

  it('serves an SVG snapshot as a renderable image under a sandboxing CSP', async () => {
    const res = await fetch(contentUrl(svgSnapshotId));
    expect(res.status).toBe(200);
    // An <img> can only render a real image type.
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    // A direct navigation to this URL must keep downloading, not render.
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-disposition')).toContain('mark.svg');
    // And if anything ever does render it, the document gets no script and no
    // network access.
    expect(res.headers.get('content-security-policy')).toBe(SANDBOXED_IMAGE_CSP);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(SVG_BYTES);
  });

  it('gives the SVG variant its own validator and a revalidating cache', async () => {
    const res = await fetch(contentUrl(svgSnapshotId));
    expect(res.status).toBe(200);
    expect(res.headers.get('etag')).toBe(`"${digestOf(SVG_BYTES)}-sandboxed-image"`);
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
  });

  it('does not answer the old octet-stream validator for the SVG variant', async () => {
    // The pre-fix response was cached under the bare digest with `immutable`.
    // A browser still holding that validator must be given the new answer, not
    // a 304 that leaves the broken image in place.
    const stale = await fetch(contentUrl(svgSnapshotId), {
      headers: { 'if-none-match': `"${digestOf(SVG_BYTES)}"` },
    });
    expect(stale.status).toBe(200);
    expect(stale.headers.get('content-type')).toBe('image/svg+xml');

    const current = await fetch(contentUrl(svgSnapshotId), {
      headers: { 'if-none-match': `"${digestOf(SVG_BYTES)}-sandboxed-image"` },
    });
    expect(current.status).toBe(304);
  });

  it('keeps the declared parameters on an SVG type', async () => {
    const res = await fetch(contentUrl(svgWithCharsetSnapshotId));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(SANDBOXED_IMAGE_CSP);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(SVG_WITH_CHARSET_BYTES);
  });

  it('still serves a document-shaped snapshot as an attachment', async () => {
    const res = await fetch(contentUrl(htmlSnapshotId));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-security-policy')).toBeNull();
    // The generic download answer is still genuinely immutable.
    expect(res.headers.get('etag')).toBe(`"${digestOf(HTML_BYTES)}"`);
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(HTML_BYTES);
  });

  it('keeps the declared parameters on an inert inline type', async () => {
    const res = await fetch(contentUrl(pngSnapshotId));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png; charset=binary');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-disposition')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBeNull();
    expect(res.headers.get('etag')).toBe(`"${digestOf(PNG_BYTES)}"`);
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('versions only the SVG content URL so raster caches keep their address', () => {
    const refs = projectChatArtifactRefs(db, projectId, messageId);
    const svgRef = refs.find((ref) => ref.label === 'icons/mark.svg');
    expect(svgRef?.snapshotUrl).toBe(
      `/api/projects/${projectId}/chat-artifact-snapshots/${svgSnapshotId}/content?v=2`,
    );
    const pngRef = refs.find((ref) => ref.label === 'shots/hero.png');
    // A raster answer did not change; moving its URL would evict a cache entry
    // that is still correct.
    expect(pngRef?.snapshotUrl).toBe(
      `/api/projects/${projectId}/chat-artifact-snapshots/${pngSnapshotId}/content`,
    );
  });
});
