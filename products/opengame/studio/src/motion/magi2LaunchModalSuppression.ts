import type { WorkspacePage } from './workspacePageRouting';

/** CMS campaigns and the bundled fallback share the Create home slot.
 * Other routes and template overlays must leave the first exposure available.
 */
export function isMagi2ModalRouteSuppressed(page: WorkspacePage): boolean {
  return !page.superAgent
    || Boolean(page.superAgentMode || page.superAgentChat)
    || Boolean(page.settings || page.templates || page.template || page.plugins)
    || Boolean(page.gameId || page.designProject || page.scenarioRun);
}
