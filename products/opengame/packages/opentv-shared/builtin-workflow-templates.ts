import templateData from './builtin-workflow-templates.json' with { type: 'json' };
import type { WorkflowTemplate } from './types.ts';

/**
 * Pure zero-Node built-in workflow templates shared across desktop/local and cloud catalogs.
 * Data lives in `builtin-workflow-templates.json` (matching `interactive-templates.json`);
 * cloud callers adapt node model IDs to authorized `opendesign:*` models via
 * `adaptWorkflowTemplateForCloud`.
 */
export const BUILTIN_WORKFLOW_TEMPLATES: WorkflowTemplate[] = templateData as WorkflowTemplate[];
