import { describe, expect, it } from 'vitest';
import {
  CONTEXT_BUDGET_DEFAULT_WINDOW_TOKENS,
  CONTEXT_BUDGET_LARGE_FAMILY_WINDOW_TOKENS,
  CONTEXT_BUDGET_MAX_SERIALIZED_BYTES,
  computeContextBackoffBudgetTokens,
  computeEffectiveContextBudgetTokens,
  enforceDaemonTranscriptContextBudget,
  enforceMessageHistoryContextBudget,
  enforceOdNextHistoryContextBudget,
  estimatePromptTokens,
  formatContextPromptTooLargeMessage,
  measurePromptForContextBudget,
  resolveContextWindowTokens,
  splitDaemonTranscriptForOdNext,
  utf8ByteLength,
} from '../src/prompts/context-budget.js';

describe('context-budget pure helpers', () => {
  it('computes exact UTF-8 byte lengths including CJK and surrogate-pair emoji', () => {
    const sample = 'Hello 世界 🚀 café';
    expect(utf8ByteLength(sample)).toBe(Buffer.byteLength(sample, 'utf8'));
    expect(estimatePromptTokens(sample)).toBe(Math.ceil(Buffer.byteLength(sample, 'utf8') / 3));
  });

  it('resolves known metadata window and conservative unknown defaults', () => {
    expect(
      resolveContextWindowTokens({
        model: 'custom-model',
        metadataContextWindowTokens: 64_000,
      }),
    ).toEqual({ windowTokens: 64_000, source: 'model_metadata' });

    expect(resolveContextWindowTokens({ model: 'claude-sonnet-4-5' })).toEqual({
      windowTokens: CONTEXT_BUDGET_LARGE_FAMILY_WINDOW_TOKENS,
      source: 'default',
    });
    expect(resolveContextWindowTokens({ model: 'gemini-2.5-pro' })).toEqual({
      windowTokens: CONTEXT_BUDGET_LARGE_FAMILY_WINDOW_TOKENS,
      source: 'default',
    });
    expect(resolveContextWindowTokens({ model: 'gpt-5-unknown', agentId: 'byok-opencode' })).toEqual({
      windowTokens: CONTEXT_BUDGET_DEFAULT_WINDOW_TOKENS,
      source: 'default',
    });
  });

  it('applies min(floor(window * 0.75), window - 8192) and optional backoff override', () => {
    expect(computeEffectiveContextBudgetTokens(128_000)).toBe(96_000);
    expect(computeEffectiveContextBudgetTokens(200_000)).toBe(150_000);
    expect(computeEffectiveContextBudgetTokens(16_384)).toBe(8_192);
    expect(computeEffectiveContextBudgetTokens(128_000, 40_000)).toBe(40_000);
    expect(computeEffectiveContextBudgetTokens(128_000, 500_000)).toBe(96_000);

    expect(computeContextBackoffBudgetTokens(100_000)).toBe(70_000);
    expect(computeContextBackoffBudgetTokens(10_000)).toBe(16_000);
  });
});

