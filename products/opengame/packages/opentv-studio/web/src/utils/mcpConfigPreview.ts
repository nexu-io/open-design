// Only the explicit copy action should expose the session credential.
export function mcpConfigPreview(text: string) {
  return text.replace(/Bearer [\w-]+/g, 'Bearer ••••');
}
