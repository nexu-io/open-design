import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyMonetizationGateError } from '../../shared/monetization-gate.ts';
import {
  GATEWAY_ERROR_MESSAGES,
  GatewayError,
  MCP_BALANCE_LOW_UPGRADE_URL,
  MCP_PLAN_UPGRADE_URL,
} from '../../src/services/model-gateway.ts';
import { mediaGenerationError } from '../../tracking/tool-fields.ts';

describe('Cloud model gateway MCP 402 and plan-entitlement upgrade URLs', () => {
  it('embeds clickable MCP upgrade shortlinks without breaking gate or telemetry classification', () => {
    for (const code of ['insufficient_balance', 'quota_exceeded'] as const) {
      const err = new GatewayError(code, undefined, { status: 402 });
      assert.equal(err.message, GATEWAY_ERROR_MESSAGES[code]);
      assert.ok(err.message.includes(MCP_BALANCE_LOW_UPGRADE_URL), `${code} missing MCP balance URL`);
      assert.equal(classifyMonetizationGateError({ code, message: err.message })?.kind, 'balance');
      assert.equal(mediaGenerationError(err), 'BALANCE_LOW');
    }

    for (const code of ['tier_model_not_entitled', 'tier_request_kind_not_entitled', 'model_access_denied'] as const) {
      const err = new GatewayError(code, undefined, { status: 403 });
      assert.equal(err.message, GATEWAY_ERROR_MESSAGES[code]);
      assert.ok(err.message.includes(MCP_PLAN_UPGRADE_URL), `${code} missing MCP plan URL`);
      assert.match(err.message, /Plus or above/i);
      assert.doesNotMatch(err.message, /Go Plus/i);
      assert.equal(classifyMonetizationGateError({ code, message: err.message })?.kind, 'plan');
    }
  });
});
