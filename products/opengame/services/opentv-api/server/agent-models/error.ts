const messages = {
  not_signed_in: 'Sign in to OpenDesign GO first.',
  key_missing: 'The account has no runtime key.',
  unsupported: 'This agent or model is unavailable.',
  invalid_state: 'The agent configuration state is damaged or has an unsupported version.',
  recovery_failed: 'Some configuration files could not be recovered. Retry after checking their backups.',
  lock_lost: 'Lost the configuration lock. Retry the operation.',
  conflict: 'The configuration changed. Preview again.',
  preview_expired: 'Preview expired. Preview again.',
  write_failed: 'Could not read, update or verify the configuration.',
  link_failed: 'Could not load models from Link.',
  invalid_request: 'Invalid request.',
  forbidden: 'Only local same-origin requests are allowed.',
};

export class SwitchError extends Error {
  code: keyof typeof messages;

  constructor(code: keyof typeof messages, message = messages[code]) {
    super(message);
    this.code = code;
  }
}
