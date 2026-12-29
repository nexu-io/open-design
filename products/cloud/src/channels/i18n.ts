import { readFileSync } from 'node:fs';
import {
  formatStudioCapabilityBullets,
  formatStudioCapabilityPromptSummary,
} from '../../shared/studio-capabilities.ts';

export type ChannelLocaleMessages = {
  brandTagline: string;
  ossPositioning: string;
  linkViewTask: string;
  linkViewOpenDesignTasks: string;
  linkViewTaskDetails: string;
  linkOpenStudio: string;
  linkViewOutput: string;
  linkGameStudio: string;
  linkMotionStudio: string;
  linkPreviewDesign: string;
  linkDownloadImage: string;
  linkDownloadVideo: string;
  linkDownloadAudio: string;
  linkDownloadPrefix: string;
  linkManageChannels: string;
  linkOpenOdi: string;
  portalStudio: string;
  portalGame: string;
  portalDesign: string;
  portalMotion: string;
  portalCloudShort: string;
  portalCloudMinimal: string;
  portalCloudFull: string;
  portalGithub: string;
  stepPublish: string;
  stepDiscover: string;
  stepDryRun: string;
  stepJobQueued: string;
  stepPreparingGen: string;
  stepJobFailed: string;
  stepWaitingGen: string;
  stepInspectAsset: string;
  stepSaveAsset: string;
  stepSaveTitled: string;
  stepSaveOutput: string;
  stepExportDeliverable: string;
  stepStudioAction: string;
  stepVerify: string;
  stepInspectProject: string;
  stepUpdateProject: string;
  stepBuildGame: string;
  stepDesignVisuals: string;
  stepRenderVideo: string;
  stepCheckExport: string;
  stepWorking: string;
  progressReading: string;
  progressTitle: string;
  statusWorking: string;
  progressFooter: string;
  backgroundTitle: string;
  approvalTitle: string;
  statusConfirm: string;
  approvalFooter: string;
  supersededTitle: string;
  statusDone: string;
  supersededText: string;
  supersededFooter: string;
  failTitle: string;
  statusAttention: string;
  failFooter: string;
  statusInfo: string;
  feishuTitleWorking: string;
  feishuTitleApproval: string;
  feishuTitleError: string;
  feishuFallbackApprove: string;
  feishuFallbackDeploy: string;
  turnApprovalCredit: string;
  turnApprovalTitle: string;
  turnApprovalBodyWithTarget: string;
  turnApprovalBodyNoTarget: string;
  turnApprovalFooter: string;
  btnConfirm: string;
  btnCancel: string;
  turnFailedTitle: string;
  turnFailedDefaultText: string;
  turnFailedFooter: string;
  turnCancelledTitle: string;
  statusStopped: string;
  turnCancelledText: string;
  turnRunningTitle: string;
  turnRunningText: string;
  turnRunningFooter: string;
  turnWaitingTitle: string;
  turnWaitingText: string;
  turnWaitingFooter: string;
  turnDoneDefaultText: string;
  turnReadyTitle: string;
  statusReady: string;
  statusRendering: string;
  statusPendingExport: string;
  turnVideoRenderingTitle: string;
  turnVideoRenderingText: string;
  turnVideoRenderingFooter: string;
  turnVideoExportFailedTitle: string;
  turnVideoExportFailedText: string;
  turnVideoExportFailedFooter: string;
  turnVideoNotExportedTitle: string;
  turnVideoNotExportedText: string;
  turnVideoNotExportedFooter: string;
  mediaOversizeVideoNotice: string;
  mediaOversizeFileNotice: string;
  mediaUploadFailedVideoNotice: string;
  mediaUploadFailedFileNotice: string;
  statusOpenSource: string;
  outputsReadyOne: string;
  outputsReadyMany: string;
  deployHintFooter: string;
  btnPublishLive: string;
  joinUsage: string;
  claimUsage: string;
  claimAlreadyBound: string;
  joinInvalidOrExpired: string;
  joinAlreadyClaimed: string;
  joinSuccessTitle: string;
  joinSuccessStatus: string;
  joinSuccessText: string;
  joinSuccessFooter: string;
  pairingRequiredTitle: string;
  pairingRequiredSubtitle: string;
  pairingRequiredStatus: string;
  pairingRequiredOwnerText: string;
  pairingRequiredOwnerFooter: string;
  pairingOpenChannelsBtn: string;
  pairingRequiredCollabTitle: string;
  pairingRequiredCollabSubtitle: string;
  pairingRequiredCollabNotifiedText: string;
  pairingRequiredText: string;
  pairingRequiredFooter: string;
  pairingApproveBtn: string;
  pairingSetupOwnBtn: string;
  pairingOwnerNotifyTitle: string;
  pairingOwnerNotifyText: string;
  pairingOwnerNotifyFooter: string;
  pairingSourceDm: string;
  pairingSourceGroup: string;
  pairingBtnApprove: string;
  pairingBtnReject: string;
  pairingWebFallbackBtn: string;
  pairingOwnerOnlyAction: string;
  pairingNotFound: string;
  pairingAlreadyProcessed: string;
  pairingStatusApproved: string;
  pairingStatusRejected: string;
  pairingStatusExpired: string;
  pairingDecidedApprovedTitle: string;
  pairingDecidedApprovedText: string;
  pairingDecidedRejectedTitle: string;
  pairingDecidedRejectedText: string;
  pairingDecidedExpiredTitle: string;
  pairingDecidedExpiredText: string;
  pairingDecidedFooter: string;
  helpHeader: string;
  helpIntroLines: string[];
  helpTitle: string;
  helpSubtitle: string;
  helpStatus: string;
  helpFooter: string;
  statusCardTitle: string;
  statusIdle: string;
  statusIdleText: string;
  statusSummary: string;
  statusUnavailable: string;
  statusActive: string;
  stopDryRun: string;
  stopSuccess: string;
  stopNoActive: string;
  approveForbidden: string;
  approveDryRun: string;
  approveNoSession: string;
  approveNonePending: string;
  approveAlreadyProcessed: string;
  inviteCollaboratorForbidden: string;
  invitePermissionDenied: string;
  inviteTitle: string;
  inviteDryRun: string;
  inviteLines: string[];
  inviteWorkspaceLine: string;
  workspaceMarkdownLine: string;
  channelWithWorkspaceSubtitle: string;
  unknownRequester: string;
  localeCode: string;
  shortLocaleCode: string;
  inviteManageMembers: string;
  inviteStatusValid: string;
  inviteFooter: string;
  deployDisabled: string;
  deployNotConfigured: string;
  deployCollaboratorForbidden: string;
  deployPermissionDenied: string;
  deployNoProject: string;
  deployPreviewTitle: string;
  deployDryRun: string;
  deployAlreadySubmitted: string;
  deployOpenLiveLink: string;
  deployConfirmStopBrowser: string;
  deployConfirmPublishBrowser: string;
  deployTitlePublished: string;
  deployTitleStopApproval: string;
  deployTitlePublishApproval: string;
  deployTitleStopped: string;
  deployTitleStatus: string;
  deployStatusLive: string;
  deployStatusOffline: string;
  deployStatusGeneric: string;
  deployTextPublishedWithUrl: string;
  deployTextPublishedNoUrl: string;
  deployTextStopApproval: string;
  deployTextPublishApproval: string;
  deployFooterPublished: string;
  deployFooterStopApproval: string;
  deployFooterPublishApproval: string;
  newTaskStarted: string;
  directAuthzForbidden: string;
  directDryRunStatus: string;
  directDryRunText: string;
};

