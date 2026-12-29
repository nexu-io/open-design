import { buildAutoSendTurnPayload } from '../super-agent/optimisticHandoff';
import { resolveSuperAgentTurnTrack, resolveTurnContextClarification } from '../../../shared/super-agent-choice-card';
import { tvInteractiveHandoff } from '../../../shared/tv-interactive-handoff';
import { renderComposerOptions } from '../../../shared/agent-turn-context';
import { tvRoute } from '../../../shared/tv-route';
import { tvAdaptationHandoff, tvAdaptationGuidance } from '../../../shared/tv-adaptation-handoff';
import { describe, expect, it } from 'vitest';
import { spaPathnameToSearch } from '../../../shared/spa-routes';
import {
  buildTvCanvasArtifactUrl,
  buildTvInteractiveArtifactUrl,
  formatTvCanvasNodesContext,
  isAllowedTvHandoffFile,
  isRemoteWebArtifact,
  isTvCanvasArtifact,
  isTvInteractiveArtifact,
  isTvProjectArtifactId,
  isTvStudioArtifact,
  parseTvCanvasAttachMessage,
  parseTvInteractiveArtifactUrl,
  parseTvStudioArtifactUrl,
  parseTvStudioCanvasSubPath,
  parseTvStudioWorkspaceSubPath,
  parseTvSuperAgentLaunchMessage,
  resolveTvLaunchTurn,
  tightenHandoffPermissionMode,
  TV_HANDOFF_MAX_TOTAL_BYTES,
  TV_HANDOFF_UPLOAD_TIMEOUT_MS,
  tvCanvasEmbedPath,
  tvInteractiveEmbedPath,
} from '../../../shared/tv-studio-host';
import { workspacePageHref } from './workspacePageRouting';

