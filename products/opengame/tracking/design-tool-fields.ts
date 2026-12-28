import { designScenarioIds } from './tool-field-enums.ts';

function supportsDesignScenarioTool(tool: string, studio: unknown): boolean {
  return /_design_(?:project|edit)$/.test(tool)
    || ((tool === 'opendesign_project_write'
      || tool === 'opendesign_file_write'
      || tool === 'opendesign_present'
      || tool === 'opendesign_studio_action'
      || tool === 'opendesign_verify'
      || tool === 'opendesign_project_read') && studio === 'design');
}

export function designToolInputFields(tool: string, input: unknown) {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as { studio?: unknown; scenario?: unknown; params?: unknown }
    : {};
  const params = args.params && typeof args.params === 'object' && !Array.isArray(args.params)
    ? args.params as { scenario?: unknown }
    : undefined;
  const design_scenario = supportsDesignScenarioTool(tool, args.studio)
    ? designScenarioIds.find(value => value === (args.scenario ?? params?.scenario))
    : undefined;
  return design_scenario ? { design_scenario } : {};
}

export function designToolResultFields(tool: string, input: unknown, result: unknown) {
  const args = input && typeof input === 'object' && !Array.isArray(input)
    ? input as { studio?: unknown; scenario?: unknown; params?: unknown }
    : {};
  const params = args.params && typeof args.params === 'object' && !Array.isArray(args.params)
    ? args.params as { scenario?: unknown }
    : undefined;
  const value = result && typeof result === 'object' && !Array.isArray(result)
    ? result as { scenario?: unknown; project?: { scenario?: unknown } }
    : {};
  const candidate = value.project?.scenario ?? value.scenario ?? args.scenario ?? params?.scenario;
  const design_scenario = supportsDesignScenarioTool(tool, args.studio)
    ? designScenarioIds.find(s => s === candidate)
    : undefined;
  return design_scenario ? { design_scenario } : {};
}
