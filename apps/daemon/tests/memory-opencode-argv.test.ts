import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { writeAppConfig } from '../src/app-config.js';
import { agentCapabilities } from '../src/runtimes/capabilities.js';
import { extractWithLLM } from '../src/memory-llm.js';
import { writeMemoryConfig } from '../src/memory.js';
import { __resetExtractionsForTests } from '../src/memory-extractions.js';

describe('memory-llm OpenCode memory extraction argv', () => {
  let root: string;
  let dataDir: string;
  let projectRoot: string;
  let previousCapabilities: ReturnType<typeof agentCapabilities.get>;

  beforeEach(async () => {
    root = await fsp.mkdtemp(path.join(os.tmpdir(), 'od-memory-opencode-'));
    dataDir = path.join(root, 'data');
    projectRoot = path.join(root, 'project');
    await fsp.mkdir(projectRoot, { recursive: true });
    await writeMemoryConfig(dataDir, { chatExtractionEnabled: true });
    __resetExtractionsForTests();
    previousCapabilities = agentCapabilities.get('opencode');
    agentCapabilities.delete('opencode');
  });

  afterEach(async () => {
    if (previousCapabilities === undefined) agentCapabilities.delete('opencode');
    else agentCapabilities.set('opencode', previousCapabilities);
    await fsp.rm(root, { recursive: true, force: true });
  });

  async function writeFakeOpenCode(helpLines: string[], argvFile: string): Promise<string> {
    const bin = path.join(root, 'opencode');
    const script = `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--help')) {
${helpLines.map((line) => `  console.error(${JSON.stringify(line)});`).join('\n')}
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(args));
process.stdin.resume();
let stdin = '';
process.stdin.on('data', (chunk) => { stdin += chunk; });
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'text', part: { text: '{"entries":[]}' } }));
});
`;
    await fsp.writeFile(bin, `#!/usr/bin/env node\n${script}`);
    await fsp.chmod(bin, 0o755);
    await writeAppConfig(dataDir, {
      agentCliEnv: { opencode: { OPENCODE_BIN: bin } },
    });
    return bin;
  }

  it('probes OpenCode capabilities and sends advertised flags during memory extraction', async () => {
    const argvFile = path.join(root, 'argv-v1.json');
    await writeFakeOpenCode([
      'Usage: opencode run [options]',
      '  --dir <path>',
      '  --pure',
      '  --variant <name>',
      '  --dangerously-skip-permissions',
    ], argvFile);

    await extractWithLLM(
      dataDir,
      { userMessage: 'Remember that I prefer compact layouts.', assistantMessage: 'Noted.' },
      { projectRoot, chatAgentId: 'opencode' },
    );

    const argv = JSON.parse(await fsp.readFile(argvFile, 'utf8')) as string[];
    expect(argv.slice(0, 3)).toEqual(['run', '--format', 'json']);
    expect(argv).toContain('--dangerously-skip-permissions');
    expect(argv).toContain('--dir');
    expect(argv[argv.indexOf('--dir') + 1]).toBe(projectRoot);
    expect(argv).not.toContain('--variant');
  });

  it('omits --dir during memory extraction when the installed CLI does not advertise it (OpenCode 2)', async () => {
    const argvFile = path.join(root, 'argv-v2.json');
    await writeFakeOpenCode([
      'Usage: opencode run [options]',
      '  --format <mode>',
      '  --title <title>',
    ], argvFile);

    await extractWithLLM(
      dataDir,
      { userMessage: 'Remember that I prefer compact layouts.', assistantMessage: 'Noted.' },
      { projectRoot, chatAgentId: 'opencode' },
    );

    const argv = JSON.parse(await fsp.readFile(argvFile, 'utf8')) as string[];
    expect(argv).toEqual(['run', '--format', 'json']);
  });
});
