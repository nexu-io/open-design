/**
 * Canonical OpenDesign Kernel v2 MCP tool names (15 base O(1) tools + 3 optional extensions).
 * Kept dependency-free so both `tracking/` (standalone tsc build + Studio bundle) and
 * `shared/opendesign-kernel-tools.ts` share a single typed source of truth without pulling
 * JSON schemas or Node-only helpers into `@openmotion/tracking`.
 */
export const OPENDESIGN_KERNEL_BASE_TOOL_NAMES = [
  'opendesign_discover',
  'opendesign_catalog',
  'opendesign_project_read',
  'opendesign_file_read',
  'opendesign_asset_read',
  'opendesign_verify',
  'opendesign_project_write',
  'opendesign_file_write',
  'opendesign_asset_write',
  'opendesign_studio_action',
  'opendesign_capability_run',
  'opendesign_job_read',
  'opendesign_publish',
  'opendesign_present',
  'opendesign_job_write',
] as const;

export type KernelBaseToolName = (typeof OPENDESIGN_KERNEL_BASE_TOOL_NAMES)[number];

export const OPENDESIGN_AUTOMATION_TOOL_NAME = 'opendesign_automation' as const;
export const OPENDESIGN_SHOW_VIDEO_TOOL_NAME = 'opendesign_show_video' as const;
export const OPENDESIGN_TEMPLATE_APP_NAME = 'opendesign_show_templates' as const;

export const OPENDESIGN_KERNEL_EXTENSION_TOOL_NAMES = [
  OPENDESIGN_AUTOMATION_TOOL_NAME,
  OPENDESIGN_SHOW_VIDEO_TOOL_NAME,
  OPENDESIGN_TEMPLATE_APP_NAME,
] as const;

export const OPENDESIGN_KERNEL_ALL_TOOL_NAMES = [
  ...OPENDESIGN_KERNEL_BASE_TOOL_NAMES,
  ...OPENDESIGN_KERNEL_EXTENSION_TOOL_NAMES,
] as const;

export type KernelToolName = (typeof OPENDESIGN_KERNEL_ALL_TOOL_NAMES)[number];
