const failures = ['network', 'disk', 'signature', 'checksum', 'other'] as const;
export type UpdateStatus = { percent: number } | { failure: typeof failures[number] } | null;

export function parseUpdateStatus(value: unknown): UpdateStatus {
  if (!value || typeof value !== 'object') return null;
  const { percent, failure } = value as Record<string, unknown>;
  const category = failures.find(key => key === failure);
  if (category) return { failure: category };
  return typeof percent === 'number' && Number.isInteger(percent) && percent >= 0 && percent <= 100 ? { percent } : null;
}
