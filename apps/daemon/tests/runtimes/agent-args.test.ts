import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  AGENT_DEFS, aider, antigravity, assert, claude, codex, copilot, cursorAgent, deepseek, devin, detectAgents, grokBuild, join, kilo, kimi, kiro, mkdtempSync, opencode, pi, qoder, qwen, rmSync, spawnEnvForAgent, tmpdir, vibe, writeFileSync, chmodSync,
} from './helpers/test-helpers.js';
import { writeAntigravityModelSelection } from '../../src/runtimes/defs/antigravity.js';
import { parseOpenCodeModels } from '../../src/runtimes/defs/opencode.js';
import { agentCapabilities, mergeRuntimeCapabilities } from '../../src/runtimes/capabilities.js';
import {
  applyOpenCodeWorkspaceEnv,
  openCodeVersionCapabilities,
} from '../../src/runtimes/opencode-permissions.js';
import {
  getRememberedLiveModels,
  rememberLiveModels,
} from '../../src/runtimes/models.js';
import type { TestAgentDef } from './helpers/test-helpers.js';

// ---- Cursor Agent --trust capability (issue #4461) -------------------------
// `--trust` is only honored in `-p`/headless mode and only exists on newer
// cursor-agent builds. Older installs reject it with "unknown option
// '--trust'" and exit 1, killing Test and task execution. The flag is gated
// on the `--help` probe (capabilityFlags) like claude's --add-dir, so the
// baseline (no probe / probe failed -> caps = {}) must omit it.

test('cursor-agent omits --trust by default until the --help probe confirms support (issue #4461)', () => {
  // Default state before any capability probe: agentCapabilities has no entry
  // -> buildArgs gets `caps = {}` -> caps.trust is undefined -> falsy -> no
  // --trust. This is also the "probe threw" case (timeout, binary missing,
  // non-zero --help exit), which is exactly the older cursor-agent that
  // rejects the flag. Omitting it keeps Test working there.
  agentCapabilities.delete('cursor-agent');
  const args = cursorAgent.buildArgs(
    '',
    [],
    [],
    {},
    { cwd: '/tmp/od-project' },
  );

  assert.deepEqual(args, [
    '--print',
    '--output-format',
    'stream-json',
    '--stream-partial-output',
    '--force',
    '--workspace',
    '/tmp/od-project',
  ]);
  assert.equal(args.includes('--trust'), false);
});

test('cursor-agent passes --trust once the --help probe detects it', () => {
  agentCapabilities.set('cursor-agent', { trust: true });
  try {
    const args = cursorAgent.buildArgs(
      '',
      [],
      [],
      {},
      { cwd: '/tmp/od-project' },
    );

    assert.deepEqual(args, [
      '--print',
      '--output-format',
      'stream-json',
      '--stream-partial-output',
      '--force',
      '--trust',
      '--workspace',
      '/tmp/od-project',
    ]);
  } finally {
    agentCapabilities.delete('cursor-agent');
  }
});

test('cursor-agent declares the --trust capability probe (issue #4461 root cause)', () => {
  assert.deepEqual(cursorAgent.helpArgs, ['--help']);
  assert.equal(cursorAgent.capabilityFlags?.['--trust'], 'trust');
});

test('opencode args pass model-supported variants without changing the default argv', () => {
  agentCapabilities.delete('opencode');
  const prompt = 'design a dashboard';
  const baseArgs = opencode.buildArgs(prompt, [], [], {});
  assert.equal(opencode.promptViaStdin, true);
  assert.equal(opencode.reasoningOptions, undefined);
  assert.deepEqual(opencode.listModels?.args, ['models', '--verbose']);
  assert.equal(opencode.fallbackModels.find(
    (model) => model.id === 'openai/gpt-5.6-sol',
  )?.reasoningOptions, undefined);
  assert.deepEqual(opencode.helpArgs, ['run', '--help']);
  assert.deepEqual(opencode.capabilityFlags?.['--dangerously-skip-permissions'], 'skipPermissions');
  assert.deepEqual(opencode.capabilityFlags?.['--auto'], 'autoApprove');
  assert.deepEqual(opencode.capabilityFlags?.['--dir'], 'workspaceDir');
  assert.deepEqual(opencode.capabilityFlags?.['--variant'], 'variantFlag');
  assert.deepEqual(opencode.capabilityFlags?.['--pure'], 'pureMode');
  assert.deepEqual(opencode.capabilityFlags?.['--standalone'], 'standalone');
  assert.equal(baseArgs.includes('-'), false);
  assert.equal(baseArgs.includes(prompt), false);
  assert.deepEqual(baseArgs, [
    'run',
    '--format',
    'json',
  ]);

  const withModel = opencode.buildArgs(
    prompt,
    [],
    [],
    { model: 'anthropic/claude-sonnet-4-5' },
  );
  assert.deepEqual(withModel, [
    'run',
    '--format',
    'json',
    '-m',
    'anthropic/claude-sonnet-4-5',
  ]);
  assert.deepEqual(opencode.buildArgs(prompt, [], [], {
    model: 'anthropic/claude-sonnet-4-5',
    reasoning: 'high',
  }), withModel);
  assert.deepEqual(opencode.buildArgs(prompt, [], [], {
    model: 'openai/gpt-5.6-sol',
    reasoning: 'default',
  }), [
    'run',
    '--format',
    'json',
    '-m',
    'openai/gpt-5.6-sol',
  ]);
  assert.equal(withModel.includes('--dangerously-skip-permissions'), false);
  assert.equal(withModel.includes('--model'), false);
});

test('opencode parses live verbose variant metadata and only forwards variants advertised for that model', () => {
  const previous = getRememberedLiveModels('opencode');
  const parsed = parseOpenCodeModels([
    'openai/gpt-5.6-sol',
    '{ "variants": { "high": {} } }',
    'openai/gpt-5.6-terra',
    '{ "variants": { "high": {} } }',
    'openai/gpt-5.6-luna',
    '{ "variants": { "max": {} } }',
    'custom/reasoner',
    '{',
    '  "id": "reasoner",',
    '  "variants": {',
    '    "low": { "reasoningEffort": "low" },',
    '    "ultra": { "reasoningEffort": "ultra" }',
    '  }',
    '}',
    'custom/plain',
    '{',
    '  "id": "plain",',
    '  "variants": {}',
    '}',
  ].join('\n'));
  assert.deepEqual(parsed?.find((model) => model.id === 'custom/reasoner')?.reasoningOptions, [
    { id: 'default', label: 'Default' },
    { id: 'low', label: 'low' },
    { id: 'ultra', label: 'ultra' },
  ]);
  assert.equal(parsed?.find((model) => model.id === 'custom/plain')?.reasoningOptions, undefined);

  rememberLiveModels('opencode', parsed ?? []);
  try {
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'openai/gpt-5.6-sol',
      reasoning: 'high',
    }), [
      'run',
      '--format',
      'json',
      '-m',
      'openai/gpt-5.6-sol',
      '--variant',
      'high',
    ]);
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'openai/gpt-5.6-terra',
      reasoning: 'high',
    }), [
      'run',
      '--format',
      'json',
      '-m',
      'openai/gpt-5.6-terra',
      '--variant',
      'high',
    ]);
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'openai/gpt-5.6-luna',
      reasoning: 'max',
    }), [
      'run',
      '--format',
      'json',
      '-m',
      'openai/gpt-5.6-luna',
      '--variant',
      'max',
    ]);
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'custom/reasoner',
      reasoning: 'ultra',
    }), [
      'run',
      '--format',
      'json',
      '-m',
      'custom/reasoner',
      '--variant',
      'ultra',
    ]);
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'custom/plain',
      reasoning: 'ultra',
    }), [
      'run',
      '--format',
      'json',
      '-m',
      'custom/plain',
    ]);
  } finally {
    rememberLiveModels('opencode', previous);
  }
});

