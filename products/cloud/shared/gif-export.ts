export function validGifLoop(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65_535;
}

export function validGifFps(value: unknown): boolean {
  if (typeof value === 'string' && /^\d{1,6}(?:\/\d{1,6})?$/.test(value.trim())) {
    const [numerator, denominator = 1] = value.trim().split('/').map(Number);
    value = numerator / denominator;
  }
  return typeof value === 'number' && value >= 1 && value <= 240;
}
