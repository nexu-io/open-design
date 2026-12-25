import { describe, expect, test } from 'vitest';
import { claudeAuthGuidance } from '../../src/runtimes/auth.js';

describe('claudeAuthGuidance', () => {
  test('points relay and gateway users to the Local CLI advanced settings', () => {
    const guidance = claudeAuthGuidance();

    expect(guidance).toContain('ANTHROPIC_BASE_URL');
    expect(guidance).toContain('ANTHROPIC_API_KEY');
    expect(guidance).toContain('ANTHROPIC_AUTH_TOKEN');
    expect(guidance).toContain('Settings → Local CLI → Advanced: proxy & custom paths');
    expect(guidance).toContain('Claude proxy base URL');
    expect(guidance).toContain('Claude CLI API key');
    expect(guidance).toContain('then rescan');
  });
});
