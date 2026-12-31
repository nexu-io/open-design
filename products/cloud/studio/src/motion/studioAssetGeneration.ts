import type { GenerationJob } from '../../../shared/gateway';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { assetRequest } from './assetClient';
import type { StudioCreation } from './CreativeWorkspace';

export function requestStudioGeneration(studio: Pick<StudioCreation, 'destination'> | undefined, args: Record<string, unknown>) {
  const surface = studio?.destination.studio;
  return surface?.surface === 'media' && getCachedCloudDisklessMode()
    ? assetRequest<{ job: GenerationJob }>(args, surface.id)
    : assetRequest<{ job: GenerationJob }>(args);
}
