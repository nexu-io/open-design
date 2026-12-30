import type { WorkspacePage } from './workspacePageRouting';

export function workspacePageName(page: WorkspacePage, templatesPage: boolean): string {
  if (page.settings) return `settings:${page.settings}`;
  if (page.assets) return 'assets';
  if (page.skills) return 'skills';
  if (templatesPage) return 'templates';
  if (page.notFound) return 'not_found';
  if (page.motion) return 'motion';
  if (page.explore) return 'explore';
  if (page.modelOverview) return 'model_overview';
  if (page.modelHub) return 'model_hub';
  if (page.designScene) return 'design_scene';
  if (page.studio || page.shortDrama) return 'creative_studio';
  return 'editor';
}
