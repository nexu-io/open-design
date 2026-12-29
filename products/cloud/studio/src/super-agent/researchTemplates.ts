import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

export function resourceSearchHaystack(item: SuperAgentResourceAttachment): string {
  return [item.id, item.title, item.subtitle, ...(item.tags ?? [])].filter(Boolean).join(' ');
}

export function isResearchReportTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'document';
}

export function isResearchBoardTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact' || /decision|matrix|orbit-|pm-spec|visualizer|codex|brief/i.test(item.id);
}

export function isResearchDeckTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'deck'
    && /report|graph|blueprint|swiss|editorial|academic|pitch|weekly|research/i.test(resourceSearchHaystack(item));
}

export function isResearchTemplate(item: SuperAgentResourceAttachment): boolean {
  return isResearchReportTemplate(item) || isResearchBoardTemplate(item) || isResearchDeckTemplate(item);
}