describe('enforceMessageHistoryContextBudget', () => {
  it('passes through untouched when within budget', () => {
    const messages = [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there!' },
      { role: 'user', content: 'Build a button' },
    ];
    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'You are a helpful assistant.',
      messages,
      metadataContextWindowTokens: 32_000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('pass');
    expect(result.compacted).toBe(false);
    expect(result.messages).toEqual(messages);
  });

  it('level 1: truncates bulky historical tool/code output before folding turns', () => {
    const hugeCodeBlock = `\`\`\`json\n${'x'.repeat(24_000)}\n\`\`\``;
    const messages = [
      { role: 'user', content: 'Run check' },
      { role: 'assistant', content: `Result:\n${hugeCodeBlock}` },
      { role: 'user', content: 'Now polish the header' },
    ];
    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'System prompt.',
      messages,
      metadataContextWindowTokens: 12_000, // budget = 3808 tokens
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('compacted');
    expect(result.compacted).toBe(true);
    expect(result.foldedTurnCount).toBe(0);
    expect(result.truncatedToolBlockCount).toBeGreaterThan(0);
    expect(String(result.messages[1]!.content)).toContain('truncated historical output');
    expect(result.messages[2]!.content).toBe('Now polish the header');
  });

  it('level 2: preserves system prompt, current input, and recent 4 full turns while folding older turns', () => {
    const messages: Array<{ role: string; content: string }> = [];
    for (let turn = 1; turn <= 8; turn += 1) {
      messages.push({ role: 'user', content: `User turn ${turn}: ${'u'.repeat(1800)}` });
      messages.push({ role: 'assistant', content: `Assistant turn ${turn}: ${'a'.repeat(1800)}` });
    }
    messages.push({ role: 'user', content: 'Final current prompt' });

    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'System instructions.',
      messages,
      // 4 recent turns = 8 * ~1820 bytes ≈ 14.5 KB ≈ 4850 tokens. Budget ~6500 tokens fits 4 recent + 4 folded.
      metadataContextWindowTokens: 15_000, // budget = 15000 - 8192 = 6808 tokens
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('compacted');
    expect(result.foldedTurnCount).toBe(4);
    expect(String(result.messages[0]!.content)).toContain('[Earlier user turn omitted:');
    expect(String(result.messages[7]!.content)).toContain('[Earlier assistant turn omitted:');
    // Recent 4 turns (turns 5..8 -> indices 8..15) stay full
    expect(String(result.messages[8]!.content)).toContain('User turn 5:');
    expect(String(result.messages[15]!.content)).toContain('Assistant turn 8:');
    // Current user input stays verbatim
    expect(result.messages[16]!.content).toBe('Final current prompt');
  });

  it('level 3: progressively folds recent turns when 4 recent turns still exceed budget', () => {
    const messages: Array<{ role: string; content: string }> = [];
    for (let turn = 1; turn <= 5; turn += 1) {
      messages.push({ role: 'user', content: `User ${turn} ${'u'.repeat(3000)}` });
      messages.push({ role: 'assistant', content: `Assistant ${turn} ${'a'.repeat(3000)}` });
    }
    messages.push({ role: 'user', content: 'Current turn short' });

    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'Sys',
      messages,
      // Budget = 10_500 - 8_192 = 2_308 tokens (~6,900 bytes). Only 1 recent turn fits.
      metadataContextWindowTokens: 10_500,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('compacted');
    expect(result.foldedTurnCount).toBeGreaterThan(1);
    expect(result.estimatedTokensAfter).toBeLessThanOrEqual(result.budgetTokens);
    expect(result.messages[result.messages.length - 1]!.content).toBe('Current turn short');
  });

  it('level 4: rejects with AGENT_PROMPT_TOO_LARGE without truncating oversized current input', () => {
    const hugeCurrentInput = 'L'.repeat(60_000);
    const messages = [
      { role: 'user', content: 'Earlier short turn' },
      { role: 'assistant', content: 'Earlier short reply' },
      { role: 'user', content: hugeCurrentInput },
    ];
    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'System instructions.',
      messages,
      metadataContextWindowTokens: 16_000, // budget = 7808 tokens (~23.4 KB)
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.action).toBe('rejected_prompt_too_large');
    expect(result.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');
    expect(result.retryable).toBe(false);
  });

  it('strips historical base64 images when request exceeds the 4 MiB serialized byte ceiling', () => {
    const hugeBase64 = 'A'.repeat(CONTEXT_BUDGET_MAX_SERIALIZED_BYTES + 10_000);
    const messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Here is an old screenshot' },
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/png', data: hugeBase64 },
          },
        ],
      },
      { role: 'assistant', content: 'Looks good.' },
      { role: 'user', content: 'Now change the color to blue.' },
    ];
    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'System',
      messages,
      metadataContextWindowTokens: 2_000_000, // high token window so byte cap triggers
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('compacted');
    expect(result.estimatedBytesAfter).toBeLessThanOrEqual(CONTEXT_BUDGET_MAX_SERIALIZED_BYTES);
    expect(result.truncatedToolBlockCount).toBeGreaterThan(0);
    expect(result.messages[2]!.content).toBe('Now change the color to blue.');
  });

  it('never splits UTF-16 surrogate pairs when truncating or folding emoji-heavy history', () => {
    const emojiWall = '🚀'.repeat(3_000);
    const messages = [
      { role: 'user', content: emojiWall },
      { role: 'assistant', content: emojiWall },
      { role: 'user', content: 'Keep working' },
    ];
    const result = enforceMessageHistoryContextBudget({
      systemPrompt: 'Sys',
      messages,
      metadataContextWindowTokens: 10_000, // budget = 1808 tokens
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const msg of result.messages) {
      const str = String(msg.content);
      // encodeURIComponent throws URIError on any lone UTF-16 surrogate.
      expect(() => encodeURIComponent(str)).not.toThrow();
    }
  });
});