type ChannelCatalog = {
  patterns: {
    odiPrefix: string;
    greetingEn: string;
    greetingZh: string;
    helloOdi: string;
    failedStep: string;
    legacyGameTool: string;
    legacyDesignTool: string;
    legacyMotionTool: string;
    legacyExportTool: string;
  };
  aliases: {
    taskLinkLabels: string[];
    inspectLinkLabels: string[];
    gameStudioLower: string;
    motionEditorLower: string;
  };
  hiddenInstructions: {
    feishuHint: string;
    discordHint: string;
    slackHint: string;
    introTemplate: string;
    suiteSummary: string;
    tail: string;
  };
  static: {
    feishuImageUnsupported: string;
    feishuFileUnsupported: string;
    feishuViewImage: string;
    phase1AttachmentUnsupported: string;
    fallbackGameStudioLabel: string;
    fallbackMotionEditorLabel: string;
  };
  zh: ChannelLocaleMessages;
  en: ChannelLocaleMessages;
};

const CATALOG = JSON.parse(
  readFileSync(new URL('./messages.json', import.meta.url), 'utf8'),
) as ChannelCatalog;

export const CHANNEL_PATTERNS = {
  odiPrefix: new RegExp(CATALOG.patterns.odiPrefix, 'i'),
  greetingEn: new RegExp(CATALOG.patterns.greetingEn, 'i'),
  greetingZh: new RegExp(CATALOG.patterns.greetingZh),
  helloOdi: new RegExp(CATALOG.patterns.helloOdi, 'i'),
  failedStep: new RegExp(CATALOG.patterns.failedStep, 'i'),
  legacyGameTool: CATALOG.patterns.legacyGameTool,
  legacyDesignTool: CATALOG.patterns.legacyDesignTool,
  legacyMotionTool: CATALOG.patterns.legacyMotionTool,
  legacyExportTool: CATALOG.patterns.legacyExportTool,
};

