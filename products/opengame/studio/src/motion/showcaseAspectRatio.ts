export function aspectRatioLabel(ratio: number): string {
  if (ratio <= 0.62) return '9:16';
  if (ratio <= 0.72) return '2:3';
  if (ratio <= 0.85) return '3:4';
  if (ratio <= 1.12) return '1:1';
  if (ratio <= 1.29) return '5:4';
  if (ratio <= 1.42) return '4:3';
  if (ratio <= 1.62) return '3:2';
  return '16:9';
}
