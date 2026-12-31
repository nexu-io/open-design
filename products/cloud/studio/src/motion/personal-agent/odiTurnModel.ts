// Pilot stores provider/id, but Odi forwards model verbatim to AMR for turns and summaries.
// Only the first slash belongs to the provider. The public ID can contain more.
export function odiTurnModelId(value?: string): string | undefined {
  const model = value?.trim();
  if (!model || model === 'default') return undefined;
  return model.slice(model.indexOf('/') + 1) || undefined;
}
