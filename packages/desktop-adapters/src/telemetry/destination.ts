// Public routing coordinates verified for refly-ai/open-design-web.
// Never derive the allowlist from the build input.
export const ingestHost = "o4507205453414400.ingest.us.sentry.io";
export const projectId = "4512643265396736";

export function parseDesktopDsn(input: unknown): string | undefined {
  if (typeof input !== "string") return;
  const key = /^https:\/\/([a-f0-9]{32})@/.exec(input)?.[1];
  if (key && input === `https://${key}@${ingestHost}/${projectId}`) return key;
}
