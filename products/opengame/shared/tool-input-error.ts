import type { validationRules } from '../tracking/tool-fields.ts';
type ValidationRule = typeof validationRules[number];

export class ToolInputError extends Error {
  readonly code = 'INVALID_ARGUMENT';

  readonly invalid_field: string;
  readonly validation_rule: ValidationRule;

  constructor(message: string, field: string, rule: ValidationRule) {
    super('INVALID_ARGUMENT: ' + message);
    this.invalid_field = field;
    this.validation_rule = rule;
  }
}

/** Strictly parse an optional dryRun billing-guard flag (only boolean or undefined allowed). */
export function parseDryRunFlag(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value === 'boolean') return value;
  throw new ToolInputError('dryRun must be a boolean', 'dryRun', 'invalid_type');
}
