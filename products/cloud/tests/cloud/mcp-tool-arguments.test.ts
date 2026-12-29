import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateInput } from '../../shared/phase1-tools.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { McpToolDispatcher } from '../../src/mcp/index.ts';
import { pilotTurnTools } from '../../src/mcp/pilot-turn-tools.ts';
import { normalizeArgument } from '../../src/mcp/tool-arguments.ts';
import type { V2ToolCallFinishedProps } from '../../tracking/v2/contract.ts';
import { callTool, GAME_ID, project, setup } from './mcp-pilot-turn.fixture.ts';

describe('MCP argument recovery and failure attribution', () => {
  it('normalizes only declared project fields and retains the supplied identity and authored text', async () => {
    const { app, token, motionCalls, creations, dispatcher, claims } = setup();
    const listed = await callTool(app, token, 'opendesign_project_read', {
      studio: ' motion ', action: ' list ', trashed: ' false ', limit: ' 2 ',
    });
    assert.ok(!listed.result.isError);
    assert.deepEqual(motionCalls[0].args, { trashed: false });

    const created = await callTool(app, token, 'opendesign_project_write', {
      studio: ' game ', action: 'create ', request_id: ' req-1 ', prompt: '  false  ',
      playable_ad: 'TRUE', runtime_kits: '["safe-audio"]',
    });
    assert.ok(!created.result.isError, JSON.stringify(created));
    assert.deepEqual(creations[0].call, {
      action: 'create', requestId: 'req-1', fields: { prompt: '  false  ', playableAd: true, runtimeKits: ['safe-audio'] },
    });

    const auth: AuthContext = {
      ...claims, entry: 'mcp', role: 'editor', authMode: 'oidc', authMethod: 'pat', scopes: ['mcp:tools', 'projects:read'],
    };
    const legacy = await dispatcher.dispatch('openmotion_manage_project',
      JSON.stringify({ action: ' info ', project_id: 'project' }), { auth, supportsMcpAppsUi: false });
    assert.ok(!legacy.isError);
    assert.deepEqual(motionCalls[1].args, { action: 'info', projectId: 'project' });
    const read = await dispatcher.dispatch('openmotion_get_project', { trashed: ' false ' },
      { auth, supportsMcpAppsUi: false });
    assert.ok(!read.isError);
    assert.deepEqual(motionCalls[2].args, { trashed: false });
    const denied = await dispatcher.dispatch('openmotion_manage_project',
      { action: ' delete ', project_id: 'project', request_id: 'req-2' }, { auth, supportsMcpAppsUi: false });
    assert.partialDeepStrictEqual(denied.structuredContent, { error: { status: 403 } });
    const manual = await dispatcher.dispatch('openmotion_manage_project', { action: ' info ', project_id: 'project' },
      { auth: { ...auth, entry: 'web' }, supportsMcpAppsUi: false });
    assert.equal(manual.isError, true);
    assert.equal(motionCalls.length, 3);
  });

  it('normalizes motion inspection and game verifier and studio parameters before validation and authorization', async () => {
    const { app, token, motionCalls, bridgeCalls } = setup();
    const cases = [
      ['verify', { studio: 'motion', project_id: ' p ', verifier: ' info ', params: '{"offset":"0","limit":"2"}' }],
      ['verify', { ...project, verifier: ' compliance ', params: '{"triage":"false"}' }],
      ['verify', { ...project, verifier: 'validate', params: { selfTestReport: {
        outcome: 'verified', checks: '[{"name":"true","pass":"true"}]',
      } } }],
      ['studio_action', { ...project, action: ' capture_cover ', params: {
        delay_ms: '100', actions: '[{"type":"wait","ms":"50"}]',
      } }],
      ['studio_action', { ...project, action: 'trailer', params: '{"sub_action":" status "}' }],
      ['project_write', { ...project, action: 'update_meta', params: {
        gameplay_screenshots: '["assets/shot-1.png"]',
        ads: '{"placements":[{"id":"pause","kind":"banner","label":"Pause","min_interval_sec":"10"}]}',
      } }],
      ['project_write', { ...project, action: 'update_meta', params: {
        gameplayScreenshots: null, ads: null,
      } }],
      ['studio_action', { ...project, action: 'tune', params: {
        sub_action: 'commit', patch: '{"gravity":"900","damping":"0.0000001","doubleJump":"true"}',
      } }],
      ['studio_action', { ...project, action: 'tune', params: {
        sub_action: 'mechanic_verify', params: '{"speed":"1.5","jump_height":"-0.00000010"}',
      } }],
    ] as const;
    for (const [name, args] of cases) {
      const result = await callTool(app, token, 'opendesign_' + name, args);
      assert.ok(!result.result.isError, JSON.stringify(result));
    }
    assert.deepEqual(motionCalls[0].args, { projectId: 'p', inspect: { compositionPath: 'index.html', offset: 0, limit: 2 } });
    assert.deepEqual(bridgeCalls.map(({ call }) => call.args), [
      { id: GAME_ID, triage: false },
      { id: GAME_ID, selfTestReport: { outcome: 'verified', checks: [{ name: 'true', pass: true }] } },
      { id: GAME_ID, delayMs: 100, actions: [{ type: 'wait', ms: 50 }] },
      { id: GAME_ID, action: 'status' },
      { id: GAME_ID, gameplayScreenshots: ['assets/shot-1.png'], ads: {
        placements: [{ id: 'pause', kind: 'banner', label: 'Pause', minIntervalSec: 10 }],
      } },
      { id: GAME_ID, gameplayScreenshots: null, ads: null },
      { id: GAME_ID, action: 'commit', patch: { gravity: 900, damping: 1e-7, doubleJump: true } },
      { id: GAME_ID, action: 'mechanic_verify', params: { speed: 1.5, jump_height: -1e-7 } },
    ]);
    assert.equal(bridgeCalls[3].call.write, false);
  });

  it('accepts equivalent decimal and exponent spellings without rounding or underflow', () => {
    assert.equal(normalizeArgument({ type: ['string', 'number'] }, '0.0000001'), '0.0000001');
    assert.equal(normalizeArgument({ type: 'number' }, '0.0000001'), 1e-7);
    assert.equal(normalizeArgument({ type: 'number' }, '-10.00E-8'), -1e-7);
    assert.deepEqual(
      normalizeArgument({ type: 'object', additionalProperties: { type: 'number' } }, '{"a":0.0000001}'),
      { a: 1e-7 },
    );
    assert.deepEqual(
      normalizeArgument(
        { type: 'object' },
        '{"note":"1e-400","escaped":"\\"9007199254740993\\"","a":0.0000001}',
      ),
      { note: '1e-400', escaped: '"9007199254740993"', a: 1e-7 },
    );
    for (const literal of ['0.000000100000000000000001', '1e-400', '9007199254740993']) {
      assert.equal(normalizeArgument({ type: 'number' }, literal), literal);
      assert.throws(() => normalizeArgument({ type: 'object' }, `{"a":${literal}}`), /safe numbers/);
      assert.throws(() => normalizeArgument({ type: 'array' }, `[${literal}]`), /safe numbers/);
    }
  });

  it('reports the complete caller path and validation rule for unknown fields and map values', async () => {
    const { app, token, bridgeCalls } = setup();
    const cases = [
      ['trailer', { subAction: 'start', extra: 'x' }, 'params.extra', 'unknown_field'],
      ['trailer', { subAction: 'start', '额外': 'x' }, 'params.额外', 'unknown_field'],
      ['capture_cover', { action: 'x' }, 'params.action', 'unknown_field'],
      ['capture_cover', { actions: [{ type: 'wait', ms: 1, extra: true }] }, 'params.actions[0].extra', 'unknown_field'],
      ['tune', { subAction: 'mechanic_verify', params: { 'jump speed': 'bad' } }, 'params.params.jump speed', 'invalid_type'],
    ] as const;
    for (const [action, params, path, rule] of cases) {
      const { result } = await callTool(app, token, 'opendesign_studio_action', { ...project, action, params });
      const error = result.structuredContent.error;
      assert.ok(error);
      assert.partialDeepStrictEqual(error, { invalid_field: path, validation_rule: rule });
      assert.ok(error.message.includes('arguments.' + path), error.message);
    }
    const writeBadAction = await callTool(app, token, 'opendesign_project_write', {
      ...project, action: 'update_meta', params: { action: 'x' },
    });
    const writeErr = writeBadAction.result.structuredContent.error;
    assert.ok(writeErr);
    assert.partialDeepStrictEqual(writeErr, {
      invalid_field: 'params.action', validation_rule: 'unknown_field',
    });
    assert.match(writeErr.message, /arguments\.params\.action/);
    assert.equal(bridgeCalls.length, 0);
  });

  it('rejects ambiguous, lossy or missing arguments with actionable field paths before any operation', async () => {
    const { app, token, bridgeCalls, creations, motionCalls } = setup();
    const cases: Array<[string, Record<string, unknown>, RegExp]> = [
      ['project_read', { ...project, action: 'get', project_id: 'other' }, /only projectId/],
      ['project_read', { studio: 'motion', action: 'list', limit: '9007199254740993' }, /limit must be an integer/],
      ['project_write', { ...project, action: 'delete' }, /action must be one of/],
      ['project_write', { ...project, action: 'update_meta', title: 'A', params: '{"title":"B"}' }, /Conflicting title/],
      ['project_write', { ...project, status: 'ready' }, /action is required/],
      ['project_write', { studio: 'game', action: 'create', prompt: 'Demo' }, /requestId is required/],
      ['project_write', { ...project, action: 'update_meta', playableAd: 'yes' }, /playableAd must be a boolean/],
      ['verify', { studio: 'game', verifier: 'validate' }, /projectId is required/],
      ['verify', { ...project, verifier: 'unknown' }, /verifier must be one of \[validate, compliance\]/],
      ['verify', { ...project, verifier: 'validate', params: '{"projectId":"other"}' }, /identity/],
      ['verify', { ...project, verifier: 'validate', params: '{PRIVATE' }, /params must be a JSON object/],
      ['verify', { ...project, verifier: 'validate', params: { selfTestReport: {
        outcome: 'verified', checks: [{ name: 'check', pass: 'perhaps' }],
      } } }, /params\.selfTestReport\.checks\[0\]\.pass must be a boolean/],
      ['verify', { studio: 'motion', projectId: 'p', verifier: 'info', params: { limit: '1.5' } }, /params.limit must be an integer/],
      ['studio_action', { ...project, action: 'trailer', params: '{"subAction":"status","subAction":"start"}' }, /unique keys/],
      ['studio_action', { ...project, action: 'trailer', params: '{"subAction":"status","sub\\u0041ction":"start"}' }, /unique keys/],
      ['studio_action', { ...project, action: 'capture_cover', params: '{"delayMs":1.00000000000000001}' }, /safe numbers/],
      ['studio_action', { ...project, action: 'tune', params: { sub_action: 'commit', subAction: 'get' } }, /only params.subAction/],
      ['studio_action', { ...project, action: 'capture_cover', params: { delayMs: 'soon' } }, /params.delayMs must be an integer/],
      ['studio_action', { ...project, action: 'trailer', params: { subAction: 'delete' } }, /params.subAction must be one of/],
      ['studio_action', { ...project, action: 'trailer', params: { subAction: 'start', extra: 'x' } }, /unknown arguments\.params\.extra/],
      ['studio_action', { ...project, action: 'tune', params: { subAction: 'mechanic_verify', params: { speed: 'bad' } } }, /arguments\.params\.params\.speed must be a finite number/],
    ];
    for (const [name, args, expected] of cases) {
      const { result } = await callTool(app, token, 'opendesign_' + name, args);
      assert.equal(result.isError, true, JSON.stringify(args));
      const error = result.structuredContent.error;
      assert.ok(error);
      assert.equal(error.code, 'INVALID_ARGUMENT');
      assert.equal(error.applied, false);
      assert.match(error.message, expected);
      const example = /Example .*? (\{.*\})$/.exec(error.message);
      assert.ok(example, error.message);
      const tool = pilotTurnTools().find(entry => entry.name === 'opendesign_' + name)!;
      validateInput(tool.inputSchema, JSON.parse(example[1]));
      assert.doesNotMatch(error.message, /PRIVATE|\n/);
      assert.ok(error.message.length < 450);
    }
    assert.equal(bridgeCalls.length + creations.length + motionCalls.length, 0);
  });

  it('tracks invalid Pilot arguments as product failures under the canonical tool name', async () => {
    const { claims, config } = setup();
    const reports: V2ToolCallFinishedProps[] = [];
    const cloudTracking = createCloudTracking('test', { NODE_ENV: 'test' });
    cloudTracking.trackToolCallFinished = (_actor, props) => { reports.push(props); return true; };
    const dispatcher = new McpToolDispatcher(config, {}, { cloudTracking });
    await dispatcher.dispatch('opendesign_project_write', { ...project }, {
      supportsMcpAppsUi: false, auth: {
        ...claims, role: 'editor', authMode: 'oidc', authMethod: 'pilot_turn', pilotTurn: claims, scopes: ['mcp:tools'],
      },
    });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].tool_name, 'project_manage');
    assert.equal(reports[0].caller, 'own_agent');
    assert.equal(reports[0].failure_code, 'invalid_arguments');
    assert.equal(reports[0].failure_category, 'product');
    await dispatcher.dispatch('openmotion_manage_project', {}, {
      supportsMcpAppsUi: false, auth: {
        ...claims, entry: 'web', role: 'editor', authMode: 'oidc', authMethod: 'session_cookie', scopes: ['mcp:tools'],
      },
    });
    assert.equal(reports[1].failure_code, 'invalid_arguments');
    assert.equal(reports[1].failure_category, 'user');
  });
});
