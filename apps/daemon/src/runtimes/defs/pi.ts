import { DEFAULT_MODEL_OPTION, execAgentFile, parsePiModels } from './shared.js';
import type { RuntimeAgentDef } from '../types.js';

export const piAgentDef = {
    id: 'pi',
    name: 'Pi',
    bin: 'pi',
    versionArgs: ['--version'],
    // On Windows, pi cold-starts in ~5s solo and 11–15s+ under parallel agent
    // detection load (Windows Defender scans its 593-file node_modules tree on
    // every spawn). The default 3s version-probe timeout is too tight; raise it
    // so detection doesn't silently abort before reaching fetchModels.
    versionProbeTimeoutMs: 15_000,
    // `pi --list-models` prints its TSV table to stdout.
    fetchModels: async (resolvedBin, env) => {
      try {
        const { stdout } = await execAgentFile(resolvedBin, ['--list-models'], {
          env,
          timeout: 60_000, // Windows: 20s exceeded under parallel detection load
          maxBuffer: 8 * 1024 * 1024,
        });
        const parsed = parsePiModels(stdout);
        if (!parsed || parsed.length === 0) return null;
        return parsed;
      } catch {
        return null;
      }
    },
    // Fallback models — the most commonly used providers/models when
    // `pi --list-models` fails or times out. Provider-native ids only, taken
    // from pi 1.9.0's bundled catalog (`anthropic`/`google` models appear in
    // `--list-models` only once that provider has a login). Since 1.9.0 pi
    // ranks `--model` fuzzy matches and takes the lowest-ranked hit, so an id
    // that no longer exists silently resolves to a *different* model instead
    // of failing — keep these exact and re-verify them on each pi release.
    fallbackModels: [
      DEFAULT_MODEL_OPTION,
      {
        id: 'anthropic/claude-sonnet-5',
        label: 'Claude Sonnet 5 (anthropic)',
      },
      { id: 'anthropic/claude-opus-5', label: 'Claude Opus 5 (anthropic)' },
      { id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol (openai)' },
      { id: 'google/gemini-pro-latest', label: 'Gemini Pro (google)' },
      { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro (deepseek)' },
    ],
    // Thinking level presets mapped to pi's --thinking flag. Must stay in
    // lockstep with pi's VALID_THINKING_LEVELS (off … xhigh, max since pi
    // 1.7.0 and unchanged through 1.9.0); pi clamps the level to the
    // model's capabilities upstream.
    reasoningOptions: [
      { id: 'default', label: 'Default' },
      { id: 'off', label: 'Off' },
      { id: 'minimal', label: 'Minimal' },
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Medium' },
      { id: 'high', label: 'High' },
      { id: 'xhigh', label: 'XHigh' },
      { id: 'max', label: 'Max' },
    ],
    // pi's RPC mode drives the entire conversation over stdio JSON-RPC.
    // The daemon sends a `prompt` command and pi streams back typed events.
    // No prompt in argv — avoids ENAMETOOLONG and keeps the protocol clean.
    buildArgs: (
      _prompt,
      _imagePaths,
      _extraAllowedDirs = [],
      options = {},
      runtimeContext = {},
    ) => {
      const args = ['--mode', 'rpc'];
      if (options.model && options.model !== 'default') {
        // pi --model accepts patterns ("sonnet", "anthropic/claude-sonnet-4-5",
        // "openai/gpt-5:high") so we pass the value through as-is.
        args.push('--model', options.model);
      }
      if (options.reasoning && options.reasoning !== 'default') {
        args.push('--thinking', options.reasoning);
      }
      // Pi has no directory-authorization flag. Resource paths are supplied
      // in the composed RPC prompt; --append-system-prompt expects text or a
      // file, so passing resource directories there causes EISDIR warnings.
      return args;
    },
    // Prompt is sent via RPC `prompt` command on stdin, not as a CLI arg.
    promptViaStdin: true,
    streamFormat: 'pi-rpc',
    // pi's RPC `prompt` command supports an `images` field for multimodal
    // input (base64-encoded). The daemon attaches image paths to the
    // session so attachPiRpcSession can read and forward them.
    supportsImagePaths: true,
} satisfies RuntimeAgentDef;
