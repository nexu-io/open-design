// Environment boundary for CI subprocesses. Never forward the runner environment.
export function toolPath() {
  return process.env.PATH;
}

export function mapRunner() {
  const { RUNNER_TEMP, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  if (!RUNNER_TEMP || !GITHUB_OUTPUT || !GITHUB_STEP_SUMMARY) throw Error("Missing runner paths");
  return { RUNNER_TEMP, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY };
}

// Only called by the protected upload command. An absent token disables upload.
export function mapUploadEnv() {
  const { SystemRoot, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT } = process.env;
  return { PATH: toolPath(), SystemRoot, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT };
}

// Public Actions artifacts must never opt in to the local team installer.
export function isCiBuild(): boolean {
  const { CI, GITHUB_ACTIONS, GITHUB_REF, GITHUB_OUTPUT } = process.env;
  return !!(CI || GITHUB_ACTIONS || GITHUB_REF || GITHUB_OUTPUT);
}
