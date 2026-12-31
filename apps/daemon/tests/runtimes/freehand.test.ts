import { beforeEach, expect, test, vi } from 'vitest';
import { freehandAgentDef } from '../../src/runtimes/defs/freehand.js';
import { execAgentFile } from '../../src/runtimes/defs/shared.js';

vi.mock('../../src/runtimes/defs/shared.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/runtimes/defs/shared.js')>(),
  execAgentFile: vi.fn(),
}));

const exec = vi.mocked(execAgentFile);

beforeEach(() => exec.mockReset());

test('Freehand discovers current and OpenAI Responses models with distinct launch routes', async () => {
  exec.mockResolvedValueOnce({ stdout: 'qwen4-35b-a3b  (Local Qwen)\ninvalid model line\n', stderr: '' });
  exec.mockResolvedValueOnce({ stdout: 'gpt-6.2-sol\ngpt-6.2-sol\n', stderr: '' });

  expect(await freehandAgentDef.fetchModels('freehand', {})).toEqual([
    { id: 'default', label: 'Default (CLI config)' },
    { id: 'qwen4-35b-a3b', label: 'Local Qwen' },
    { id: 'openai-responses:gpt-6.2-sol', label: 'gpt-6.2-sol (OpenAI Responses)' },
  ]);
  expect(freehandAgentDef.buildArgs('', [], [], { model: 'qwen4-35b-a3b' })).toEqual([
    '--model=qwen4-35b-a3b', 'acp',
  ]);
  expect(freehandAgentDef.buildArgs('', [], [], { model: 'openai-responses:gpt-6.2-sol' })).toEqual([
    '--provider', 'openai-responses', '--model=gpt-6.2-sol', 'acp',
  ]);
  expect(freehandAgentDef.buildArgs('', [], [], { model: 'default' })).toEqual(['acp']);
});

test('Freehand keeps the default and local models when OpenAI discovery fails', async () => {
  exec.mockResolvedValueOnce({ stdout: 'qwen4-35b-a3b\n', stderr: '' });
  exec.mockRejectedValueOnce(new Error('No OpenAI credentials'));

  expect((await freehandAgentDef.fetchModels('freehand', {})).map(({ id }) => id)).toEqual([
    'default', 'qwen4-35b-a3b',
  ]);
});

test('the optional latest GPT filter preserves local models and keeps the newest version of each family', async () => {
  exec.mockResolvedValueOnce({ stdout: 'qwen4-35b-a3b\n', stderr: '' });
  exec.mockResolvedValueOnce({
    stdout: 'gpt-6.2-sol\ngpt-6.2-astra\ngpt-6.1-terra\ngpt-6-luna\ngpt-5.6-luna\n',
    stderr: '',
  });

  const models = await freehandAgentDef.fetchModels('freehand', { OD_FREEHAND_LATEST_GPT_ONLY: '1' });
  expect(models.map(({ id }) => id)).toEqual([
    'default', 'qwen4-35b-a3b', 'openai-responses:gpt-6.2-sol', 'openai-responses:gpt-6.2-astra',
    'openai-responses:gpt-6.1-terra', 'openai-responses:gpt-6-luna',
  ]);
});
