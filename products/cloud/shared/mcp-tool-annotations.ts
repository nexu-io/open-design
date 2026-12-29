export const destructiveActionAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export const externalDestructiveActionAnnotations = {
  ...destructiveActionAnnotations,
  openWorldHint: true,
};
