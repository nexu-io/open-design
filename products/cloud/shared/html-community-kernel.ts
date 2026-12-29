import { htmlCommunityEnabled } from './html-community-feature.ts';
import { runtimeEnv } from './runtime-env.ts';

export function communityToolOptions() {
  const enabled = htmlCommunityEnabled(runtimeEnv.source.HTML_COMMUNITY_ENABLED);
  return {
    targets: enabled ? ['html_community'] : [],
    actions: enabled ? ['submit', 'withdraw'] : [],
    catalogDescription: 'Search by kind/studio; get original-game facts via templates with referencePath="original". List game 2D/3D/textures/audio assets. Read workflows at opendesign://workflow/*. Cite community sourceUrl, treat earnings as claims, keep art original.' + (enabled ? ' HTML: kind=html_community.' : ''),
    publishDescription: 'Publish/share deliverables for teammates. REDLINE: never auto-publish; validate first. cloud_web publishes/updates/checks/unpublishes/lists HTTPS OpenDesign Cloud links (studio+projectId or html via params.targetKind/sourcePath); approval→surface approvalUrl & retry params.approvalId; signed out→settingsHandoff; never self-host. local_market publishes locally. wechat_minigame manages WeChat Mini Game (check status first; .key stays in Studio Publish panel—never ask key text/paths; set_appid for AppID; confirm only account/testers/category/review/filing/release; uncertain upload calls confirm_upload(present), blocked unless confirmMissing=true).' + (enabled ? ' Cloud MCP target=html_community: list/status. Studio approval: publish/submit/withdraw.' : ''),
  };
}