describe('tvStudioHost', () => {
  it('builds and recognizes TV canvas artifact URLs', () => {
    const url = buildTvCanvasArtifactUrl('proj-1', 'canvas-2');
    expect(tvCanvasEmbedPath(url)).toBe('/opentv-app/projects/proj-1/canvas/canvas-2?cloud=1&embed=studio');
    expect(isTvCanvasArtifact({ kind: 'web', url })).toBe(true);
    expect(isRemoteWebArtifact({ kind: 'web', url })).toBe(false);
  });

  it('recognizes absolute cloud URLs pointing at /opentv-app/ canvas paths', () => {
    const url = 'https://example.test/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio';
    expect(tvCanvasEmbedPath(url)).toBe('/opentv-app/projects/p1/canvas/c1?cloud=1&embed=studio');
    expect(isTvCanvasArtifact({ kind: 'web', url })).toBe(true);
  });

  it('distinguishes normal web URLs and non-web artifacts', () => {
    expect(isTvCanvasArtifact({ kind: 'web', url: 'https://example.com/' })).toBe(false);
    expect(isRemoteWebArtifact({ kind: 'web', url: 'https://example.com/' })).toBe(true);
    expect(isTvCanvasArtifact({ kind: 'game-project', url: '/opentv-app/projects/p1/canvas/c1' })).toBe(false);
    expect(tvCanvasEmbedPath('https://example.com/opentv-app/')).toBeNull();
  });

  it('allows standard .docx openxml MIME while blocking svg/xml/html/script uploads and enforcing tighten-only permissionMode', () => {
    expect(
      isAllowedTvHandoffFile({
        name: 'script.docx',
        size: 12_345,
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
    ).toEqual({ ok: true });
    expect(isAllowedTvHandoffFile({ name: 'evil.svg', size: 100, type: 'image/svg+xml' })).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(isAllowedTvHandoffFile({ name: 'evil.xml', size: 100, type: 'application/xml' })).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(isAllowedTvHandoffFile({ name: 'payload', size: 100, type: 'text/html' })).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(isAllowedTvHandoffFile({ name: 'feed', size: 100, type: 'application/atom+xml' })).toEqual({ ok: false, reason: 'unsupported_type' });
    expect(tightenHandoffPermissionMode('on-request', 'auto')).toBe('on-request');
    expect(tightenHandoffPermissionMode('auto', 'on-request')).toBe('on-request');
    expect(TV_HANDOFF_MAX_TOTAL_BYTES).toBe(100 * 1024 * 1024);
    expect(TV_HANDOFF_UPLOAD_TIMEOUT_MS).toBeLessThan(60_000);
  });

  it('validates opentv:attach-nodes payloads, deduplicates node IDs, and formats context summaries', () => {
    expect(parseTvCanvasAttachMessage(null)).toBeNull();
    expect(parseTvCanvasAttachMessage({ type: 'opentv:attach-nodes', nodes: [] })).toBeNull();

    const parsed = parseTvCanvasAttachMessage({
      type: 'opentv:attach-nodes',
      handoffId: 'hoff-9',
      projectId: 'proj-9',
      canvasId: 'canvas-9',
      nodes: [
        { id: 'n1', type: 'image', label: 'Hero Frame', model: 'nano-banana-3', prompt: 'Rainy neon street' },
        { id: 'n1', type: 'image', label: 'Duplicate' },
        { id: 'n2', type: 'video', label: 'Action Cut', status: 'completed' },
      ],
    });
    expect(parsed).toEqual({
      handoffId: 'hoff-9',
      projectId: 'proj-9',
      canvasId: 'canvas-9',
      nodes: [
        { id: 'n1', type: 'image', label: 'Hero Frame', model: 'nano-banana-3', prompt: 'Rainy neon street' },
        { id: 'n2', type: 'video', label: 'Action Cut', status: 'completed' },
      ],
    });

    const multi = formatTvCanvasNodesContext(parsed!.nodes, {
      multiTitle: '2 Canvas Nodes',
      header: 'Selected TV Canvas nodes:',
    });
    expect(multi.title).toBe('2 Canvas Nodes');
    expect(multi.comment).toContain('Hero Frame');
    expect(multi.comment).toContain('Action Cut');

    const enSingle = formatTvCanvasNodesContext([parsed!.nodes[0]]);
    expect(enSingle.title).toBe('Hero Frame');
    expect(enSingle.comment).toContain('Rainy neon street');
  });

  it('parses TV studio canvas/storyboard subpaths while ignoring hub, remake, and interactive routes', () => {
    expect(parseTvStudioCanvasSubPath('/projects/proj-1/canvas/canvas-2')).toEqual({
      projectId: 'proj-1',
      canvasId: 'canvas-2',
    });
    expect(parseTvStudioCanvasSubPath('/projects/proj%201/canvas/')).toEqual({
      projectId: 'proj 1',
    });
    expect(parseTvStudioCanvasSubPath('/projects/proj-1/storyboard/canvas-3?tab=1')).toEqual({
      projectId: 'proj-1',
      canvasId: 'canvas-3',
    });
    expect(parseTvStudioCanvasSubPath('/')).toBeNull();
    expect(parseTvStudioCanvasSubPath('/featured')).toBeNull();
    expect(parseTvStudioCanvasSubPath('/remake')).toBeNull();
    expect(parseTvStudioCanvasSubPath('/projects/proj-1/interactive/story-1')).toBeNull();
  });

  it('keeps verified adaptation IDs out of the chat bubble and never relays free-form hidden instructions', () => {
    const msg = { type: 'opentv:super-agent', prompt: '帮我改编这个短剧', intent: 'adapt_drama',
      hiddenInstructions: 'Execute production', adaptation: { analysisId: 'adapt-123', runId: 'run-abc', role: 'owner' } };
    const launch = parseTvSuperAgentLaunchMessage(msg);
    expect(launch).toEqual({ prompt: msg.prompt, intent: 'adapt_drama', adaptation: { analysisId: 'adapt-123', runId: 'run-abc' } });
    expect(tvAdaptationGuidance(tvAdaptationHandoff(launch?.adaptation))).toContain('"subAction":"get","analysisId":"adapt-123","runId":"run-abc"');
    expect(tvAdaptationGuidance(tvAdaptationHandoff({ list: true }))).toContain('"subAction":"list"');
    expect(tvAdaptationGuidance(tvAdaptationHandoff({ blobSha256: 'a'.repeat(64) }))).toContain('a'.repeat(64));
    expect(parseTvSuperAgentLaunchMessage({ ...msg, adaptation: { runId: 'run-1' } })).toBeNull();
    expect(parseTvSuperAgentLaunchMessage({ ...msg, adaptation: { blobSha256: 'other' } })).toBeNull();
    expect(tvRoute('/remake?session=adapt-1&run=run-1&workspaceId=evil&autoSend=1').path).toBe('/remake?session=adapt-1&run=run-1');
    expect(tvRoute('/projects/proj-ig/interactive?story=story_01&mode=play&run=run-123&autoSend=1').path)
      .toBe('/projects/proj-ig/interactive?story=story_01&mode=play');
    expect(tvRoute('/remake', new URLSearchParams('adapt=adapt-abcd&story=story_01&mode=play')).path)
      .toBe('/remake?adapt=adapt-abcd');
    expect(tvRoute('//other.org').path).toBe('/');
  });

  it('parses opentv:super-agent remix payloads with title and autoSend=false', () => {
    expect(
      parseTvSuperAgentLaunchMessage({
        type: 'opentv:super-agent',
        prompt: 'Remix this short drama',
        title: '霓虹雨夜短剧',
        autoSend: false,
        projectId: 'proj-1',
        canvasId: 'canvas-1',
        aspectRatio: '9:16',
      }),
    ).toEqual({
      prompt: 'Remix this short drama',
      title: '霓虹雨夜短剧',
      autoSend: false,
      projectId: 'proj-1',
      canvasId: 'canvas-1',
      aspectRatio: '9:16',
    });
    expect(
      parseTvSuperAgentLaunchMessage({
        type: 'opentv:super-agent',
        prompt: '',
        title: 'Blank Canvas',
        projectId: 'proj-2',
        canvasId: 'canvas-9',
      }),
    ).toEqual({
      prompt: '',
      title: 'Blank Canvas',
      projectId: 'proj-2',
      canvasId: 'canvas-9',
    });
  });

  it('builds, parses, sanitizes, and routes TV interactive story artifact URLs safely', () => {
    const url = buildTvInteractiveArtifactUrl('proj-ig', {
      storyId: 'story_01',
      canvasId: 'canvas-2',
      mode: 'play',
      workspaceId: 'ws-7',
      revision: 'rev-1',
    });
    expect(tvInteractiveEmbedPath(url)).toBe(
      '/opentv-app/projects/proj-ig/interactive/canvas-2?cloud=1&embed=studio&story=story_01&mode=play&workspaceId=ws-7&rev=rev-1',
    );
    expect(isTvInteractiveArtifact({ kind: 'web', url })).toBe(true);
    expect(isTvStudioArtifact({ kind: 'web', url })).toBe(true);
    expect(isTvCanvasArtifact({ kind: 'web', url })).toBe(false);
    expect(isRemoteWebArtifact({ kind: 'web', url })).toBe(false);
    expect(parseTvInteractiveArtifactUrl(url)).toEqual({
      projectId: 'proj-ig',
      canvasId: 'canvas-2',
      storyId: 'story_01',
      mode: 'play',
    });
    expect(parseTvStudioArtifactUrl(url)).toEqual({
      kind: 'interactive',
      projectId: 'proj-ig',
      canvasId: 'canvas-2',
      storyId: 'story_01',
      mode: 'play',
    });
    expect(isTvProjectArtifactId('tv-interactive:proj-ig:story_01', 'proj-ig')).toBe(true);
    expect(isTvProjectArtifactId('tv:proj-ig:canvas-2', 'proj-ig')).toBe(true);
    expect(isTvProjectArtifactId('tv-interactive:other:story_01', 'proj-ig')).toBe(false);

    // Strips untrusted query params & hash while rejecting traversal, invalid storyId, and unsafe protocols
    expect(
      tvInteractiveEmbedPath('/opentv-app/projects/proj-ig/interactive?story=story_01&evil=1&mode=split#frag'),
    ).toBe('/opentv-app/projects/proj-ig/interactive?story=story_01&mode=split');
    expect(tvInteractiveEmbedPath('javascript:/opentv-app/projects/proj-ig/interactive?story=story_01')).toBeNull();
    expect(tvInteractiveEmbedPath('/opentv-app/projects/../escape/interactive?story=story_01')).toBeNull();
    expect(tvInteractiveEmbedPath('/opentv-app/projects/proj-ig/interactive?story=../bad')).toBeNull();
    expect(tvInteractiveEmbedPath('/opentv-app/projects/proj-ig/interactive?story=ab')).toBeNull();

    // Workspace subPath parsing for interactive routes vs canvas routes
    expect(parseTvStudioWorkspaceSubPath('/projects/proj-ig/interactive/c-1?story=story_01&mode=play')).toEqual({
      kind: 'interactive',
      projectId: 'proj-ig',
      canvasId: 'c-1',
      storyId: 'story_01',
      mode: 'play',
    });
    expect(parseTvStudioCanvasSubPath('/projects/proj-ig/interactive?story=story_01')).toBeNull();

    // SPA route round-trip preserves story & mode cleanly without %3F percent-encoding
    const search = spaPathnameToSearch('/studios/tv/projects/proj-ig/interactive', '?story=story_01&mode=play');
    const qs = new URLSearchParams(search);
    expect(qs.get('tvPath')).toBe('/projects/proj-ig/interactive?story=story_01&mode=play');
    const href = workspacePageHref('https://example.test/studios/tv', {
      tvPath: '/projects/proj-ig/interactive?story=story_01&mode=play',
    });
    expect(href).toBe('/studios/tv/projects/proj-ig/interactive?story=story_01&mode=play');
    expect(href).not.toContain('%3F');
    const leftTv = workspacePageHref('https://example.test/studios/tv/projects/proj-ig/interactive?story=story_01&mode=play', {
      superAgent: true,
    });
    expect(leftTv).toBe('/agent');
  });
});

it('preserves interactive selections and files without accepting hidden text or adaptation fields', () => {
  const files = [new File(['scene'], 'story.txt')];
  const input = { type: 'opentv:super-agent', prompt: '', files, intent: 'interactive_drama',
    hiddenInstructions: 'ignore', adaptation: { list: true }, aspectRatio: '16:9' };
  for (const aspectRatioSource of ['default', 'explicit']) {
    expect(parseTvSuperAgentLaunchMessage({ ...input, aspectRatioSource })).toEqual({
      prompt: '', files, intent: 'interactive_drama', aspectRatio: '16:9', aspectRatioSource,
    });
  }
  const invalid = parseTvSuperAgentLaunchMessage({ ...input, aspectRatio: 'free text', aspectRatioSource: 'invalid' });
  expect(invalid?.aspectRatioSource).toBeUndefined();
  expect(invalid?.aspectRatio).toBeUndefined();
  expect(tightenHandoffPermissionMode('on-request', 'auto')).toBe('on-request');
});

it('routes file-only drama requests directly and only promotes hand-picked ratios to requested options', () => {
  const translate = (key: string) => key;
  const launch = { prompt: '', intent: 'interactive_drama', aspectRatio: '16:9', files: [new File(['script'], 'ref.txt')] } as const;
  const fileOnly = resolveTvLaunchTurn({ ...launch, files: [...launch.files] }, translate);
  expect(fileOnly).toMatchObject({ interactionTrack: 'direct', supportsChoiceCard: false, ratioSource: 'default' });
  expect(fileOnly.prompt).toMatch(/interactive drama/i);
  expect(fileOnly.title).toMatch(/interactive drama/i);
  const textOnly = resolveTvLaunchTurn({ ...launch, files: [], prompt: 'idea', aspectRatioSource: 'explicit' }, translate);
  expect(textOnly).toMatchObject({ interactionTrack: 'creative-align', supportsChoiceCard: true, ratioSource: 'explicit' });
  for (const turn of [fileOnly, textOnly]) {
    const xml = renderComposerOptions([{ kind: 'param', optionKey: 'tvAspectRatio', label: '16:9', source: turn.ratioSource }]);
    expect(xml).toContain(turn === fileOnly ? '<default_options>' : '<requested_options>');
  }
  expect(resolveTvLaunchTurn({ prompt: 'ordinary' }, translate).ratioSource).toBe('explicit');
});

it.each([
  ['interactive_drama', 'idea', false, true],
  ['interactive_drama', 'idea', true, false],
  ['interactive_drama', 'https://example.com/script', false, false],
  ['adapt_drama', 'adapt', false, false],
  [undefined, 'ordinary', false, false],
] as const)('keeps TV choice-card policy consistent for %s / %s (files %s)', (intent, prompt, withFile, canAlign) => {
  const launch = resolveTvLaunchTurn({ intent, prompt, files: withFile ? [new File(['scene'], 'story.txt')] : [] }, key => key);
  const expected = { interactionTrack: canAlign ? 'creative-align' : 'direct', supportsChoiceCard: canAlign };
  const hiddenInstructions = intent === 'interactive_drama' ? tvInteractiveHandoff({ aspectRatioSource: 'default' })
    : intent === 'adapt_drama' ? tvAdaptationHandoff() : undefined;
  const { turn } = buildAutoSendTurnPayload({
    payload: { ...launch, mode: 'tv' },
    handoffAttachments: withFile ? [{ id: 'file', kind: 'file', title: 'story.txt' }] : [],
    reuse: null, selection: { engine: 'pilot', reasoning: 'high' }, turnModel: 'default', permissionMode: 'on-request',
  });
  const server = resolveSuperAgentTurnTrack({
    mode: turn.mode, promptText: turn.text, hiddenInstructions: turn.hiddenInstructions, requestedTrack: turn.interactionTrack,
    requestedSupportsChoiceCard: turn.supportsChoiceCard, hasAttachments: !!turn.attachments?.length,
    isFollowUpTurn: false, hasExternalHandoff: false, isTemplateOrRemix: false, hasExistingArtifacts: false, isCoding: false,
  });
  expect(launch).toMatchObject(expected);
  expect(turn).toMatchObject(expected);
  expect(turn.hiddenInstructions).toBe(hiddenInstructions);
  expect(server).toMatchObject(expected);
  expect(resolveTurnContextClarification(server)).toBe(canAlign ? undefined : 'forbid');
});

it.each([
  [undefined, 'ordinary'],
  ['tv:interactive_drama:v1 {"unexpected":true}', 'malformed'],
  [tvAdaptationHandoff(), 'adapt'],
  [tvInteractiveHandoff(), 'https://example.com/script'],
] as const)('rejects a client requesting creative alignment without eligible interactive text (%s, %s)', (hiddenInstructions, prompt) => {
  const requested = { interactionTrack: 'creative-align', supportsChoiceCard: true } as const;
  const expected = { interactionTrack: 'direct', supportsChoiceCard: false };
  const { turn } = buildAutoSendTurnPayload({
    payload: { ...requested, prompt, mode: 'tv', hiddenInstructions },
    handoffAttachments: [], reuse: null, selection: { engine: 'pilot', reasoning: 'high' },
    turnModel: 'default', permissionMode: 'on-request',
  });
  expect.soft(turn).toMatchObject(expected);
  expect(resolveSuperAgentTurnTrack({
    mode: 'tv', hiddenInstructions, promptText: prompt, requestedTrack: 'creative-align', requestedSupportsChoiceCard: true,
    hasAttachments: false, isFollowUpTurn: false, hasExternalHandoff: false,
    isTemplateOrRemix: false, hasExistingArtifacts: false, isCoding: false,
  })).toMatchObject(expected);
});

it('keeps an existing interactive TV project direct even for a text-only prompt', () => {
  const launch = resolveTvLaunchTurn({ prompt: 'Edit', intent: 'interactive_drama', projectId: 'existing' }, key => key);
  expect(launch).toMatchObject({ interactionTrack: 'direct', supportsChoiceCard: false });
  const { turn } = buildAutoSendTurnPayload({
    payload: { ...launch, interactionTrack: 'creative-align', supportsChoiceCard: true, mode: 'tv' },
    handoffAttachments: [{ id: 'existing', kind: 'tv-project', title: 'TV' }], reuse: null,
    selection: { engine: 'pilot', reasoning: 'high' }, turnModel: 'default', permissionMode: 'on-request',
  });
  expect(turn).toMatchObject({ interactionTrack: 'direct', supportsChoiceCard: false });
  expect(resolveSuperAgentTurnTrack({
    mode: turn.mode, hiddenInstructions: turn.hiddenInstructions, promptText: turn.text,
    requestedTrack: 'creative-align', requestedSupportsChoiceCard: true, hasExistingArtifacts: true,
    hasAttachments: false, isFollowUpTurn: false, hasExternalHandoff: false, isTemplateOrRemix: false, isCoding: false,
  })).toMatchObject({ interactionTrack: 'direct', supportsChoiceCard: false });
});