test('opencode passes --dangerously-skip-permissions when the help probe finds it', () => {
  agentCapabilities.set('opencode', { skipPermissions: true });
  try {
    const args = opencode.buildArgs('design a dashboard', [], [], {});
    assert.deepEqual(args, [
      'run',
      '--format',
      'json',
      '--dangerously-skip-permissions',
    ]);
  } finally {
    agentCapabilities.delete('opencode');
  }
});

test('opencode pins its workspace to the project cwd', () => {
  // OpenCode resolves its project by walking up to the nearest enclosing git
  // root, not by using its process cwd. A managed project directory is not a
  // repository, so a development install (daemon data dir under the checkout)
  // made OpenCode adopt the whole Open Design repository as the workspace: it
  // wrote the deliverable at the repository root, the project stayed empty, and
  // the Run reported `no_artifact`.
  const args = opencode.buildArgs('design a dashboard', [], [], {}, { cwd: '/projects/p1' });
  assert.deepEqual(args, ['run', '--format', 'json', '--dir', '/projects/p1']);
});

test('opencode omits --dir for a run with no project directory', () => {
  const args = opencode.buildArgs('design a dashboard', [], [], {}, {});
  assert.equal(args.includes('--dir'), false);
});

test('opencode 2.x omits --dir and relies on PWD + spawn cwd (issue: 2.0.24 Unrecognized flag --dir)', () => {
  agentCapabilities.set('opencode', { workspaceDir: false, autoApprove: true });
  try {
    const args = opencode.buildArgs('design a dashboard', [], [], {}, { cwd: '/projects/p1' });
    assert.equal(args.includes('--dir'), false);
    assert.deepEqual(args, ['run', '--format', 'json', '--auto']);
  } finally {
    agentCapabilities.delete('opencode');
  }
});

test('opencode 2.x folds variant into -m model#variant (issue: 2.0.24 Unrecognized flag --variant)', () => {
  const previous = getRememberedLiveModels('opencode');
  const parsed = parseOpenCodeModels([
    'openai/gpt-5.6-sol',
    '{ "variants": { "high": {} } }',
  ].join('\n'));
  rememberLiveModels('opencode', parsed ?? []);
  agentCapabilities.set('opencode', { workspaceDir: false, autoApprove: true, variantFlag: false });
  try {
    assert.deepEqual(opencode.buildArgs('', [], [], {
      model: 'openai/gpt-5.6-sol',
      reasoning: 'high',
    }), [
      'run',
      '--format',
      'json',
      '--auto',
      '-m',
      'openai/gpt-5.6-sol#high',
    ]);
  } finally {
    agentCapabilities.delete('opencode');
    rememberLiveModels('opencode', previous);
  }
});

test('opencode 2.x uses --auto for non-interactive runs', () => {
  agentCapabilities.set('opencode', { autoApprove: true });
  try {
    const args = opencode.buildArgs('design a dashboard', [], [], {});
    assert.deepEqual(args, ['run', '--format', 'json', '--auto']);
  } finally {
    agentCapabilities.delete('opencode');
  }
});

test('opencode 2.x appends --standalone only when advertised in capabilities', () => {
  try {
    agentCapabilities.set('opencode', { workspaceDir: false, autoApprove: true, standalone: true });
    assert.deepEqual(opencode.buildArgs('design a dashboard', [], [], {}), [
      'run',
      '--format',
      'json',
      '--auto',
      '--standalone',
    ]);

    agentCapabilities.set('opencode', { workspaceDir: false, autoApprove: true, standalone: false });
    assert.deepEqual(opencode.buildArgs('design a dashboard', [], [], {}), [
      'run',
      '--format',
      'json',
      '--auto',
    ]);

    agentCapabilities.set('opencode', { workspaceDir: true, autoApprove: false });
    assert.deepEqual(opencode.buildArgs('design a dashboard', [], [], {}), [
      'run',
      '--format',
      'json',
    ]);
  } finally {
    agentCapabilities.delete('opencode');
  }
});