export const CHANNEL_LINK_ALIASES = {
  taskLabels: new Set(CATALOG.aliases.taskLinkLabels),
  inspectLabels: new Set(CATALOG.aliases.inspectLinkLabels),
  gameStudioLower: CATALOG.aliases.gameStudioLower,
  motionEditorLower: CATALOG.aliases.motionEditorLower,
};

const CHANNEL_CAPABILITY_SUMMARY = formatStudioCapabilityPromptSummary();
const CHANNEL_CAPABILITY_BULLETS_ZH = formatStudioCapabilityBullets('zh');
const CHANNEL_CAPABILITY_BULLETS_EN = formatStudioCapabilityBullets('en');

function expandHelpIntroLines(lines: readonly string[], bullets: readonly string[]): string[] {
  return lines.flatMap((line) => (line === '{capabilityBullets}' ? [...bullets] : [line]));
}

export const CHANNEL_HIDDEN_INSTRUCTIONS = {
  ...CATALOG.hiddenInstructions,
  suiteSummary: CATALOG.hiddenInstructions.suiteSummary.replace(/\{capabilities\}/g, CHANNEL_CAPABILITY_SUMMARY),
};
export const CHANNEL_STATIC_COPY = CATALOG.static;
export const CHANNEL_MESSAGES_ZH: ChannelLocaleMessages = {
  ...CATALOG.zh,
  helpIntroLines: expandHelpIntroLines(CATALOG.zh.helpIntroLines, CHANNEL_CAPABILITY_BULLETS_ZH),
};
export const CHANNEL_MESSAGES_EN: ChannelLocaleMessages = {
  ...CATALOG.en,
  helpIntroLines: expandHelpIntroLines(CATALOG.en.helpIntroLines, CHANNEL_CAPABILITY_BULLETS_EN),
};

export function channelMessages(isZh: boolean): ChannelLocaleMessages {
  return isZh ? CHANNEL_MESSAGES_ZH : CHANNEL_MESSAGES_EN;
}

export function formatChannelTemplate(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (full, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : full,
  );
}
