import type { SignupGrantParameters } from '../../shared/signup-grant.ts';

export const SIGNUP_RESTRICTED = 'signup_grant_restricted';

export function signupRestrictionMessage(parameters?: SignupGrantParameters): string {
  const choices = [];
  for (const field of ['quality', 'size'] as const) {
    const option = parameters?.[field];
    if (option) choices.push(`${field}: ${option.allowedValues.join(', ')} (default: ${option.defaultValue})`);
  }
  return choices.length
    ? `These settings are not covered by signup credit. Choose ${choices.join(' and ')}.`
    : 'These settings are not covered by signup credit. Check the available quality and size options.';
}
