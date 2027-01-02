import { expect, it } from 'vitest';
import { accountMediaMessages, accountSignInMessages } from '../../../gateway/account.ts';
import { ConnectorUnavailable, type ConnectorProblem } from '../../../gateway/account-connector.ts';
import { mcpAccountRecoveryUrl } from '../../../shared/product-identity.ts';
import { isKnownMessage, NON_ENGLISH_LOCALES, translate } from './messages';

// The failure card translates gateway errors by exact text, so a reworded gateway message would silently stay English.
it('has a Chinese translation for every account media failure the gateway reports', () => {
  expect(accountMediaMessages.length).toBeGreaterThan(10);
  expect(accountMediaMessages.filter(message => !isKnownMessage(message))).toEqual([]);
});

it('has a Chinese translation for every sign-in failure the account panel shows', () => {
  expect(accountSignInMessages.length).toBeGreaterThan(5);
  expect(accountSignInMessages.filter(message => !isKnownMessage(message))).toEqual([]);
});

it.each(NON_ENGLISH_LOCALES)('localizes the low-balance failure card in %s', locale => {
  const message = 'Your OpenDesign balance is too low for this request. Top up, then try again.';
  expect(translate(locale, message)).not.toBe(message);
});

const preparationErrors: [ConnectorProblem, Error][] = [
  ['start_failed', Object.assign(new Error(), { code: 'EACCES' })],
  ['install_timeout', Object.assign(new Error(), { killed: true })],
  ['start_failed', Object.assign(new Error(), { code: 'ETIMEDOUT' })],
  ['start_failed', new Error('Vela CLI is not packaged for this platform')],
];

it.each(preparationErrors)('localizes the recovery advice for %s across all Studio languages', (problem, error) => {
  const { advice } = new ConnectorUnavailable(problem, error);
  if (problem === 'install_timeout') expect(advice).toBe('The sign-in component installation timed out. Check your connection and select Retry.');
  expect(accountSignInMessages).toContain(advice);
  for (const locale of NON_ENGLISH_LOCALES) expect(translate(locale, advice!), locale).not.toBe(advice);
});

const cloudAccountAndGatewayMessages = [
  'OpenDesign Cloud Models',
  'Model settings',
  'Default models',
  'Local Dev Mode',
  'Local Mock Models',
  'Personal access tokens',
  'Workspaces',
  'Switch workspace',
  'Workspace switched',
  'Could not switch workspace',
  'Signed out',
  'Could not sign out',
  'Create token',
  'Personal access token created',
  'Could not create token',
  'Token revoked',
  'Could not revoke token',
  'Token copied',
  'Could not copy token',
  'Could not sync models',
  'This model is no longer available. Choose another model.',
  'Workspace admin permission is required to change default models.',
];

// Cloud account and gateway notices are translated by exact source text, so regressions must not fall back silently.
it('has a Chinese translation for every maintained cloud account and gateway UI message', () => {
  expect(cloudAccountAndGatewayMessages.length).toBeGreaterThan(10);
  expect(cloudAccountAndGatewayMessages.filter(message => !isKnownMessage(message))).toEqual([]);
});

it.each(['opengame', 'openmotion'] as const)(
  'localizes MCP recovery messages across all Studio languages for product %s',
  product => {
    const balanceUrl = mcpAccountRecoveryUrl('mcp_balance_low', product);
    const planUrl = mcpAccountRecoveryUrl('mcp_plan_upgrade', product);
    const messages = [
      `Your OpenDesign balance is too low for this request. Top up or upgrade at ${balanceUrl}, then try again.`,
      `You have used up your OpenDesign plan quota. Top up or upgrade at ${balanceUrl}, then try again.`,
      `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${planUrl}.`,
    ];
    for (const message of messages) {
      const expectedUrl = message.includes('mcp_plan_upgrade') ? planUrl : balanceUrl;
      expect(isKnownMessage(message), message).toBe(true);
      expect(translate('en', message)).toBe(message);
      for (const locale of NON_ENGLISH_LOCALES) {
        const localized = translate(locale, message);
        expect(localized, `${locale}:${product}`).not.toBe(message);
        expect(localized, `${locale}:${product}`).toContain(expectedUrl);
        expect(localized, `${locale}:${product}`).not.toContain('{url}');
      }
    }
  },
);