test('opencode fetchModels forwards --standalone to models and api GET /api/model when advertised', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-opencode-models-standalone-'));
  const previousRemembered = getRememberedLiveModels('opencode');
  try {
    const logFile = join(dir, 'invocations.jsonl');
    const script = join(dir, 'fake-opencode.cjs');
    writeFileSync(
      script,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + '\\n');
if (args[0] === 'models') {
  process.stdout.write('open-design-byok/test-model\\n');
  process.exit(0);
}
if (args[0] === 'api' && args[1] === 'GET' && args[2] === '/api/model') {
  process.stdout.write(JSON.stringify([{
    providerID: 'open-design-byok',
    modelID: 'test-model',
    variants: [{ id: 'high' }],
  }]));
  process.exit(0);
}
process.exit(1);
`,
    );
    const bin = join(dir, process.platform === 'win32' ? 'opencode.cmd' : 'opencode');
    if (process.platform === 'win32') {
      writeFileSync(bin, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    } else {
      writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      chmodSync(bin, 0o755);
    }
    assert.ok(opencode.fetchModels, 'opencode must define fetchModels');

    const modelsWithStandalone = await opencode.fetchModels(
      bin,
      {},
      Promise.resolve({ autoApprove: true, variantFlag: false, standalone: true }),
    );
    const withStandaloneTarget = modelsWithStandalone?.find(
      (model) => model.id === 'open-design-byok/test-model',
    );
    assert.ok(withStandaloneTarget, 'expected open-design-byok/test-model in catalog');
    assert.ok(
      withStandaloneTarget.reasoningOptions?.some((option) => option.id === 'high'),
      'expected high variant from /api/model',
    );

    const modelsWithoutStandalone = await opencode.fetchModels(
      bin,
      {},
      Promise.resolve({ autoApprove: true, variantFlag: false, standalone: false }),
    );
    assert.ok(
      modelsWithoutStandalone?.some((model) => model.id === 'open-design-byok/test-model'),
    );

    const invocations = readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    assert.deepEqual(invocations, [
      ['models', '--standalone'],
      ['api', 'GET', '/api/model', '--standalone'],
      ['models'],
      ['api', 'GET', '/api/model'],
    ]);
  } finally {
    rememberLiveModels('opencode', previousRemembered);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('applyOpenCodeWorkspaceEnv pins PWD only for OpenCode 2.x and leaves 1.x / unwarmed untouched', () => {
  const inheritedPwd = '/repo/daemon/root';
  const projectCwd = '/repo/daemon/root/projects/p1';

  // 1. Unwarmed capabilities: leave PWD alone
  agentCapabilities.delete('opencode');
  const envUnwarmed = { PWD: inheritedPwd };
  applyOpenCodeWorkspaceEnv(envUnwarmed, projectCwd, 'opencode');
  assert.equal(envUnwarmed.PWD, inheritedPwd);

  // 2. OpenCode 1.x (workspaceDir allowed): leave PWD alone
  agentCapabilities.set('opencode', { workspaceDir: true, autoApprove: false });
  const env1x = { PWD: inheritedPwd };
  applyOpenCodeWorkspaceEnv(env1x, projectCwd, 'opencode');
  assert.equal(env1x.PWD, inheritedPwd);

  // 3. OpenCode 2.x (workspaceDir false or autoApprove true): sets PWD = path.resolve(cwd)
  agentCapabilities.set('opencode', { workspaceDir: false, autoApprove: true });
  const env2x = { PWD: inheritedPwd };
  applyOpenCodeWorkspaceEnv(env2x, projectCwd, 'opencode');
  assert.equal(env2x.PWD, join('/repo/daemon/root/projects/p1'));

  // 4. Empty cwd: leaves PWD alone
  const envEmptyCwd = { PWD: inheritedPwd };
  applyOpenCodeWorkspaceEnv(envEmptyCwd, '', 'opencode');
  assert.equal(envEmptyCwd.PWD, inheritedPwd);

  agentCapabilities.delete('opencode');
});

test('mergeRuntimeCapabilities preserves version defaults when probes fail and lets observed flags win', () => {
  assert.equal(mergeRuntimeCapabilities({}, null), null);
  assert.deepEqual(
    mergeRuntimeCapabilities({ autoApprove: true, standalone: true }, null),
    { autoApprove: true, standalone: true },
  );
  assert.deepEqual(
    mergeRuntimeCapabilities({ autoApprove: true, standalone: true }, {}),
    { autoApprove: true, standalone: true },
  );
  assert.deepEqual(
    mergeRuntimeCapabilities({ autoApprove: true, standalone: true }, { standalone: false }),
    { autoApprove: true, standalone: false },
  );
  assert.deepEqual(
    mergeRuntimeCapabilities({}, { skipPermissions: true }),
    { skipPermissions: true },
  );
});

test('openCodeVersionCapabilities derives 2.x defaults without overriding 1.x or unknown versions', () => {
  const expected22Plus = {
    skipPermissions: false,
    autoApprove: true,
    workspaceDir: false,
    variantFlag: false,
    pureMode: false,
    standalone: true,
  };
  assert.deepEqual(openCodeVersionCapabilities('opencode v2.4.2'), expected22Plus);
  assert.deepEqual(openCodeVersionCapabilities('2.3.0'), expected22Plus);
  assert.deepEqual(openCodeVersionCapabilities('2.2.0'), expected22Plus);

  const expectedPre22 = {
    ...expected22Plus,
    standalone: false,
  };
  assert.deepEqual(openCodeVersionCapabilities('2.0.24'), expectedPre22);
  assert.deepEqual(openCodeVersionCapabilities('2.1.0'), expectedPre22);

  assert.deepEqual(openCodeVersionCapabilities('1.18.18'), {});
  assert.deepEqual(openCodeVersionCapabilities(null), {});
  assert.deepEqual(openCodeVersionCapabilities('unknown'), {});
});

// Copilot reads the prompt from stdin when `-p` is omitted entirely
// (upstream copilot-cli issue #1046, confirmed working as
// `echo "..." | copilot --model <id>`). The earlier `-p -` attempt
// was a dead end because Copilot takes `-` as a literal one-character
// prompt; omitting `-p` is a separate code path that does delegate to
// stdin under a non-TTY pipe. Pin `promptViaStdin: true` and the
// stdin-only argv shape so a future refactor can't silently bring
// `-p <prompt>` back and reintroduce the Windows ENAMETOOLONG
// regression (issue #705).
test('copilot delivers the prompt via stdin (no -p, no prompt body in argv)', () => {
  const prompt = 'design a landing page';
  const baseArgs = copilot.buildArgs(prompt, [], [], {});
  assert.equal(copilot.promptViaStdin, true);
  assert.ok(
    !baseArgs.includes('-p'),
    'copilot argv must not include -p; the prompt rides stdin',
  );
  assert.ok(
    !baseArgs.includes(prompt),
    'copilot argv must not include the prompt body; it rides stdin',
  );
  assert.deepEqual(baseArgs, [
    '--allow-all-tools',
    '--output-format',
    'json',
  ]);
});

test('copilot args append model and extra dirs after the base flags without reintroducing -p', () => {
  const prompt = 'design a landing page';
  const args = copilot.buildArgs(
    prompt,
    [],
    ['/tmp/od-skills', '/tmp/od-design-systems'],
    { model: 'claude-sonnet-4.6' },
  );
  assert.ok(!args.includes('-p'));
  assert.ok(!args.includes(prompt));
  assert.deepEqual(args, [
    '--allow-all-tools',
    '--output-format',
    'json',
    '--model',
    'claude-sonnet-4.6',
    '--add-dir',
    '/tmp/od-skills',
    '--add-dir',
    '/tmp/od-design-systems',
  ]);
});

test('copilot drops empty / non-string entries from extraAllowedDirs without reintroducing -p', () => {
  const prompt = 'design a landing page';
  const args = copilot.buildArgs(
    prompt,
    [],
    ['', null, '/tmp/od-skills', undefined] as unknown as string[],
    {},
  );
  assert.ok(!args.includes('-p'));
  // Only the one valid path survives.
  const addDirIndex = args.indexOf('--add-dir');
  assert.equal(args[addDirIndex + 1], '/tmp/od-skills');
  assert.equal(args.filter((a) => a === '--add-dir').length, 1);
});

// Mirror of the Claude Code 200_000-char synthetic-prompt guard: even
// when the composed prompt is large enough to blow the Windows
// CreateProcess command-line cap (~32 KB direct, ~8 KB through a `.cmd`
// shim), no argv entry must ever carry the prompt body. This is the
// structural assertion that the issue #705 fix can't quietly regress.
test('copilot flags promptViaStdin and never embeds the prompt in argv', () => {
  assert.equal(copilot.promptViaStdin, true);

  const longPrompt = 'x'.repeat(200_000);
  const args = copilot.buildArgs(longPrompt, [], [], {});

  assert.ok(Array.isArray(args), 'copilot.buildArgs must return argv');
  assert.equal(
    args.includes(longPrompt),
    false,
    'prompt must not appear in argv',
  );
  for (const arg of args) {
    assert.ok(
      typeof arg === 'string' && arg.length < 1000,
      `no argv entry should carry the prompt body (saw length ${arg.length})`,
    );
  }
});

test('kiro args use acp subcommand for json-rpc streaming', () => {
  const args = kiro.buildArgs('', [], [], {});

  assert.deepEqual(args, ['acp']);
  assert.equal(kiro.streamFormat, 'acp-json-rpc');
});

test('devin args use acp subcommand for json-rpc streaming', () => {
  const args = devin.buildArgs('', [], [], {});

  assert.deepEqual(args, [
    '--permission-mode',
    'dangerous',
    '--respect-workspace-trust',
    'false',
    'acp',
  ]);
  assert.equal(devin.streamFormat, 'acp-json-rpc');
});

test('pi args use rpc mode without --no-session and append model/thinking options', () => {
  const baseArgs = pi.buildArgs('', [], [], {}, {});

  assert.deepEqual(baseArgs, ['--mode', 'rpc']);
  assert.ok(!baseArgs.includes('--no-session'), 'pi must not pass --no-session');
  assert.equal(pi.promptViaStdin, true);
  assert.equal(pi.streamFormat, 'pi-rpc');
  assert.equal(pi.supportsImagePaths, true);

  const withModel = pi.buildArgs('', [], [], { model: 'anthropic/claude-sonnet-4-5' }, {});
  assert.deepEqual(withModel, [
    '--mode',
    'rpc',
    '--model',
    'anthropic/claude-sonnet-4-5',
  ]);

  const withThinking = pi.buildArgs('', [], [], { reasoning: 'high' }, {});
  assert.deepEqual(withThinking, [
    '--mode',
    'rpc',
    '--thinking',
    'high',
  ]);
});

test('pi fetchModels reads the model table from stdout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-pi-models-'));
  try {
    const bin = join(dir, process.platform === 'win32' ? 'pi.cmd' : 'pi');
    if (process.platform === 'win32') {
      writeFileSync(
        bin,
        '@echo off\r\nif "%~1"=="--list-models" (\r\n  echo provider model context max-out thinking images\r\n  echo anthropic claude-sonnet-4-5 200K 64K yes yes\r\n  exit /b 0\r\n)\r\nexit /b 1\r\n',
      );
    } else {
      writeFileSync(
        bin,
        '#!/bin/sh\nif [ "$1" = "--list-models" ]; then\n  printf \'%s\\n\' \\\n    \'provider model context max-out thinking images\' \\\n    \'anthropic claude-sonnet-4-5 200K 64K yes yes\'\n  exit 0\nfi\nexit 1\n',
      );
      chmodSync(bin, 0o755);
    }

    assert.ok(pi.fetchModels, 'pi must define fetchModels');
    const models = await pi.fetchModels(bin, {});

    assert.deepEqual(models, [
      { id: 'default', label: 'Default (CLI config)' },
      {
        id: 'anthropic/claude-sonnet-4-5',
        label: 'anthropic/claude-sonnet-4-5',
      },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pi args do not pass resource directories as system-prompt files', () => {
  const root = mkdtempSync(join(tmpdir(), 'od-pi-resource-dirs-'));
  try {
    const dirs = ['skills', 'design-systems', 'task-inputs'].map((name) => join(root, name));
    for (const dir of dirs) mkdirSync(dir);

    const args = pi.buildArgs('', [], dirs, {}, {});

    // Pi reads an existing --append-system-prompt path as a file; directories
    // cause EISDIR warnings. Resource paths already travel in the RPC prompt.
    assert.deepEqual(args, ['--mode', 'rpc']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('pi args ignore both absolute and relative extraAllowedDirs', () => {
  const args = pi.buildArgs(
    '',
    [],
    ['/tmp/skills', 'relative/path', '/tmp/design-systems'],
    {},
    {},
  );

  assert.deepEqual(args, ['--mode', 'rpc']);
});

test('pi args preserve model and thinking when resource directories are supplied', () => {
  const args = pi.buildArgs(
    '',
    [],
    ['/tmp/skills'],
    { model: 'openai/gpt-5', reasoning: 'medium' },
    {},
  );

  assert.deepEqual(args, [
    '--mode',
    'rpc',
    '--model',
    'openai/gpt-5',
    '--thinking',
    'medium',
  ]);
});

test('qoder entry uses qodercli with stream-json stdin delivery and tier model hints', () => {
  assert.equal(qoder.name, 'Qoder CLI');
  assert.equal(qoder.bin, 'qodercli');
  assert.deepEqual(qoder.versionArgs, ['--version']);
  assert.equal(qoder.promptViaStdin, true);
  assert.equal(qoder.streamFormat, 'qoder-stream-json');
  assert.deepEqual(qoder.fallbackModels.map((m) => m.id), [
    'default',
    'lite',
    'efficient',
    'auto',
    'performance',
    'ultimate',
  ]);
});

test('qoder args use non-interactive print mode with cwd, model, and add-dir', () => {
  const args = qoder.buildArgs(
    'prompt must not appear in argv',
    ['/tmp/uploads/logo.png', '/tmp/uploads/hero concept.png'],
    [
      '/repo/skills',
      '',
      null as unknown as string,
      './relative-skills',
      'relative-design-systems',
      '/repo/design-systems',
    ],
    { model: 'performance' },
    { cwd: '/tmp/od-project' },
  );

  assert.deepEqual(args, [
    '-p',
    '--output-format',
    'stream-json',
    '--yolo',
    '-w',
    '/tmp/od-project',
    '--model',
    'performance',
    '--add-dir',
    '/repo/skills',
    '--add-dir',
    '/repo/design-systems',
    '--attachment',
    '/tmp/uploads/logo.png',
    '--attachment',
    '/tmp/uploads/hero concept.png',
  ]);
  assert.equal(args.includes('prompt must not appear in argv'), false);
  assert.equal(args.includes('./relative-skills'), false);
  assert.equal(args.includes('relative-design-systems'), false);
});

test('qoder args omit default model and cwd when absent', () => {
  const args = qoder.buildArgs('', [], [], { model: 'default' }, {});

  assert.deepEqual(args, [
    '-p',
    '--output-format',
    'stream-json',
    '--yolo',
  ]);
  assert.equal(args.includes('--model'), false);
  assert.equal(args.includes('-w'), false);
});

test('qoder args omit empty, non-string, and relative add-dir entries', () => {
  const args = qoder.buildArgs('', [], [
    '',
    null as unknown as string,
    undefined as unknown as string,
    42 as unknown as string,
    './skills',
    'design-systems',
  ]);

  assert.equal(args.includes('--add-dir'), false);
});

test('qoder args omit empty, non-string, and relative image attachment entries', () => {
  const args = qoder.buildArgs('', [
    '',
    null as unknown as string,
    undefined as unknown as string,
    42 as unknown as string,
    './uploads/logo.png',
    'uploads/hero.png',
    '/tmp/uploads/logo.png',
  ], []);

  assert.deepEqual(
    args.filter((arg) => arg === '--attachment').length,
    1,
  );
  assert.ok(args.includes('/tmp/uploads/logo.png'));
  assert.equal(args.includes('./uploads/logo.png'), false);
  assert.equal(args.includes('uploads/hero.png'), false);
});

test('qoder adapter inherits QODER_PERSONAL_ACCESS_TOKEN from daemon env', () => {
  const env = spawnEnvForAgent('qoder', {
    QODER_PERSONAL_ACCESS_TOKEN: 'qoder-pat',
    PATH: '/usr/bin',
    OD_DAEMON_URL: 'http://127.0.0.1:7456',
  });

  assert.equal(env.QODER_PERSONAL_ACCESS_TOKEN, 'qoder-pat');
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.OD_DAEMON_URL, 'http://127.0.0.1:7456');
});

test('qoder adapter does not define static secret env', () => {
  assert.equal(
    (qoder as TestAgentDef & { env?: Record<string, string> }).env?.QODER_PERSONAL_ACCESS_TOKEN,
    undefined,
  );
});

test('detectAgents keeps qoder unavailable with fallback metadata when qodercli is missing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-agents-empty-'));
  try {
    process.env.OD_AGENT_HOME = dir;
    process.env.PATH = dir;

    const agents = await detectAgents();
    const detected = agents.find((agent) => agent.id === 'qoder');

    assert.ok(detected);
    assert.equal(detected.available, false);
    assert.equal(detected.bin, 'qodercli');
    assert.deepEqual(detected.models.map((m: { id: string }) => m.id), [
      'default',
      'lite',
      'efficient',
      'auto',
      'performance',
      'ultimate',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('qwen args check promptViaStdin, base args, model args and exclude `-` sentinel', () => {
  assert.equal(qwen.promptViaStdin, true);

  const baseArgs = qwen.buildArgs('', [], [], {}, { cwd: '/tmp/od-project' });
  assert.deepEqual(baseArgs, ['--yolo']);
  assert.equal(baseArgs.includes('-'), false);

  const withModel = qwen.buildArgs(
    '',
    [],
    [],
    { model: 'qwen3-coder-plus' },
    { cwd: '/tmp/od-project' },
  );

  assert.deepEqual(withModel, ['--yolo', '--model', 'qwen3-coder-plus']);
  assert.equal(withModel.includes('-'), false);
});

const AGY_STREAM_JSON_ARGS = [
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
];

function decodeAgyStdinFrame(stdin: string): unknown {
  assert.ok(stdin.endsWith('\n'), 'agy stream-json input must be newline-terminated');
  const lines = stdin.slice(0, -1).split('\n');
  assert.equal(lines.length, 1, 'the prompt must be exactly one NDJSON message');
  return JSON.parse(lines[0]!);
}

// OPEND-3495. agy only reads the prompt from stdin through its documented
// `--input-format stream-json` channel; with `-p <text>` it ignores stdin
// entirely (agy 1.1.1: "no longer reading stdin when a prompt is provided via
// a flag"), and putting the whole prompt into `-p` overflows Windows'
// CreateProcess command line (`spawn ENAMETOOLONG`). So argv must carry no
// prompt and no `-p`, and stdin must carry the prompt as one agy `user`
// message.
test('antigravity runs headless stream-json with the prompt as one agy user message on stdin', () => {
  assert.equal(antigravity.bin, 'agy');
  assert.equal(antigravity.promptViaStdin, true);
  assert.equal(antigravity.streamFormat, 'json-event-stream');
  assert.equal(antigravity.eventParser, 'antigravity');

  const args = antigravity.buildArgs('write hello world', [], [], {}, {});
  assert.deepEqual(args, AGY_STREAM_JSON_ARGS);
  assert.equal(args.includes('-p'), false);
  assert.equal(args.includes('--print'), false);

  const argsWithLog = antigravity.buildArgs('write hello world', [], [], {}, {
    agentLogFilePath: '/tmp/od-agy-test.log',
  });
  assert.deepEqual(argsWithLog, [
    '--log-file',
    '/tmp/od-agy-test.log',
    ...AGY_STREAM_JSON_ARGS,
  ]);

  assert.equal(typeof antigravity.encodeStdinPrompt, 'function');
  assert.deepEqual(decodeAgyStdinFrame(antigravity.encodeStdinPrompt!('write hello world')), {
    event: 'user',
    message: { content: 'write hello world' },
  });

  // The model is chosen through agy's settings.json (see below), never
  // through argv. Pass a temp antigravitySettingsPath so buildArgs does not
  // touch the real ~/.gemini/antigravity-cli/settings.json in a unit test.
  const settingsDir = mkdtempSync(join(tmpdir(), 'od-agy-argv-'));
  try {
    const withModel = antigravity.buildArgs('hi', [], [], {
      model: 'Gemini 3.1 Pro (High)',
    }, {
      agentLogFilePath: '/tmp/od-agy-test.log',
      antigravitySettingsPath: join(settingsDir, 'settings.json'),
    });
    assert.equal(withModel.includes('--model'), false);
    assert.deepEqual(withModel, [
      '--log-file',
      '/tmp/od-agy-test.log',
      ...AGY_STREAM_JSON_ARGS,
    ]);
  } finally {
    rmSync(settingsDir, { recursive: true, force: true });
  }

  // Argv must NOT carry `-c` even on follow-up turns. We tested resume
  // mode and found agy's `-c` activates an internal agentic loop (tool
  // calls, retries, fallback-to-cached-response) that overrides OD's
  // system-prompt OVERRIDE — producing byte-identical form re-emissions
  // on turn 2. The stateless path + sanitized transcript injection is
  // what actually breaks the discovery loop. Pin both shapes so a
  // future contributor doesn't silently reintroduce `-c` and hit the
  // same regression.
  const followUp = antigravity.buildArgs('next message', [], [], {}, {
    hasPriorAssistantTurn: true,
  });
  assert.deepEqual(followUp, AGY_STREAM_JSON_ARGS);
  assert.equal(followUp.includes('-c'), false);
  assert.equal(antigravity.resumesSessionViaCli, undefined);

  // The prompt never rides argv, so no argv budget applies.
  assert.equal(antigravity.maxPromptArgBytes, undefined);

  // Picker exposes the synthetic Default + the 8 labels agy's TUI
  // Switch-Model surfaces for consumer-tier accounts. The set is small
  // enough to ship statically; revisit when upstream adds an `agy
  // models` subcommand (also tracked under issue #35).
  assert.deepEqual(
    antigravity.fallbackModels.map((m) => m.id),
    [
      'default',
      'Gemini 3.1 Pro (High)',
      'Gemini 3.1 Pro (Low)',
      'Gemini 3.5 Flash (High)',
      'Gemini 3.5 Flash (Medium)',
      'Gemini 3.5 Flash (Low)',
      'Claude Sonnet 4.6 (Thinking)',
      'Claude Opus 4.6 (Thinking)',
      'GPT-OSS 120B (Medium)',
    ],
  );

  // `agy` v1.0.3 has no `--model` flag (upstream #35), no `models`
  // subcommand, and no `/model` slash command — a user-typed model id
  // would be silently ignored at spawn, looking like an OD bug. The
  // settings UI hides the "Custom (fill below)" option when this is
  // `false`. Remove this opt-out once upstream wires #35.
  assert.equal(antigravity.supportsCustomModel, false);
});