describe('enforceDaemonTranscriptContextBudget', () => {
  it('passes through a native resume turn when storedInputTokens + current turn fits', () => {
    const result = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript: '## user\nTurn 1\n\n## assistant\nReply 1\n\n## user\nTurn 2',
      currentPrompt: 'Turn 2',
      isResuming: true,
      storedInputTokens: 20_000,
      metadataContextWindowTokens: 128_000, // budget = 96_000
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('pass');
    expect(result.resetNativeSession).toBe(false);
    expect(result.compacted).toBe(false);
  });

  it('resets native session and compacts transcript when storedInputTokens + current turn exceeds budget', () => {
    const parts: string[] = [];
    for (let i = 1; i <= 7; i += 1) {
      parts.push(`## user\nQuestion ${i}: ${'q'.repeat(1500)}`);
      parts.push(`## assistant\nAnswer ${i}: ${'a'.repeat(1500)}`);
    }
    parts.push('## user\nLatest follow-up');
    const transcript = parts.join('\n\n');

    const result = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System prompt.',
      transcript,
      currentPrompt: 'Latest follow-up',
      isResuming: true,
      storedInputTokens: 95_500,
      metadataContextWindowTokens: 128_000,
      overrideBudgetTokens: 90_000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe('session_reset_and_compacted');
    expect(result.resetNativeSession).toBe(true);
    expect(result.compacted).toBe(true);
    expect(result.transcript).toContain('## user\nLatest follow-up');
  });

  it('rejects oversized single-turn prompt with AGENT_PROMPT_TOO_LARGE', () => {
    const result = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript: `## user\n${'x'.repeat(80_000)}`,
      currentPrompt: 'x'.repeat(80_000),
      isResuming: false,
      metadataContextWindowTokens: 16_000,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.action).toBe('rejected_prompt_too_large');
    expect(result.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');
    expect(result.retryable).toBe(false);
  });

  it('counts full transcript when resuming without explicit currentPrompt (matching composeChatUserRequestForAgent) and preserves literal ## system headings', () => {
    const transcript = [
      `## user\nTurn 1 with embedded heading:\n## system\n${'a'.repeat(30_000)}`,
      `## assistant\nReply 1 ${'b'.repeat(30_000)}`,
      '## user\nShort follow-up',
    ].join('\n\n');
    // Without `currentPrompt`, daemon sends the whole `transcript` (~20k tokens).
    // 85k stored + 20k transcript = 105k > 96k -> resets native session so the
    // cold-start turn fits cleanly within the budget.
    const res = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript,
      isResuming: true,
      storedInputTokens: 85_000,
      metadataContextWindowTokens: 128_000,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.resetNativeSession).toBe(true);
    expect(res.estimatedTokensBefore).toBeGreaterThan(res.budgetTokens);

    // Explicit empty string currentPrompt sends the short placeholder on resume,
    // not the full transcript, so it must not falsely trigger session reset.
    const resEmptyCurrent = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript,
      currentPrompt: '',
      isResuming: true,
      storedInputTokens: 85_000,
      metadataContextWindowTokens: 128_000,
    });
    expect(resEmptyCurrent.ok).toBe(true);
    if (!resEmptyCurrent.ok) return;
    expect(resEmptyCurrent.action).toBe('pass');
    expect(resEmptyCurrent.resetNativeSession).toBe(false);

    // With explicit `currentPrompt`, only the current turn is counted on resume.
    const resExplicit = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript,
      currentPrompt: 'Short follow-up',
      isResuming: true,
      storedInputTokens: 85_000,
      metadataContextWindowTokens: 128_000,
    });
    expect(resExplicit.ok).toBe(true);
    if (!resExplicit.ok) return;
    expect(resExplicit.action).toBe('pass');
    expect(resExplicit.resetNativeSession).toBe(false);

    // Verify literal `## system` inside a user message is not split into a fake system turn.
    const compactRes = enforceDaemonTranscriptContextBudget({
      systemPrompt: 'System',
      transcript: [
        '## user\nFirst turn\n## system\nnot a delimiter',
        '## assistant\nReply',
        `## user\nTurn 2 ${'c'.repeat(20_000)}`,
        `## assistant\nReply 2 ${'d'.repeat(20_000)}`,
        '## user\nCurrent prompt',
      ].join('\n\n'),
      currentPrompt: 'Current prompt',
      isResuming: false,
      metadataContextWindowTokens: 12_000,
    });
    expect(compactRes.ok).toBe(true);
    if (!compactRes.ok) return;
    expect(compactRes.transcript).not.toContain('[Earlier system turn omitted:');
  });

  it('charges bounded image token estimates for Anthropic base64 and OpenAI image_url blocks instead of raw base64 length', () => {
    const base64Image = 'A'.repeat(680_000); // ~500 KB image encoded as base64
    const anthropicResult = enforceMessageHistoryContextBudget({
      systemPrompt: 'You are a design assistant.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Inspect this screenshot' },
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: 'image/png',
                data: base64Image,
              },
            },
          ],
        },
      ],
      model: 'claude-sonnet-4-5',
      agentId: 'claude',
    });
    expect(anthropicResult.ok).toBe(true);
    if (!anthropicResult.ok) return;
    expect(anthropicResult.action).toBe('pass');
    expect(anthropicResult.estimatedTokensAfter).toBeLessThan(5_000);
    expect(anthropicResult.estimatedBytesAfter).toBeGreaterThan(680_000);

    const openaiResult = enforceMessageHistoryContextBudget({
      systemPrompt: 'You are a design assistant.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Review this mockup' },
            {
              type: 'image_url',
              image_url: { url: `data:image/png;base64,${base64Image}` },
            },
          ],
        },
      ],
      model: 'gpt-4o',
    });
    expect(openaiResult.ok).toBe(true);
    if (!openaiResult.ok) return;
    expect(openaiResult.action).toBe('pass');
    expect(openaiResult.estimatedTokensAfter).toBeLessThan(5_000);

    // Non-image data URIs (e.g. inline base64 PDF) must NOT get the 1,600-token
    // image discount and should still be rejected when exceeding the budget.
    const pdfResult = enforceMessageHistoryContextBudget({
      systemPrompt: 'You are a design assistant.',
      messages: [
        {
          role: 'user',
          content: `data:application/pdf;base64,${'B'.repeat(400_000)}`,
        },
      ],
      model: 'gpt-4o',
    });
    expect(pdfResult.ok).toBe(false);
    if (!pdfResult.ok) {
      expect(pdfResult.action).toBe('rejected_prompt_too_large');
    }

    // Historical `image_url` and `input_image` blocks fold cleanly in Level 1
    // when multi-turn byte size exceeds the 4 MiB ceiling (not raw JSON base64).
    const bigImg = 'C'.repeat(2_200_000);
    const multiImageResult = enforceMessageHistoryContextBudget({
      systemPrompt: 'System',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'First screenshot' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${bigImg}` } },
          ],
        },
        { role: 'assistant', content: 'Noted.' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Second screenshot' },
            { type: 'input_image', image_url: `data:image/png;base64,${bigImg}` },
          ],
        },
        { role: 'assistant', content: 'Noted.' },
        { role: 'user', content: 'Finalize the layout' },
      ],
      model: 'claude-sonnet-4-5',
    });
    expect(multiImageResult.ok).toBe(true);
    if (!multiImageResult.ok) return;
    expect(multiImageResult.compacted).toBe(true);
    const serialized = JSON.stringify(multiImageResult.messages);
    expect(serialized).toContain('[historical image omitted to fit context budget]');
    expect(serialized).not.toContain('truncated historical block');
  });

  it('resolves 200k default context window for cursor-agent, antigravity, and claude family aliases', () => {
    expect(resolveContextWindowTokens({ agentId: 'cursor-agent', model: 'default' }).windowTokens).toBe(200_000);
    expect(resolveContextWindowTokens({ agentId: 'antigravity', model: 'default' }).windowTokens).toBe(200_000);
    expect(resolveContextWindowTokens({ model: 'sonnet-4' }).windowTokens).toBe(200_000);
  });

  it('O2: reports MiB payload limit instead of contradictory token count when 4 MiB byte ceiling triggers', () => {
    const hugeImageBase64 = 'A'.repeat(4_600_000); // > 4 MiB raw bytes, only 1,600 vision tokens
    const res = enforceMessageHistoryContextBudget({
      systemPrompt: 'System',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Check this huge image' },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: hugeImageBase64 },
            },
          ],
        },
      ],
      model: 'gpt-4o',
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.estimatedTokensAfter).toBeLessThan(res.budgetTokens);
    expect(res.estimatedBytesAfter).toBeGreaterThan(CONTEXT_BUDGET_MAX_SERIALIZED_BYTES);
    expect(res.message).toContain('MiB');
    expect(res.message).not.toContain('estimated tokens');
    expect(res.message).not.toContain('tokens)');

    const directMsg = formatContextPromptTooLargeMessage({
      estimatedTokens: 1_625,
      budgetTokens: 96_000,
      estimatedBytes: 4_500_000,
      maxBytes: CONTEXT_BUDGET_MAX_SERIALIZED_BYTES,
    });
    expect(directMsg).toContain('4.30 MiB');
    expect(directMsg).toContain('4 MiB');

    // Barely over 4 MiB (4,194,305 = 4 MiB + 1 byte) must round up to 4.01 MiB, never 4.00 MiB.
    const barelyOver4MiB = formatContextPromptTooLargeMessage({
      estimatedTokens: 1_625,
      budgetTokens: 96_000,
      estimatedBytes: CONTEXT_BUDGET_MAX_SERIALIZED_BYTES + 1,
      maxBytes: CONTEXT_BUDGET_MAX_SERIALIZED_BYTES,
    });
    expect(barelyOver4MiB).toContain('4.01 MiB');
    expect(barelyOver4MiB).toContain('4 MiB');
    expect(barelyOver4MiB).not.toContain('4.00 MiB');

    // Sub-1 MiB ceiling barely exceeded also renders strictly above the limit.
    const barelyOverSubMiB = formatContextPromptTooLargeMessage({
      estimatedTokens: 100,
      budgetTokens: 96_000,
      estimatedBytes: 500_001,
      maxBytes: 500_000,
    });
    expect(barelyOverSubMiB).toContain('0.49 MiB');
    expect(barelyOverSubMiB).toContain('0.48 MiB');
  });

  it('O1: prevents 16k backoff from permanently deadlocking a conversation whose fixed system/OD Next prompt is 26k', () => {
    const fixedBundle = 'S'.repeat(78_000); // ~26,000 tokens
    const odNextRes = enforceOdNextHistoryContextBudget({
      fixedBundleText: fixedBundle,
      priorTranscript: 'Historical task context.\n\nuser: Old turn\n\nassistant: Old reply',
      model: 'claude-sonnet-4-5',
      agentId: 'claude',
      overrideBudgetTokens: 16_000, // 16k backoff < 26k fixed bundle, but 26k << 150k baseBudget
    });
    expect(odNextRes.ok).toBe(true);
    if (!odNextRes.ok) return;
    expect(odNextRes.compacted).toBe(true);
    expect(odNextRes.priorTranscript).toBe('');
    expect(odNextRes.estimatedTokensAfter).toBeLessThanOrEqual(150_000);

    const msgRes = enforceMessageHistoryContextBudget({
      systemPrompt: fixedBundle,
      messages: [
        { role: 'user', content: 'Old turn' },
        { role: 'assistant', content: 'Old reply' },
        { role: 'user', content: 'Short follow-up' },
      ],
      model: 'claude-sonnet-4-5',
      overrideBudgetTokens: 16_000,
    });
    expect(msgRes.ok).toBe(true);
    if (!msgRes.ok) return;
    expect(msgRes.compacted).toBe(true);
    expect(msgRes.messages).toHaveLength(1);
    expect(msgRes.messages[0]?.content).toBe('Short follow-up');
  });

  it('F1: compacts OD Next strategyHandoffTranscript (user:/assistant:) history with 4-level compaction and rejects oversized fixed bundles', () => {
    const fixedBundle = 'F'.repeat(78_000); // ~26k tokens fixed OD Next head + current prompt
    const turns: string[] = [
      'Historical task context. Use current instructions.',
      'Original user request:\nBuild a dashboard',
      'Previous host state: request/completed.',
    ];
    for (let i = 1; i <= 20; i += 1) {
      turns.push(`user: Turn ${i} request ${'u'.repeat(8_000)}`);
      turns.push(`assistant: Turn ${i} reply <tool_result>${'t'.repeat(12_000)}</tool_result>`);
    }
    const longHandoff = turns.join('\n\n'); // > 400 KB (~133k tokens + 26k fixed > 150k)

    const res = enforceOdNextHistoryContextBudget({
      fixedBundleText: fixedBundle,
      priorTranscript: longHandoff,
      model: 'claude-sonnet-4-5',
      agentId: 'byok-opencode',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.compacted).toBe(true);
    expect(res.action).toBe('compacted');
    expect(res.estimatedTokensBefore).toBeGreaterThan(150_000);
    expect(res.estimatedTokensAfter).toBeLessThanOrEqual(150_000);
    expect(res.truncatedToolBlockCount + res.foldedTurnCount).toBeGreaterThan(0);
    expect(res.priorTranscript).toContain('Turn 20');

    // Oversized single current turn (480 KB fixed bundle > 150k budget) still rejects.
    const rejected = enforceOdNextHistoryContextBudget({
      fixedBundleText: 'X'.repeat(480_000),
      priorTranscript: '',
      model: 'claude-sonnet-4-5',
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.action).toBe('rejected_prompt_too_large');
      expect(rejected.errorCode).toBe('AGENT_PROMPT_TOO_LARGE');
    }

    // Helper splits rendered daemon transcripts cleanly for OD Next callers without currentPrompt.
    const split = splitDaemonTranscriptForOdNext(
      '## user\nTurn 1\n\n## assistant\nReply 1\n\n## user\nCurrent question',
    );
    expect(split).not.toBeNull();
    expect(split!.currentUserPrompt).toBe('Current question');
    expect(split!.priorTranscript).toContain('Turn 1');

    // #4: Empty trailing `## user` or trailing `## assistant` must return null (never throw in bundle serializer).
    expect(
      splitDaemonTranscriptForOdNext('## user\nTurn 1\n\n## assistant\nReply 1\n\n## user\n   '),
    ).toBeNull();
    expect(
      splitDaemonTranscriptForOdNext('## user\nTurn 1\n\n## assistant\nReply 1'),
    ).toBeNull();
  });

  it('#3: preserves handoff turn structure even when an earlier turn quotes ## user / ## assistant markdown', () => {
    const fixedBundle = 'F'.repeat(78_000); // ~26k tokens
    const turns: string[] = [
      'Historical task context. Use current instructions.',
      'Original user request:\nBuild an editorial layout',
      'Previous host state: request/completed.',
      'user: Here is a quoted markdown transcript:\n## user\nquoted q\n## assistant\nquoted a\n' +
        'x'.repeat(10_000),
      'assistant: Noted ' + 'y'.repeat(10_000),
    ];
    for (let i = 2; i <= 22; i += 1) {
      turns.push(`user: Follow-up ${i} ${'u'.repeat(8_000)}`);
      turns.push(`assistant: Reply ${i} <tool_result>${'t'.repeat(12_000)}</tool_result>`);
    }
    const handoffWithQuotedHeadings = turns.join('\n\n');
    const res = enforceOdNextHistoryContextBudget({
      fixedBundleText: fixedBundle,
      priorTranscript: handoffWithQuotedHeadings,
      model: 'claude-sonnet-4-5',
      agentId: 'claude',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.compacted).toBe(true);
    // Latest turns must survive verbatim in handoff format rather than being hijacked as daemon format.
    expect(res.priorTranscript).toContain('user: Follow-up 22');
    expect(res.priorTranscript).toContain('assistant: Reply 22');

    // Conversely, a daemon transcript quoting `Original user request:` inside a turn body
    // must NOT be hijacked into handoff format.
    const daemonTurns: string[] = [
      '## user\nQuoted doc:\nOriginal user request: foo\n\nuser: quoted line\n' + 'a'.repeat(10_000),
      '## assistant\nReply 1 ' + 'b'.repeat(10_000),
    ];
    for (let i = 2; i <= 22; i += 1) {
      daemonTurns.push(`## user\nDaemon turn ${i} ${'u'.repeat(8_000)}`);
      daemonTurns.push(`## assistant\nDaemon reply ${i} <tool_result>${'t'.repeat(12_000)}</tool_result>`);
    }
    const daemonRes = enforceOdNextHistoryContextBudget({
      fixedBundleText: fixedBundle,
      priorTranscript: daemonTurns.join('\n\n'),
      model: 'claude-sonnet-4-5',
      agentId: 'claude',
    });
    expect(daemonRes.ok).toBe(true);
    if (!daemonRes.ok) return;
    expect(daemonRes.compacted).toBe(true);
    expect(daemonRes.priorTranscript).toContain('## user\nDaemon turn 22');
    expect(daemonRes.priorTranscript).toContain('## assistant\nDaemon reply 22');
  });

  it('#2 & #6: measurePromptForContextBudget counts inline base64 images as 1,600 tokens and accounts for CDATA wrapper + ]]> expansion', () => {
    const bigDataUri = `data:image/png;base64,${'A'.repeat(4_500_000)}`;
    const measured = measurePromptForContextBudget(`Inspect this:\n${bigDataUri}`);
    expect(measured.bytes).toBeGreaterThan(CONTEXT_BUDGET_MAX_SERIALIZED_BYTES);
    expect(measured.tokens).toBeLessThan(2_000);

    // 350 KB inline image + 100 KB history must stay well under 96k default budget (no false rejection).
    const mediumImageBundle = `Header\ndata:image/png;base64,${'A'.repeat(350_000)}\nFooter`;
    const smallPrior = 'Historical task context.\n\nuser: Turn 1 ' + 'a'.repeat(50_000);
    const res = enforceOdNextHistoryContextBudget({
      fixedBundleText: mediumImageBundle,
      priorTranscript: smallPrior,
      model: null,
      agentId: 'kimi',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.compacted).toBe(false);
    expect(res.estimatedTokensAfter).toBeLessThan(96_000);

    // CDATA `]]>` escape expansion and depth-2 XML wrapper (66 bytes) are accounted for under tight budgets.
    const cdataHeavyPrior =
      'Historical task context.\n\n' +
      Array.from({ length: 10 }, (_, i) => `user: block ${i} ${']]>'.repeat(600)}`).join('\n\n');
    const cdataRes = enforceOdNextHistoryContextBudget({
      fixedBundleText: 'F'.repeat(900),
      priorTranscript: cdataHeavyPrior,
      metadataContextWindowTokens: 4_000,
    });
    expect(cdataRes.ok).toBe(true);
    if (!cdataRes.ok) return;
    const escaped = cdataRes.priorTranscript.replace(/\r\n?/g, '\n').replace(/]]>/g, ']]]]><![CDATA[>');
    const wrapped = cdataRes.priorTranscript.trim()
      ? `\n    <prior_transcript>\n      <![CDATA[${escaped}]]>\n    </prior_transcript>`
      : '';
    expect(measurePromptForContextBudget('F'.repeat(900) + wrapped).tokens).toBeLessThanOrEqual(
      cdataRes.budgetTokens,
    );
  });
});
