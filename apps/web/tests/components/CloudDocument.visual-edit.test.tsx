// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashed } from '../helpers/chat-mirror-cascade';
import { CloudDocument } from '../../src/components/cloud/CloudDocument';
import styles from '../../src/components/cloud/CloudEditor.module.css';
import { I18nProvider } from '../../src/i18n';
import {
  DesignCloudApiError,
  type DesignCloudClient,
  type DesignManifestFile,
  type DesignProjectDetail,
} from '../../src/providers/design-cloud-client';
import type {
  DesignCloudProjectController,
  DesignCloudSessionState,
} from '../../src/providers/design-cloud-controller';
import type { CloudCommentController } from '../../src/comments/useCloudComments';

afterEach(cleanup);

const INITIAL_HTML = `<!doctype html>
<html>
  <head><title>Cloud Test</title></head>
  <body>
    <main id="root">
      <section class="hero">
        <h1 id="title">Hello Cloud</h1>
        <p id="sub">Subhead</p>
        <img id="photo" src="assets/hero.png" alt="Hero" />
        <a id="cta" href="https://open-design.ai">Start</a>
        <svg id="badge" viewBox="0 0 10 10"><path id="badge-path" d="M0 0h10v10H0z" /></svg>
      </section>
    </main>
  </body>
</html>`;

const MANIFEST: DesignManifestFile[] = [
  { path: 'index.html', blobSha256: 'a'.repeat(64), sizeBytes: INITIAL_HTML.length, contentType: 'text/html' },
  { path: 'assets/hero.png', blobSha256: 'b'.repeat(64), sizeBytes: 128, contentType: 'image/png' },
];

function makeHarness(overrides: {
  canWrite?: boolean;
  projectMode?: 'editable' | 'archived';
  conflict?: boolean;
  busy?: boolean;
  agentBusy?: boolean;
  remoteHeadRevision?: string;
  initialHtml?: string;
  manifest?: DesignManifestFile[];
} = {}) {
  const canWrite = overrides.canWrite ?? true;
  const projectMode = overrides.projectMode ?? 'editable';
  const manifest = overrides.manifest ?? MANIFEST;
  const project: DesignProjectDetail = {
    projectId: 'proj-1',
    workspaceId: 'ws-1',
    ownerMemberId: 'm-1',
    isOwner: canWrite,
    visibility: 'team',
    projectMode,
    currentVersionId: 'v1',
    headRevision: '1',
    title: 'Demo',
    description: '',
    templateId: null,
    entryPath: 'index.html',
    filesManifest: manifest,
    createdAt: '',
    updatedAt: '',
    capabilities: {
      canWrite,
      canComment: projectMode === 'editable',
      canFork: true,
      canRestoreVersion: canWrite,
      canExport: true,
      canPublish: canWrite,
      canStopShare: canWrite,
      canManageProject: canWrite,
    },
  };

  let dirty = false;
  const setDirty = vi.fn((next: boolean) => { dirty = next; });
  const saveSnapshot = vi.fn().mockResolvedValue({
    applied: true,
    idempotentReplay: false,
    versionId: 'v2',
    revision: '2',
    version: {
      version_id: 'v2',
      project_id: 'proj-1',
      shelf_revision: '2',
      source: 'visual',
      label: 'index.html',
      summary: '',
      restored_from_version_id: null,
      request_id: 'req',
      created_by_app_user_id: 'u1',
      created_by_member_id: 'm-1',
      files_manifest: manifest,
      created_at: '',
    },
  });

  const controller = {
    readFileText: vi.fn().mockResolvedValue(overrides.initialHtml ?? INITIAL_HTML),
    readFile: vi.fn().mockResolvedValue(new Response('h1 { color: red; }', { headers: { 'Content-Type': 'text/css' } })),
    buildFileUrl: vi.fn((p: string) => `/api/design/projects/proj-1/file?filePath=${encodeURIComponent(p)}`),
    setDirty,
    saveSnapshot,
    listVersions: vi.fn().mockResolvedValue([]),
    restoreVersion: vi.fn(),
    initialize: vi.fn(),
    startPolling: vi.fn(),
    stopPolling: vi.fn(),
    pollNow: vi.fn(),
    getState: vi.fn(),
    dispose: vi.fn(),
    get hasUnsavedChanges() { return dirty; },
  } as unknown as DesignCloudProjectController;

  const state: DesignCloudSessionState = {
    project,
    headRevision: '1',
    currentVersionId: 'v1',
    remoteHeadRevision: overrides.remoteHeadRevision ?? '1',
    projectMode,
    capabilities: project.capabilities,
    hasUnsavedChanges: false,
    conflict: overrides.conflict
      ? {
          expectedRevision: '1',
          remoteHeadRevision: overrides.remoteHeadRevision ?? '2',
          remoteState: null,
          error: new DesignCloudApiError(409, 'REVISION_CONFLICT', 'Conflict', false, false),
        }
      : null,
    busy: overrides.busy ? new DesignCloudApiError(423, 'PROJECT_BUSY', 'Busy', true, false) : null,
    accessDenied: null,
  };

  const comments: CloudCommentController = {
    comments: [],
    previews: [],
    refresh: vi.fn(),
    canComment: projectMode === 'editable',
    mutate: vi.fn(),
    batchSetStatus: vi.fn().mockResolvedValue([]),
    save: vi.fn().mockResolvedValue(null),
    getPreviewUrl: vi.fn(() => undefined),
    workspaceId: 'ws-1',
    projectId: 'proj-1',
    remove: vi.fn().mockResolvedValue(false),
    pending: false,
    error: undefined,
  };

  const onReload = vi.fn();
  const readPreviewFile = vi.fn(async (_projectId: string, filePath: string, _options?: unknown) => {
    if (filePath === 'index.html') {
      return new Response(overrides.initialHtml ?? INITIAL_HTML, { headers: { 'Content-Type': 'text/html' } });
    }
    if (/\.css$/i.test(filePath)) {
      return new Response('h1 { color: red; }', { headers: { 'Content-Type': 'text/css' } });
    }
    return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
      headers: { 'Content-Type': 'image/png' },
    });
  });
  const cloud = {
    client: { readPreviewFile } as unknown as DesignCloudClient,
    project,
    onForkSuccess: vi.fn(),
    onVisibilityChange: vi.fn(),
  };

  return { controller, state, cloud, comments, onReload, setDirty, saveSnapshot, readPreviewFile };
}

