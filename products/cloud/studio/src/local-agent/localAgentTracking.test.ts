import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { V2_AREAS, V2_ELEMENTS, V2_OPTION_VALUES } from '../../../tracking/v2/enums.ts';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
} from '../motion/trackingV2';
import {
  resetLocalAgentTrackingForTests,
  toLocalProviderOption,
  toMediaProviderOption,
  toTextProtocolOption,
  trackLocalAgentPanelViewed,
  trackLocalAgentRescanClick,
  trackLocalAgentRuntimeSelect,
  trackLocalAgentSettingsNavClick,
  trackLocalAgentSettingsTabClick,
  trackLocalAgentTurnSend,
  trackLocalAgentTurnTerminal,
  trackLocalByokMediaDelete,
  trackLocalByokMediaRoutingChange,
  trackLocalByokMediaSave,
  trackLocalByokMediaTestResult,
  trackLocalByokTextDelete,
  trackLocalByokTextSave,
  trackLocalByokTextTestResult,
  trackLocalLegacyImport,
  trackLocalMcpApprovalDecide,
  trackLocalMcpApprovalResult,
  trackLocalMcpApprovalViewed,
  trackLocalMcpConnectClick,
  trackLocalMcpConnectResult,
  trackLocalMcpDisconnectClick,
  trackLocalSwitchCloudDecision,
  trackLocalSwitchCloudModalViewed,
} from './localAgentTracking';

interface SentV2Event {
  readonly event_name: string;
  readonly properties: {
    readonly page?: string;
    readonly area?: string;
    readonly element?: string;
    readonly option_value?: string;
  };
}

describe('localAgentTracking (Tracking v2 contract compliance & privacy)', () => {
  const captured: SentV2Event[] = [];

  beforeEach(() => {
    captured.length = 0;
    resetTrackingV2ForTests();
    resetLocalAgentTrackingForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: SentV2Event[] };
        if (Array.isArray(body.events)) {
          captured.push(...body.events);
        }
        return new Response(JSON.stringify({ accepted: body.events?.length ?? 0 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    configureTrackingV2({
      enabled: true,
      protocol: 'v2',
      posthogEnabled: true,
      allowlistEnabled: true,
      tracert: null,
    });
  });

  afterEach(() => {
    resetTrackingV2ForTests();
    resetLocalAgentTrackingForTests();
    vi.unstubAllGlobals();
  });

  it('normalizes custom/legacy provider and protocol values to closed enums without leaking free text', () => {
    expect(toLocalProviderOption('claude')).toBe('claude');
    expect(toLocalProviderOption('codex')).toBe('codex');
    expect(toLocalProviderOption('pi-byok')).toBe('pi_byok');
    expect(toLocalProviderOption('sk-secret-value')).toBe('pi_byok');

    expect(toTextProtocolOption('openai')).toBe('openai');
    expect(toTextProtocolOption('anthropic')).toBe('anthropic');
    expect(toTextProtocolOption('aihubmix')).toBe('other');
    expect(toTextProtocolOption('https://my-private-endpoint.internal')).toBe('other');

    expect(toMediaProviderOption('minimax')).toBe('minimax');
    expect(toMediaProviderOption('custom-image')).toBe('custom_image');
    expect(toMediaProviderOption('legacy-kling-secret')).toBe('other');
  });

  it('emits valid registered V2_AREAS, V2_ELEMENTS, and V2_OPTION_VALUES across all 4 funnel stages', async () => {
    const areaSet = new Set<string>(V2_AREAS);
    const elementSet = new Set<string>(V2_ELEMENTS);
    const optionSet = new Set<string>(V2_OPTION_VALUES);

    // Stage (a): Entry & Exposure
    trackLocalAgentSettingsNavClick();
    trackLocalAgentPanelViewed();
    trackLocalAgentSettingsTabClick('text');
    trackLocalAgentRuntimeSelect('codex', { page: 'studio', scene: 'video', studio: 'motion' });

    // Stage (b): Setup & Configuration
    trackLocalAgentRescanClick('all');
    trackLocalMcpConnectClick('in_client');
    trackLocalMcpConnectResult('success');
    trackLocalMcpDisconnectClick();
    trackLocalByokTextTestResult('success');
    trackLocalByokTextSave('anthropic');
    trackLocalByokTextDelete('anthropic');
    trackLocalByokMediaTestResult('failure');
    trackLocalByokMediaSave('volcengine');
    trackLocalByokMediaDelete('volcengine');
    trackLocalByokMediaRoutingChange('byok-first');
    trackLocalLegacyImport('scan_success');

    // Stage (c): Inline MCP Approval, Turn Send & Terminal Outcomes
    trackLocalMcpApprovalViewed('ap_1');
    trackLocalMcpApprovalDecide('approve');
    trackLocalMcpApprovalResult('success');
    trackLocalAgentTurnSend('pi-byok');
    trackLocalAgentTurnTerminal('las_1', 'msg_1', 'completed');
    trackLocalAgentTurnTerminal('las_1', 'msg_2', 'failed');
    trackLocalAgentTurnTerminal('las_1', 'msg_3', 'aborted');

    // Stage (d): Running Switch Guard
    trackLocalSwitchCloudModalViewed('las_1');
    trackLocalSwitchCloudDecision('confirm');

    await flushTrackingV2();
    expect(captured.length).toBe(25);

    for (const evt of captured) {
      expect(['element_viewed', 'element_clicked']).toContain(evt.event_name);
      expect(areaSet.has(evt.properties.area ?? '')).toBe(true);
      expect(elementSet.has(evt.properties.element ?? '')).toBe(true);
      if (evt.properties.option_value) {
        expect(optionSet.has(evt.properties.option_value)).toBe(true);
      }
      // Strict privacy guard: no raw keys or URLs anywhere in serialized payload
      const raw = JSON.stringify(evt);
      expect(raw).not.toMatch(/sk-|apiKey|baseUrl|https?:\/\//i);
    }
  });

  it('deduplicates terminal turn events across SSE + GET reconcile and ignores streaming status', async () => {
    trackLocalAgentTurnTerminal('las_dup', 'msg_1', 'streaming');
    trackLocalAgentTurnTerminal('las_dup', 'msg_1', 'completed');
    trackLocalAgentTurnTerminal('las_dup', 'msg_1', 'completed');
    trackLocalAgentTurnTerminal('las_dup', 'msg_1', 'failed');

    await flushTrackingV2();
    const terminals = captured.filter(e => e.properties.element?.startsWith('local_agent_turn_'));
    expect(terminals).toHaveLength(1);
    expect(terminals[0]?.properties.element).toBe('local_agent_turn_completed');
  });

  it('respects tracking opt-out / disabled state without throwing', async () => {
    configureTrackingV2({
      enabled: false,
      protocol: 'v2',
      posthogEnabled: false,
      allowlistEnabled: true,
      tracert: null,
    });
    trackLocalAgentPanelViewed();
    trackLocalAgentTurnSend('claude');
    trackLocalAgentTurnTerminal('las_off', 'msg_1', 'completed');

    await flushTrackingV2();
    expect(captured).toHaveLength(0);
  });
});
