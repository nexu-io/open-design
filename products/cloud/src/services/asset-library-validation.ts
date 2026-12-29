import { CloudError } from '../contracts/errors.ts';
import { isUuid } from '../../shared/project-validation.ts';

export function validateSafeFilename(value: unknown, label = 'filename'): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 256 ||
    /[\x00-\x1f/\\]/.test(value) ||
    value === '.' ||
    value === '..'
  ) {
    throw new CloudError('INVALID_ARGUMENT', `Invalid ${label}`, { status: 400, applied: false });
  }
  return value.trim();
}

export function validateMimeType(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+_-]{0,100}$/i.test(value.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid MIME type', { status: 400, applied: false });
  }
  return value.trim().toLowerCase();
}

export function requireUuid(value: unknown, label: string, code: 'INVALID_ARGUMENT' | 'ASSET_NOT_FOUND' = 'INVALID_ARGUMENT'): string {
  if (!isUuid(value)) {
    throw new CloudError(code, `${label} must be a valid UUID`, {
      status: code === 'ASSET_NOT_FOUND' ? 404 : 400,
      applied: false,
    });
  }
  return value;
}
