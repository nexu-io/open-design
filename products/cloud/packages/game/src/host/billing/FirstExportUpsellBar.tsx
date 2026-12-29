// Commercial FirstExportUpsellBar was retired in #1936; the Studio host keeps this
// component only for #2001 solo-workspace team invites, which are not hosted in the
// mounted Game micro-frontend. Export a no-op stub so GamePublishPanel resolves cleanly.

export function isFirstExportUpsellVisible(
  _account?: { state?: string; billingUnavailable?: boolean; plan?: string } | null,
): boolean {
  return false;
}

export function FirstExportUpsellBar(_props: {
  studioId: 'motion' | 'game' | 'design' | 'super_agent' | 'ads' | 'tv';
  pageName?: string;
  className?: string;
  suppressCollabInvite?: boolean;
}) {
  return null;
}