function mountFakeIframeDoc(iframe: HTMLIFrameElement, html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  Object.defineProperty(doc, 'URL', { value: 'about:srcdoc', configurable: true });
  Object.defineProperty(iframe, 'contentDocument', { value: doc, configurable: true });
  Object.defineProperty(iframe, 'contentWindow', {
    value: {
      scrollY: 120,
      scrollTo: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    configurable: true,
  });
  fireEvent.load(iframe);
  return doc;
}

function clickInsideIframe(doc: Document, el: Element) {
  const preventDefault = vi.fn();
  act(() => {
    doc.onclick?.({ target: el, preventDefault } as unknown as PointerEvent);
  });
  return preventDefault;
}

describe('CloudDocument visual editing (WP2)', () => {
  it('keeps scriptless allow-same-origin sandbox, supports 60fps live edit, real CSS/space typing, multi-element undo with iframe remount, and atomic PNG upload save', async () => {
    const h = makeHarness();
    const { rerender } = render(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={h.state}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={true}
        />
      </I18nProvider>,
    );

    const iframe = (await screen.findByTitle('Preview')) as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-same-origin');
    expect(iframe.getAttribute('srcdoc')).toContain("default-src 'none'");
    // Let the async preview asset URLs settle before asserting live edits never reload srcDoc.
    await waitFor(() => expect(iframe.getAttribute('srcdoc')).toMatch(/src="blob:/));
    const initialSrcDoc = iframe.getAttribute('srcdoc');

    const doc = mountFakeIframeDoc(iframe, INITIAL_HTML);

    // 1. Clicking SVG child <path> snaps selection to parent <svg>
    clickInsideIframe(doc, doc.getElementById('badge-path')!);
    expect(await screen.findByText('<svg>')).toBeTruthy();

    // 2. Click Parent breadcrumb selects enclosing <section> (container -> NOT text-editable!)
    fireEvent.click(screen.getByRole('button', { name: /Parent/i }));
    expect(await screen.findByText('<section>')).toBeTruthy();
    expect(screen.queryByLabelText('Text')).toBeNull();

    // 3. Select <h1> and type text with trailing space + intermediate CSS values without bounce-back
    clickInsideIframe(doc, doc.getElementById('title')!);
    const textInput = (await screen.findByLabelText('Text')) as HTMLTextAreaElement;
    fireEvent.change(textInput, { target: { value: 'Updated ' } });
    expect(textInput.value).toBe('Updated ');
    fireEvent.change(textInput, { target: { value: 'Updated Headline' } });
    expect(doc.getElementById('title')!.textContent).toBe('Updated Headline');
    // Still 60fps live update — iframe instance & srcdoc unchanged!
    expect(screen.getByTitle('Preview')).toBe(iframe);
    expect(iframe.getAttribute('srcdoc')).toBe(initialSrcDoc);
    expect(h.setDirty).toHaveBeenCalledWith(true);

    // Typing intermediate invalid CSS ("24p") stays in input; valid "24px" commits live!
    const fontSizeInput = screen.getByLabelText('Font size') as HTMLInputElement;
    fireEvent.change(fontSizeInput, { target: { value: '24p' } });
    expect(fontSizeInput.value).toBe('24p');
    fireEvent.change(fontSizeInput, { target: { value: '24px' } });
    expect(fontSizeInput.value).toBe('24px');
    expect((doc.getElementById('title') as HTMLElement).style.fontSize).toBe('24px');

    // 4. Edit a SECOND element (#sub) -> must create a SEPARATE undo step (not coalesced into #title!)
    clickInsideIframe(doc, doc.getElementById('sub')!);
    fireEvent.change(await screen.findByLabelText('Text'), { target: { value: 'Sub Edited' } });
    expect(doc.getElementById('sub')!.textContent).toBe('Sub Edited');

    // Undo #1 reverts ONLY #sub AND remounts iframe with clean srcdoc (never stale live DOM!)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const iframeAfterUndo1 = screen.getByTitle('Preview') as HTMLIFrameElement;
    expect(iframeAfterUndo1).not.toBe(iframe);
    expect(iframeAfterUndo1.getAttribute('srcdoc')).toContain('Subhead');
    expect(iframeAfterUndo1.getAttribute('srcdoc')).toContain('Updated Headline');
    expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Subhead');

    // Undo via iframe Cmd+Z shortcut reverts #title fontSize while keeping #title text
    const docAfterUndo1 = mountFakeIframeDoc(iframeAfterUndo1, iframeAfterUndo1.getAttribute('srcdoc')!);
    act(() => {
      docAfterUndo1.onkeydown?.({
        key: 'z',
        metaKey: true,
        shiftKey: false,
        preventDefault: vi.fn(),
      } as unknown as KeyboardEvent);
    });
    const iframeAfterUndo2 = screen.getByTitle('Preview') as HTMLIFrameElement;
    expect(iframeAfterUndo2).not.toBe(iframeAfterUndo1);
    expect(iframeAfterUndo2.getAttribute('srcdoc')).toContain('Updated Headline');

    // Redo back to fontSize 24px
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    const iframeAfterRedo = screen.getByTitle('Preview') as HTMLIFrameElement;
    const docAfterRedo = mountFakeIframeDoc(iframeAfterRedo, iframeAfterRedo.getAttribute('srcdoc')!);

    rerender(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={{ ...h.state, hasUnsavedChanges: true }}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={true}
        />
      </I18nProvider>,
    );

    // 5. Reject data:image/svg+xml link URL in UI without applying
    clickInsideIframe(docAfterRedo, docAfterRedo.getElementById('cta')!);
    const linkInput = await screen.findByLabelText('Link URL');
    fireEvent.change(linkInput, { target: { value: 'data:image/svg+xml,<svg onload=alert(1)>' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported link URL scheme');
    expect(docAfterRedo.getElementById('cta')!.getAttribute('href')).toBe('https://open-design.ai');

    // 6. Reject SVG file upload, then accept PNG upload -> stores clean path in input/HTML, renders dataUrl in live DOM!
    clickInsideIframe(docAfterRedo, docAfterRedo.getElementById('photo')!);
    const fileInput = screen.getByTestId('cloud-visual-image-upload') as HTMLInputElement;
    const svgFile = new File(['<svg onload="alert(1)"/>'], 'bad.svg', { type: 'image/svg+xml' });
    fireEvent.change(fileInput, { target: { files: [svgFile] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(/PNG, JPG, WebP, GIF, and AVIF/i);

    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'hero-new.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    await waitFor(() => {
      expect(docAfterRedo.getElementById('photo')!.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    });
    // Input displays clean project asset path even after switching away and re-selecting the <img>
    expect((screen.getByLabelText('Image path') as HTMLInputElement).value).toMatch(/^assets\/visual-\d+-[a-z0-9-]+\.png$/i);
    clickInsideIframe(docAfterRedo, docAfterRedo.getElementById('title')!);
    clickInsideIframe(docAfterRedo, docAfterRedo.getElementById('photo')!);
    expect((screen.getByLabelText('Image path') as HTMLInputElement).value).toMatch(/^assets\/visual-\d+-[a-z0-9-]+\.png$/i);

    // Save as new version commits HTML + uploaded PNG atomically in a single saveSnapshot call
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveSnapshot).toHaveBeenCalledTimes(1));
    const callArg = h.saveSnapshot.mock.calls[0]![0];
    expect(callArg.source).toBe('visual');
    expect(callArg.puts).toHaveLength(2);
    expect(callArg.puts[0].path).toBe('index.html');
    expect(callArg.puts[0].content).toContain('Updated Headline');
    expect(callArg.puts[0].content).toMatch(/src="assets\/visual-\d+-[a-z0-9-]+\.png"/i);
    expect(callArg.puts[0].content).not.toContain('data:image/png;base64,');
    expect(callArg.puts[1]).toMatchObject({
      encoding: 'base64',
      contentType: 'image/png',
    });
    expect(callArg.puts[1].path).toMatch(/^assets\/visual-\d+-[a-z0-9-]+\.png$/i);
  });

  it('blocks link navigation even when inspect=false so preview iframe cannot escape about:srcdoc', async () => {
    const h = makeHarness();
    render(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={h.state}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={false}
        />
      </I18nProvider>,
    );

    const iframe = (await screen.findByTitle('Preview')) as HTMLIFrameElement;
    const doc = mountFakeIframeDoc(iframe, INITIAL_HTML);
    const preventDefault = clickInsideIframe(doc, doc.getElementById('cta')!);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('cloud-visual-edit-panel')).toBeNull();
  });

  it('handles 409 conflict overwrite/discard, agentBusy lock, and viewer-only read-only state', async () => {
    const h = makeHarness({ conflict: true, remoteHeadRevision: '5' });
    const { rerender } = render(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={{ ...h.state, hasUnsavedChanges: true }}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={true}
        />
      </I18nProvider>,
    );

    await screen.findByTitle('Preview');
    expect(screen.getByRole('alert')).toHaveTextContent('Newer version available');

    // Overwrite passes remoteHeadRevision as expectedRevision
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite latest' }));
    await waitFor(() => expect(h.saveSnapshot).toHaveBeenCalledTimes(1));
    expect(h.saveSnapshot.mock.calls[0]![0].expectedRevision).toBe('5');

    // Discard & reload invokes onReload
    fireEvent.click(screen.getByRole('button', { name: 'Discard & reload' }));
    expect(h.onReload).toHaveBeenCalledTimes(1);

    // agentBusy locks editing controls
    rerender(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={{ ...h.state, conflict: null, hasUnsavedChanges: true }}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          agentBusy={true}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={true}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('AI is editing');
    expect(screen.getByRole('button', { name: 'Save' }).hasAttribute('disabled')).toBe(true);

    // Read-onlyer sees notice and no Save/Discard footer
    const ro = makeHarness({ canWrite: false });
    rerender(
      <I18nProvider initial="en">
        <CloudDocument
          controller={ro.controller}
          state={ro.state}
          cloud={ro.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={ro.comments}
          onReload={ro.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={true}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Read-only');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('remounts iframe cleanly on local Discard and preserves live edits across async stylesheet loads', async () => {
    const htmlWithCss = INITIAL_HTML.replace('</head>', '<link rel="stylesheet" href="styles.css"></head>');
    const manifestWithCss: DesignManifestFile[] = [
      ...MANIFEST,
      { path: 'styles.css', blobSha256: 'c'.repeat(64), sizeBytes: 18, contentType: 'text/css' },
    ];
    let resolveCss!: (resp: Response) => void;
    const h = makeHarness({ busy: true, initialHtml: htmlWithCss, manifest: manifestWithCss });
    const baseRead = h.readPreviewFile.getMockImplementation()!;
    h.readPreviewFile.mockImplementation((projectId, filePath, options) =>
      filePath === 'styles.css'
        ? new Promise<Response>(resolve => { resolveCss = resolve; })
        : baseRead(projectId, filePath, options));
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-css');
    URL.revokeObjectURL = vi.fn();

    try {
      render(
        <I18nProvider initial="en">
          <CloudDocument
            controller={h.controller}
            state={{ ...h.state, hasUnsavedChanges: true }}
            cloud={h.cloud}
            fileName="index.html"
            onSelectFile={vi.fn()}
            source={false}
            onSourceChange={vi.fn()}
            comments={h.comments}
            onReload={h.onReload}
            path="index.html"
            manifest={manifestWithCss}
            historical={false}
            inspect={true}
          />
        </I18nProvider>,
      );

      const iframe = (await screen.findByTitle('Preview')) as HTMLIFrameElement;
      const doc = mountFakeIframeDoc(iframe, htmlWithCss);
      clickInsideIframe(doc, doc.getElementById('title')!);
      fireEvent.change(await screen.findByLabelText('Text'), { target: { value: 'Temp Live Edit' } });
      expect(screen.getByRole('button', { name: 'Retry save' })).toBeTruthy();

      // Async stylesheet finishes AFTER live edit -> srcDoc must retain "Temp Live Edit" instead of clobbering it!
      await act(async () => {
        resolveCss(new Response('h1 { color: blue; }', { headers: { 'Content-Type': 'text/css' } }));
      });
      await waitFor(() => {
        expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('<style>h1 { color: blue; }</style>');
      });
      expect(screen.getByTitle('Preview').getAttribute('srcdoc')).toContain('Temp Live Edit');

      // Local Discard remounts iframe back to original HTML without calling onReload
      const beforeDiscard = screen.getByTitle('Preview');
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
      expect(h.setDirty).toHaveBeenCalledWith(false);
      const afterDiscard = screen.getByTitle('Preview');
      expect(afterDiscard).not.toBe(beforeDiscard);
      expect(afterDiscard.getAttribute('srcdoc')).toContain('Hello Cloud');
      expect(afterDiscard.getAttribute('srcdoc')).not.toContain('Temp Live Edit');
      expect((screen.getByLabelText('Text') as HTMLTextAreaElement).value).toBe('Hello Cloud');
      expect(h.onReload).not.toHaveBeenCalled();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('supports WP3 canvas annotation (element + region box + pen strokes), PNG preview upload, live pins, and broken-anchor detection', async () => {
    const h = makeHarness();
    h.comments.comments = [
      {
        projectId: 'proj-1',
        commentId: 'pin-valid',
        authorMemberId: 'm-1',
        authorAppUserId: 'u-1',
        authorDisplayName: 'Ada',
        filePath: 'index.html',
        anchor: { selector: '#title', elementId: 'title', label: 'Hello Cloud', position: { x: 10, y: 20, width: 120, height: 30 } },
        body: 'Valid pin',
        status: 'open',
        shelfRevision: '1',
        createdAt: '',
        updatedAt: '',
        canManage: true,
      },
      {
        projectId: 'proj-1',
        commentId: 'pin-broken',
        authorMemberId: 'm-1',
        authorAppUserId: 'u-1',
        authorDisplayName: 'Sam',
        filePath: 'index.html',
        anchor: { selector: '#deleted-old-node', elementId: 'deleted-old-node', label: 'Removed', position: { x: 0, y: 0, width: 40, height: 20 } },
        body: 'Old version pin',
        status: 'open',
        shelfRevision: '0',
        createdAt: '',
        updatedAt: '',
        canManage: true,
      },
    ];
    h.comments.comments.push({
      ...h.comments.comments[0]!,
      commentId: 'pin-region',
      anchor: {
        region: { x: 80, y: 80, width: 400, height: 240 },
        viewport: { width: 1400, height: 1000 },
        scroll: { x: 0, y: 120 },
      },
    });
    (h.comments.save as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'c-created',
      projectId: 'proj-1',
      conversationId: '',
      filePath: 'index.html',
      elementId: 'title',
      selector: '#title',
      label: 'Hello Cloud',
      text: 'Hello Cloud',
      htmlHint: 'text',
      position: { x: 0, y: 0, width: 100, height: 30 },
      note: 'Updated note',
      status: 'open',
      createdAt: 0,
      updatedAt: 0,
      cloudCanManage: true,
    });

    const onPinClick = vi.fn();
    const onBrokenAnchorsChange = vi.fn();
    const capturePreview = vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');

    render(
      <I18nProvider initial="en">
        <CloudDocument
          controller={h.controller}
          state={h.state}
          cloud={h.cloud}
          fileName="index.html"
          onSelectFile={vi.fn()}
          source={false}
          onSourceChange={vi.fn()}
          comments={h.comments}
          onReload={h.onReload}
          path="index.html"
          manifest={MANIFEST}
          historical={false}
          inspect={false}
          annotate={true}
          onPinClick={onPinClick}
          onBrokenAnchorsChange={onBrokenAnchorsChange}
          capturePreview={capturePreview}
        />
      </I18nProvider>,
    );

    const iframe = (await screen.findByTitle('Preview')) as HTMLIFrameElement;
    const doc = mountFakeIframeDoc(iframe, INITIAL_HTML);

    // 1. Valid pin renders on canvas while broken anchor is reported without throwing
    const validPin = await screen.findByTestId('cloud-canvas-pin-pin-valid');
    expect(screen.queryByTestId('cloud-canvas-pin-pin-broken')).toBeNull();
    expect(onBrokenAnchorsChange).toHaveBeenCalledWith(new Set(['pin-broken']));

    fireEvent.click(validPin);
    expect(onPinClick).toHaveBeenCalledWith('pin-valid');

    // 2. Element annotation captures PNG preview and calls comments.save
    clickInsideIframe(doc, doc.getElementById('title')!);
    const composer = await screen.findByTestId('cloud-annotate-composer');
    expect(composer).toBeTruthy();
    fireEvent.change(screen.getByLabelText('New canvas comment'), { target: { value: 'Enlarge hero title' } });
    // A late iframe load re-describes the same element during PNG capture.
    let finishCapture!: (png: string) => void;
    capturePreview.mockReturnValueOnce(new Promise<string>(resolve => { finishCapture = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));
    fireEvent.load(iframe);
    await act(async () => finishCapture('data:image/png;base64,iVBORw0KGgo='));
    await waitFor(() => expect(h.comments.save).toHaveBeenCalledTimes(1));
    expect(capturePreview).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('cloud-annotate-composer')).toBeNull();
    expect((h.comments.save as ReturnType<typeof vi.fn>).mock.calls[0]![5]).toMatchObject({
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });

    // 3. Box region annotation creates anchorExtra.region + scroll + viewport (normalized SVG viewBox)
    fireEvent.click(screen.getByRole('button', { name: 'Box' }));
    const svg = await screen.findByTestId('cloud-annotate-svg-overlay');
    expect(svg.getAttribute('viewBox')).toBe('0 0 1 1');
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => {},
    });
    // A scaled iframe inset from the stage has its own CSS-pixel viewport.
    vi.spyOn(iframe.parentElement!, 'getBoundingClientRect').mockReturnValue(svg.getBoundingClientRect());
    vi.spyOn(iframe, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 700, 500));
    Object.defineProperties(iframe, { clientWidth: { value: 1400 }, clientHeight: { value: 1000 } });
    fireEvent.load(iframe);
    const regionPin = await screen.findByTestId('cloud-canvas-pin-pin-region');
    expect([regionPin.style.left, regionPin.style.top]).toEqual(['250px', '60px']);
    fireEvent.pointerDown(svg, { clientX: 50, clientY: 60, pointerId: 1, button: 0, pointerType: 'mouse' });
    fireEvent.pointerMove(svg, { clientX: 250, clientY: 180, pointerId: 1 });
    // Composer stays hidden while actively dragging (zero layout shift!)
    expect(screen.queryByTestId('cloud-annotate-composer')).toBeNull();
    fireEvent.pointerUp(svg, { clientX: 250, clientY: 180, pointerId: 1 });
    // OPEND-7723: model the light-theme ghost ink restored by cloud-ui.css's later
    // revert-layer reset. jsdom does not apply cascade layers.
    const css = readFileSync(resolve(__dirname, '../../src/components/cloud/CloudEditor.module.css'), 'utf8');
    render(<style>{hashed(css, styles) + '\nbutton[data-odui-component] { color: #121212; }'}</style>);
    const tools = screen.getByTestId('cloud-annotate-toolbar').querySelectorAll('button');
    expect(tools).toHaveLength(4);
    for (const tool of tools) expect(getComputedStyle(tool).color).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(screen.getByRole('button', { name: 'Box' })).backgroundColor)
      .not.toBe(getComputedStyle(screen.getByRole('button', { name: 'Draw' })).backgroundColor);
    expect(screen.getByLabelText('New canvas comment')).toHaveValue('');
    fireEvent.change(await screen.findByLabelText('New canvas comment'), { target: { value: 'Tighten card padding' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(h.comments.save).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('cloud-annotate-composer')).toBeNull();
    expect(screen.queryByText('Clear mark')).toBeNull();
    expect((h.comments.save as ReturnType<typeof vi.fn>).mock.calls[1]![5]).toMatchObject({
      previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      anchorExtra: expect.objectContaining({
        region: { x: 80, y: 80, width: 400, height: 240 },
        viewport: { width: 1400, height: 1000 },
        scroll: { x: 0, y: 120 },
      }),
    });

    // 4. Pen draw annotation hides composer mid-stroke and saves cleanly even when preview capture returns undefined
    capturePreview.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Draw' }));
    const penSvg = await screen.findByTestId('cloud-annotate-svg-overlay');
    vi.spyOn(penSvg, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => {},
    });
    fireEvent.pointerDown(penSvg, { clientX: 80, clientY: 120, pointerId: 2, button: 0, pointerType: 'mouse' });
    expect(screen.queryByTestId('cloud-annotate-composer')).toBeNull();
    fireEvent.pointerMove(penSvg, { clientX: 160, clientY: 180, pointerId: 2 });
    fireEvent.pointerUp(penSvg, { clientX: 160, clientY: 180, pointerId: 2 });
    expect(screen.getByLabelText('New canvas comment')).toHaveValue('');
    fireEvent.change(await screen.findByLabelText('New canvas comment'), { target: { value: 'Align logo curve' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(h.comments.save).toHaveBeenCalledTimes(3));
    expect(screen.queryByTestId('cloud-annotate-composer')).toBeNull();
    expect(screen.queryByText('Clear mark')).toBeNull();
    const penOpts = (h.comments.save as ReturnType<typeof vi.fn>).mock.calls[2]![5];
    expect(penOpts.previewDataUrl).toBeUndefined();
    expect(penOpts.anchorExtra.annotation.marks).toHaveLength(1);
    expect(penOpts.anchorExtra.annotation.marks[0].kind).toBe('pen');
    expect(penOpts.anchorExtra.annotation.marks[0].points[0]).toEqual({ x: 0.1, y: 0.2 });
    expect(penOpts.anchorExtra.scroll).toEqual({ x: 0, y: 120 });
  });
});