// OPEND-3495: on Windows the composed OD prompt (system prompt + skills +
// design system + transcript) routinely exceeds CreateProcess's 32_767-char
// command-line cap. The whole prompt must reach agy through the stdin frame,
// byte for byte, and argv must stay a small, prompt-independent size.
test('antigravity keeps a large prompt out of argv and delivers it intact in the stdin frame', () => {
  const marker = 'OPEND_3495_PROMPT_BODY_MARKER';
  const prompt = `He said "use <artifact>" \\ ünïcode ✓\n${'Design system rule line that pads the composed prompt.\n'.repeat(1800)}${marker}`;
  assert.ok(prompt.length > 90_000);

  const args = antigravity.buildArgs(prompt, [], [], {}, {
    agentLogFilePath: 'C:\\Users\\me\\AppData\\Local\\Temp\\od-agy-run.log',
  });
  assert.equal(args.some((arg: string) => arg.includes(marker)), false);
  const commandLineLength = ['C:\\Users\\me\\.local\\bin\\agy.exe', ...args]
    .map((arg) => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(' ').length;
  assert.ok(
    commandLineLength < 1_024,
    `agy command line is ${commandLineLength} chars; it must not grow with the prompt`,
  );

  assert.equal(typeof antigravity.encodeStdinPrompt, 'function');
  const frame = decodeAgyStdinFrame(antigravity.encodeStdinPrompt!(prompt)) as {
    event: string;
    message: { content: string };
  };
  assert.equal(frame.event, 'user');
  assert.equal(frame.message.content, prompt);
});

test('antigravity gates non-interactive permission bypass on the detected CLI capability', () => {
  agentCapabilities.delete('antigravity');
  assert.deepEqual(antigravity.helpArgs, ['--help']);
  assert.deepEqual(antigravity.capabilityFlags, {
    '--dangerously-skip-permissions': 'skipPermissions',
  });
  assert.deepEqual(antigravity.buildArgs('', [], [], {}), AGY_STREAM_JSON_ARGS);

  agentCapabilities.set('antigravity', { skipPermissions: true });
  try {
    assert.deepEqual(antigravity.buildArgs('', [], [], {}), [
      '--dangerously-skip-permissions',
      ...AGY_STREAM_JSON_ARGS,
    ]);
  } finally {
    agentCapabilities.delete('antigravity');
  }
});

test('antigravity keeps log argv order when permission bypass is unavailable', () => {
  agentCapabilities.set('antigravity', { skipPermissions: false });
  try {
    assert.deepEqual(
      antigravity.buildArgs('', [], [], {}, {
        agentLogFilePath: '/tmp/od-agy-test.log',
      }),
      ['--log-file', '/tmp/od-agy-test.log', ...AGY_STREAM_JSON_ARGS],
    );
  } finally {
    agentCapabilities.delete('antigravity');
  }
});

test('antigravity places permission bypass after log args', () => {
  agentCapabilities.set('antigravity', { skipPermissions: true });
  try {
    assert.deepEqual(
      antigravity.buildArgs('', [], [], {}, {
        agentLogFilePath: '/tmp/od-agy-test.log',
      }),
      [
        '--log-file',
        '/tmp/od-agy-test.log',
        '--dangerously-skip-permissions',
        ...AGY_STREAM_JSON_ARGS,
      ],
    );
  } finally {
    agentCapabilities.delete('antigravity');
  }
});

// `agy` reads `~/.gemini/antigravity-cli/settings.json` on every CLI
// startup — verified by capturing the `--log-file` line `Propagating
// selected model override to backend: label=…`. Routing OD's model
// picker through that file lets the user choose a model from Settings
// even though agy has no `--model` flag (upstream issue #35).
//
// Two behaviors must hold and are pinned here:
//
//   1. Picking "default" must NOT touch settings.json — respect the
//      label the user previously set inside agy's own TUI.
//   2. Picking a concrete label must write that exact string into the
//      `model` field while preserving every other key (e.g.
//      `trustedWorkspaces` that agy populates on first-run consent).
test('antigravity persists model selection to agy settings.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-antigravity-settings-'));
  try {
    const settingsPath = join(dir, 'settings.json');

    // 1. Pre-seed the file as agy would after onboarding: a model label
    //    plus a trustedWorkspaces array the user has already consented to.
    writeFileSync(
      settingsPath,
      JSON.stringify(
        {
          model: 'GPT-OSS 120B (Medium)',
          trustedWorkspaces: ['/tmp/od-project'],
        },
        null,
        2,
      ),
    );

    // 2. Write a new label and assert the model swap + trusted list intact.
    writeAntigravityModelSelection('Gemini 3.1 Pro (High)', settingsPath);
    const after = JSON.parse(readFileSync(settingsPath, 'utf8'));
    assert.equal(after.model, 'Gemini 3.1 Pro (High)');
    assert.deepEqual(after.trustedWorkspaces, ['/tmp/od-project']);

    // 3. When the file doesn't exist (fresh install before onboarding),
    //    we must create it rather than crash the spawn pipeline.
    const freshPath = join(dir, 'fresh', 'settings.json');
    writeAntigravityModelSelection('Claude Sonnet 4.6 (Thinking)', freshPath);
    assert.ok(existsSync(freshPath));
    assert.equal(
      JSON.parse(readFileSync(freshPath, 'utf8')).model,
      'Claude Sonnet 4.6 (Thinking)',
    );

    // 4. When the existing file is corrupt JSON, we must rewrite it from
    //    scratch instead of leaving agy with an unparseable settings file.
    const corruptPath = join(dir, 'corrupt-settings.json');
    writeFileSync(corruptPath, '{not valid json');
    writeAntigravityModelSelection('Gemini 3.5 Flash (Low)', corruptPath);
    const recovered = JSON.parse(readFileSync(corruptPath, 'utf8'));
    assert.equal(recovered.model, 'Gemini 3.5 Flash (Low)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// AMR routes model selection through ACP `session/set_model` and only
// accepts ids that survive the live `vela models` preflight, so a free
// text id silently fails at spawn. Same custom-model opt-out shape as
// antigravity — the declarative `supportsCustomModel: false` on the
// def is the single source of truth the settings UI consults, and the
// fallback "Custom" item should not appear in the model picker.
test('amr opts out of the Custom-model picker option', () => {
  const amr = AGENT_DEFS.find((a) => a.id === 'amr');
  assert.ok(amr, 'amr def must remain registered');
  assert.equal(amr.supportsCustomModel, false);
});

test('kiro fetchModels falls back to fallbackModels when detection fails', async () => {
  // fetchModels rejects when the binary doesn't exist; the daemon's
  // probe() catches this and uses fallbackModels instead.
  assert.ok(kiro.fetchModels, 'kiro must define fetchModels');
  const result = await kiro
    .fetchModels('/nonexistent/kiro-cli', {})
    .catch(() => null);

  assert.equal(result, null);
  assert.ok(Array.isArray(kiro.fallbackModels));
  const fallbackModel = kiro.fallbackModels[0];
  assert.ok(fallbackModel);
  assert.equal(fallbackModel.id, 'default');
});

test('aider args carry the non-TTY suppression flags, deliver the prompt via --message, and gate model behind an explicit selection', () => {
  // Argv-only delivery: aider does not accept `-` as a stdin sentinel for
  // either --message or --message-file, so the daemon must guard against
  // ENAMETOOLONG before spawn. Same pattern as deepseek.
  assert.equal(aider.promptViaStdin, undefined);
  assert.equal(aider.maxPromptArgBytes, 30_000);
  assert.equal(aider.streamFormat, 'plain');

  const baseArgs = aider.buildArgs('hello world', [], [], {}, { cwd: '/tmp/od-project' });
  assert.deepEqual(baseArgs, [
    '--yes-always',
    '--no-pretty',
    '--no-git',
    '--no-auto-commits',
    '--no-suggest-shell-commands',
    '--no-show-model-warnings',
    '--message',
    'hello world',
  ]);

  // The default sentinel is dropped so the user's aider config / env can
  // pick the model unconstrained — matches qwen/deepseek behavior.
  const defaultModelArgs = aider.buildArgs(
    'hi',
    [],
    [],
    { model: 'default' },
    { cwd: '/tmp/od-project' },
  );
  assert.equal(defaultModelArgs.includes('--model'), false);

  const withModel = aider.buildArgs(
    'edit foo.ts',
    [],
    [],
    { model: 'deepseek/deepseek-chat' },
    { cwd: '/tmp/od-project' },
  );
  assert.deepEqual(withModel, [
    '--yes-always',
    '--no-pretty',
    '--no-git',
    '--no-auto-commits',
    '--no-suggest-shell-commands',
    '--no-show-model-warnings',
    '--model',
    'deepseek/deepseek-chat',
    '--message',
    'edit foo.ts',
  ]);
});

test('kilo args use acp subcommand for json-rpc streaming', () => {
  const args = kilo.buildArgs('', [], [], {});

  assert.deepEqual(args, ['acp']);
  assert.equal(kilo.streamFormat, 'acp-json-rpc');
});

test('kimi args use ACP so composed prompts do not travel through argv', () => {
  const args = kimi.buildArgs('design a page', [], [], {});

  assert.deepEqual(args, ['acp']);
  assert.equal(args.includes('--yolo'), false);
  assert.equal(kimi.streamFormat, 'acp-json-rpc');
  assert.equal(kimi.eventParser, undefined);
  assert.equal(kimi.mcpDiscovery, 'mature-acp');
  assert.equal(kimi.externalMcpInjection, 'acp-merge');
  assert.equal(kimi.maxPromptArgBytes, undefined);
});

test('kimi args leave model selection to the ACP session', () => {
  const args = kimi.buildArgs('hello', [], [], { model: 'moonshot-v1-32k' });

  assert.deepEqual(args, ['acp']);
});

test('kilo fetchModels falls back to fallbackModels when detection fails', async () => {
  assert.ok(kilo.fetchModels, 'kilo must define fetchModels');
  const result = await kilo.fetchModels('/nonexistent/kilo', {}).catch(() => null);

  assert.equal(result, null);
  assert.ok(Array.isArray(kilo.fallbackModels));
  const fallbackModel = kilo.fallbackModels[0];
  assert.ok(fallbackModel);
  assert.equal(fallbackModel.id, 'default');
  assert.equal(kilo.fallbackModels.length, 1);
});

// ---- reasoning-effort clamp ------------------------------------------------
// Drives clampCodexReasoning through the public buildArgs surface so the
// helper stays non-exported. The wire-level `-c model_reasoning_effort="..."`
// flag is what the codex CLI (and ultimately OpenAI) actually sees.

test('codex buildArgs clamps reasoning effort per model', () => {
  const cases: Array<[string | undefined, string, string]> = [
    // [model, reasoning, expected wire-level effort]
    // gpt-5.5 family (and unknown / 'default' which we treat as 5.5):
    // minimal -> low, others pass through.
    [undefined, 'minimal', 'low'],
    ['default', 'minimal', 'low'],
    ['gpt-5.2', 'minimal', 'low'],
    ['gpt-5.3', 'minimal', 'low'],
    ['gpt-5.4', 'minimal', 'low'],
    ['gpt-5.5', 'minimal', 'low'],
    ['gpt-5.5', 'low', 'low'],
    ['gpt-5.5', 'medium', 'medium'],
    ['gpt-5.5', 'high', 'high'],
    ['vendor/gpt-5.5-foo', 'minimal', 'low'], // path-style id
    // gpt-5.1: xhigh isn't supported, others pass through.
    ['gpt-5.1', 'xhigh', 'high'],
    ['gpt-5.1', 'high', 'high'],
    // gpt-5.1-codex-mini: caps at medium / high only.
    ['gpt-5.1-codex-mini', 'minimal', 'medium'],
    ['gpt-5.1-codex-mini', 'low', 'medium'],
    ['gpt-5.1-codex-mini', 'medium', 'medium'],
    ['gpt-5.1-codex-mini', 'high', 'high'],
    ['gpt-5.1-codex-mini', 'xhigh', 'high'],
    // Unknown / future families: pass through; let the API surface its error
    // as the signal a new rule belongs in clampCodexReasoning.
    ['gpt-6', 'minimal', 'minimal'],
  ];
  for (const [model, reasoning, expected] of cases) {
    const args = codex.buildArgs(
      '',
      [],
      [],
      { ...(model === undefined ? {} : { model }), reasoning },
      { cwd: '/tmp/od-project' },
    );
    assert.ok(
      args.includes(`model_reasoning_effort="${expected}"`),
      `(model=${model ?? '<none>'}, reasoning=${reasoning}) → expected ${expected}; args=${JSON.stringify(args)}`,
    );
  }
});

test('codex buildArgs omits model_reasoning_effort when reasoning is "default"', () => {
  const args = codex.buildArgs(
    '',
    [],
    [],
    { reasoning: 'default' },
    { cwd: '/tmp/od-project' },
  );

  assert.equal(
    args.some(
      (a) => typeof a === 'string' && a.startsWith('model_reasoning_effort='),
    ),
    false,
  );
});

test('grok-build uses --prompt-file and never embeds the prompt in argv or stdin', () => {
  const prompt = 'summarize the current page layout';
  const promptFilePath = '/tmp/od-grok-prompt/prompt.md';
  const args = grokBuild.buildArgs(
    prompt,
    [],
    [],
    { model: 'grok-4.3', reasoning: 'high' },
    { cwd: '/tmp/od-project', promptFilePath },
  );

  assert.equal(grokBuild.promptViaFile, true);
  assert.equal(grokBuild.promptViaStdin, false);
  assert.deepEqual(args, [
    '--prompt-file',
    promptFilePath,
    '--no-plan',
    '--always-approve',
    '--model',
    'grok-4.3',
  ]);
  assert.equal(args.includes(prompt), false);
  assert.equal(args.includes('-'), false);
  assert.equal(args.includes('-p'), false);
  assert.equal(args.includes('--single'), false);
  assert.equal(args.filter((entry) => entry === '--prompt-file').length, 1);
});

test('grok-build disables plan mode and auto-approves headless tool calls (issue #5507)', () => {
  const promptFilePath = '/tmp/od-grok-prompt/prompt.md';
  const args = grokBuild.buildArgs('', [], [], { model: 'grok-build' }, { promptFilePath });

  assert.deepEqual(args.slice(2, 4), ['--no-plan', '--always-approve']);
});

test('grok-build omits effort for default/build models but keeps it for reasoning models', () => {
  const promptFilePath = '/tmp/od-grok-prompt/prompt.md';
  const defaultArgs = grokBuild.buildArgs('', [], [], { model: 'default', reasoning: 'high' }, { promptFilePath });
  assert.equal(defaultArgs.includes('--effort'), false);

  const buildArgs = grokBuild.buildArgs('', [], [], { model: 'grok-build', reasoning: 'high' }, { promptFilePath });
  assert.equal(buildArgs.includes('--effort'), false);

  const reasoningArgs = grokBuild.buildArgs('', [], [], { model: 'grok-4.20-reasoning', reasoning: 'high' }, { promptFilePath });
  assert.deepEqual(reasoningArgs, [
    '--prompt-file',
    promptFilePath,
    '--no-plan',
    '--always-approve',
    '--model',
    'grok-4.20-reasoning',
    '--effort',
    'high',
  ]);
});

test('grok-build requires a daemon-provided prompt file path', () => {
  assert.throws(
    () => grokBuild.buildArgs('hi', [], [], {}, { cwd: '/tmp/od-project' }),
    /promptFilePath/,
  );
});

test('claude flags promptViaStdin and never embeds the prompt in argv', () => {
  // Long composed prompts (system prompt + design system + skill body +
  // user message) routinely exceed Linux MAX_ARG_STRLEN (~128 KB) and the
  // Windows CreateProcess command-line cap (~32 KB direct, ~8 KB via .cmd
  // shim). The fix is to deliver the prompt on stdin instead of argv —
  // these assertions guard that contract.
  assert.equal(claude.promptViaStdin, true);

  const longPrompt = 'x'.repeat(200_000);
  const args = claude.buildArgs(
    longPrompt,
    [],
    [],
    {},
    { cwd: '/tmp/od-project' },
  );

  assert.ok(Array.isArray(args), 'claude.buildArgs must return argv');
  assert.equal(
    args.includes(longPrompt),
    false,
    'prompt must not appear in argv',
  );
  for (const arg of args) {
    assert.ok(
      typeof arg === 'string' && arg.length < 1000,
      `no argv entry should carry the prompt body (saw length ${arg.length})`,
    );
  }
  // `-p` (print mode) must still be present; without it claude drops into
  // an interactive REPL that the daemon has no TTY for.
  assert.ok(args.includes('-p'), 'claude argv must include -p');
});

test('claude enables native Child behavior frames when advertised without blocking older runtimes', () => {
  assert.equal(
    claude.buildArgs('', [], [], {}, {}).includes('--forward-subagent-text'),
    false,
  );
  assert.equal(
    claude.capabilityFlags?.['--forward-subagent-text'],
    'forwardSubagentText',
  );
  agentCapabilities.set('claude', { forwardSubagentText: true });
  try {
    assert.equal(claude.buildArgs('', [], [], {}, {
      observeNativeChildBehavior: true,
    }).includes('--forward-subagent-text'), true);
  } finally {
    agentCapabilities.delete('claude');
  }
  const argsWithoutForwardText = claude.buildArgs('', [], [], {}, {
    observeNativeChildBehavior: true,
  });
  assert.equal(argsWithoutForwardText.includes('--forward-subagent-text'), false);
  assert.ok(argsWithoutForwardText.includes('--output-format'));
  assert.ok(argsWithoutForwardText.includes('--permission-mode'));
});

// ---- Claude Code --add-dir capability (issue #430) -------------------------
// Skill seeds (`skills/<id>/assets/template.html`) and design-system specs
// (`design-systems/<id>/DESIGN.md`) live outside the project cwd. Without
// `--add-dir`, Claude Code's directory access policy blocks reads on any
// path outside the working directory. Bug was that we probed global `claude
// --help` for `--add-dir` but that flag only appears in `claude -p --help`.

test('claude buildArgs passes --add-dir when dirs are supplied (issue #430, probing-failed baseline)', () => {
  // This is the default state before any capability probe runs: agentCapabilities
  // has no entry -> buildArgs gets `caps = {}` -> caps.addDir is undefined ->
  // undefined !== false -> true. This is also the "probing threw" case: timeout,
  // binary not found, non-zero exit code from --help. Dirs are always passed
  // unless capability probing explicitly detected --help and found no --add-dir.
  const args = claude.buildArgs(
    '',
    [],
    ['/repo/skills', '/repo/design-systems'],
    {},
  );

  const addDirIndex = args.indexOf('--add-dir');
  assert.ok(addDirIndex >= 0, '--add-dir must be present by default (safe baseline)');
  assert.equal(args[addDirIndex + 1], '/repo/skills');
  assert.equal(args[addDirIndex + 2], '/repo/design-systems');
  // Check flag ordering: --add-dir comes before --permission-mode
  const permModeIndex = args.indexOf('--permission-mode');
  assert.ok(
    addDirIndex < permModeIndex,
    `--add-dir (index ${addDirIndex}) should appear before --permission-mode (index ${permModeIndex})`,
  );
});

test('claude buildArgs drops empty / null dirs but keeps valid ones (issue #430 edge case)', () => {
  const args = claude.buildArgs('', [], ['', null, '/repo/skills', undefined] as unknown as string[], {});

  const addDirIndex = args.indexOf('--add-dir');
  assert.ok(addDirIndex >= 0, '--add-dir should survive filter');
  // Only the one valid path survives after --add-dir.
  assert.equal(args[addDirIndex + 1], '/repo/skills');
  // Should NOT have multiple --add-dir flags (one flag, N arguments).
  assert.equal(args.filter((a) => a === '--add-dir').length, 1);
  // Should NOT have null / undefined / '' sneaking into argv.
  assert.equal(args.includes(''), false);
  assert.equal(args.includes(null as unknown as string), false);
  assert.equal(args.includes(undefined as unknown as string), false);
});

test('claude helpArgs probes the -p subcommand where --add-dir lives (issue #430 root cause)', () => {
  assert.deepEqual(
    claude.helpArgs,
    ['-p', '--help'],
    `claude.helpArgs must be ['-p', '--help'], not just ['--help'], because --add-dir lives under the -p subcommand. Probing global help never finds it! Got: ${JSON.stringify(claude.helpArgs)}`,
  );
});

// server.ts:4615 branches on `def.promptInputFormat` to decide how to write
// the composed prompt to a stdin-fed child: 'stream-json' writes one JSONL
// `user` message and keeps stdin open, anything else writes the raw prompt
// and ends stdin. Because server.ts opens with `// @ts-nocheck`, a typo on
// that property (e.g. an undefined `runtimeAdapter.promptInputFormat()`)
// passes typecheck but throws `ReferenceError` at runtime for every chat
// run that goes through the stdin-write path — i.e. every agent below.
// Pin the field shape so a future regression of that contract fails here
// instead of in production.
test('promptInputFormat is a string property (or undefined) on every promptViaStdin agent', () => {
  const stdinAgents = [
    { name: 'claude', def: claude, expected: 'stream-json' },
    { name: 'codex', def: codex, expected: undefined },
    { name: 'copilot', def: copilot, expected: undefined },
    { name: 'cursor-agent', def: cursorAgent, expected: undefined },
    { name: 'opencode', def: opencode, expected: undefined },
    { name: 'pi', def: pi, expected: undefined },
    { name: 'qoder', def: qoder, expected: undefined },
  ];
  for (const { name, def, expected } of stdinAgents) {
    assert.equal(
      def.promptViaStdin,
      true,
      `${name} must keep promptViaStdin: true`,
    );
    assert.equal(
      typeof def.promptInputFormat,
      typeof expected,
      `${name}.promptInputFormat must be a ${typeof expected}, not a function — server.ts reads it as a property, not a method call`,
    );
    assert.equal(
      def.promptInputFormat,
      expected,
      `${name}.promptInputFormat must equal ${JSON.stringify(expected)}`,
    );
  }
});
