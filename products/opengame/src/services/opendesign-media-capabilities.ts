import { amrInputCapabilities } from '../../shared/amr-media-contract.ts';
import type { Model } from '../../shared/gateway.ts';

export function normalizeCapabilities(row: Record<string, unknown>): Partial<Model> {
  const result = amrInputCapabilities(row);
  if (row.kind === 'image') {
    if (row.image_access === 'grant' || row.signup_grant_only === true) result.imageAccess = 'grant';
    else if (row.image_access === 'catalog') result.imageAccess = 'catalog';
  }
  const capabilities = result.nativeOptions;
  if (row.kind !== 'image' || !capabilities || capabilities.edits === true) return result;
  const max = capabilities.max_input_images;
  const grant = row.signup_grant_options;
  const grantReference = grant && typeof grant === 'object' && 'image_to_image' in grant
    && grant.image_to_image === true && 'max_input_images' in grant
    && typeof grant.max_input_images === 'number' && Number.isSafeInteger(grant.max_input_images)
    && grant.max_input_images >= 1 && (max === undefined || (typeof max === 'number' && Number.isSafeInteger(max) && max > 0));
  if (grantReference) {
    result.supportsImageReference = false;
    result.supportsSignupGrantReference = true;
  }
  return result;
}
