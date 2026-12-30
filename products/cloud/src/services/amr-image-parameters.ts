import { GatewayError } from './model-gateway.ts';

export function buildImageWireParameters(parameters: Record<string, unknown>, allowPartial = false): Record<string, unknown> {
  const hasRatio = parameters.aspect_ratio !== undefined;
  const hasResolution = parameters.resolution !== undefined;
  if (!hasRatio && !hasResolution) return parameters;
  if (parameters.size !== undefined) {
    throw new GatewayError('invalid_request', 'Cannot combine size with aspect_ratio or resolution.', {
      status: 400,
    });
  }
  if (parameters.output !== undefined) {
    throw new GatewayError('invalid_request', 'Cannot combine output with aspect_ratio or resolution.', {
      status: 400,
    });
  }
  // AMR resolves a top-level resolution against both flat sizes and output
  // profiles. An output object would incorrectly require a published profile.
  if (allowPartial && hasResolution && !hasRatio) return parameters;
  if (!allowPartial && (
    typeof parameters.aspect_ratio !== 'string' ||
    !parameters.aspect_ratio.trim() ||
    typeof parameters.resolution !== 'string' ||
    !parameters.resolution.trim()
  )) {
    throw new GatewayError(
      'invalid_request',
      'OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.',
      { status: 400 },
    );
  }
  const { aspect_ratio, resolution, ...rest } = parameters;
  return { ...rest, output: { ...(hasRatio && { aspect_ratio }), ...(hasResolution && { resolution }) } };
}
