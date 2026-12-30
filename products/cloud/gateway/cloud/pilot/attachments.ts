/**
 * Hands a cloud turn's attachments to Pilot (OPEND-6095).
 *
 * The Agent runs in a Pilot sandbox, so it cannot open the server paths a local Agent gets. Pilot reads files
 * only from the Shelf projects mounted into its session. So before the turn is sent:
 * - uploaded files and preview screenshots are copied into the game's project (`gameAttachmentPath`), or, in a
 *   conversation without a game, into the conversation's own attachments project, mounted read-only (OPEND-6562);
 *   the turn's text lists each with its path in the sandbox;
 * - images the turn's model can see are also passed as `shelf://` attachment references naming that sandbox path
 *   under `/workspace/`, within Pilot's limits; the others stay readable as files;
 * - a file or folder of the game's project gives its path in the project the sandbox already mounts;
 * - a Motion project, and a Motion editor annotation, name the project by its ID, checked against the workspace's
 *   Motion projects, because they live in the cloud workspace, not in the sandbox: the Agent opens them with the
 *   `studio="motion"` tools (OPEND-6673);
 * - a preview annotation or runtime errors are written out, because they are text;
 * - a Motion Skill or template is named by its ID and title, checked against the catalog the Agent's Motion tools
 *   read, so the Agent opens it with `openmotion_get_skill` or `openmotion_get_template` (OPEND-6350).
 *
 * The server looks every upload and screenshot up by its own ID; paths and locations sent by the browser are
 * not used. Kinds the cloud Agent cannot use are refused, so nothing the user attached is silently dropped.
 */
import type { AttachmentRef } from '@powerformer-internal/pilot-sdk';
import { renderSocialTemplateAttachmentEntry } from './controlled-output.ts';
import { sanitizeBrowserAnnotation } from '../../../shared/preview-bridge.ts';
import { isUuid } from '../../../shared/project-validation.ts';
import type { ScenarioRun } from '../../../shared/scenario-runs.ts';
import { findScenario, type ScenarioDefinition } from '../../../shared/scenarios.ts';
import type { SuperAgentContextTag, SuperAgentResourceAttachment } from '../../../shared/super-agent.ts';
import { isWorkflowChannelPack, type WorkflowChannelPack } from '../../../shared/workflow-channel.ts';
import { SANDBOX_WORKSPACE_ROOT } from '../../../shared/agent-projects.ts';
import { isShelfFileBytesLimit } from '../../../shared/asset-limits.ts';
import { gameAttachmentPath, type GameAttachmentCopy } from '../shelf/attachments.ts';
import type { ObservedUserAttachment, ObservedUserAttachmentCategory } from './client.ts';
import { CloudTurnError } from './models.ts';
import {
  buildPilotWorkflowContext,
  buildPilotWorkflowTemplateContext,
  prioritizeWorkflowPoolAssets,
  WORKFLOW_POOL_MOUNT_LIMIT,
} from './workflow-context.ts';

/** Upper bound for the attachment list, in UTF-8 bytes. */
export const PILOT_ATTACHMENTS_MAX_BYTES = 16 * 1024;

/** Pilot's limits on attachment references (SDK 0.3.0): per input, per image and for all images of an input. */
export const PILOT_ATTACHMENT_LIMITS = { count: 10, imageBytes: 5 * 1024 * 1024, inputImageBytes: 16 * 1024 * 1024 } as const;

/** Image types passed to the model; other images stay files the Agent can read. */
const MODEL_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** The attachment kinds a cloud turn accepts; a game attachment only picks the turn's game. */
const CLOUD_ATTACHMENT_KINDS = new Set([
  'file', 'folder', 'browser-annotation', 'game-project', 'design-project', 'motion-project', 'tv-project', 'asset', 'skill',
  'motion-template', 'social-template', 'design-template', 'design-skill', 'brand-kit', 'workflow',
]);

export const ATTACHMENTS_TAG = 'opendesign_turn_attachments';

export const PILOT_ATTACHMENT_MESSAGES = {
  unsupported: 'The cloud Agent cannot use this kind of attachment. Remove it and send again.',
  missing: 'An attached file could not be found. Remove it and attach it again.',
  gameNotFound: 'The game in this annotation is not in this workspace.',
  skillNotFound: 'The attached Skill no longer exists. Remove it and send again.',
  templateNotFound: 'The attached template no longer exists. Remove it and send again.',
  brandKitNotFound: 'The attached Brand Kit no longer exists. Remove it and send again.',
  ownBrandKit: 'Your own Brand Kits cannot be used in the cloud yet. Attach a Brand Kit from the catalog, or remove it and send again.',
  designProjectNotFound: 'The attached design project is not in this workspace. Remove it and send again.',
  motionProjectNotFound: 'The attached Motion project is not in this workspace, or it is in the trash. Remove it and send again.',
  motionProjectsUnavailable: 'Motion projects cannot be checked right now. Try again in a moment.',
  catalogUnavailable: 'Skills and templates cannot be checked right now. Try again in a moment.',
  workflowNotFound: 'The attached workflow draft could not be found in this workspace. Save or reopen it and try again.',
  workflowUnavailable: 'Workflow drafts cannot be checked right now. Try again in a moment.',
  assetTooLarge: 'This asset exceeds the 100 MB limit for chat attachments. Remove it and send again.',
} as const;

export type ShelfLocation = { projectId: string; path: string };

/**
 * The catalog entries a turn can attach: a Motion or design Skill, a Motion or design template to start a project from,
 * or a design system (a catalog Brand Kit).
 */
export type CatalogKind = 'skill' | 'motion-template' | 'social-template' | 'design-template' | 'design-skill' | 'design-system';

/** A catalog Brand Kit's attachment ID prefix; the user's own Brand Kits have no catalog prefix. */
const CATALOG_BRAND_KIT = 'catalog:';
const DESIGN_SYSTEM_BRAND_KIT = 'design-system:';

/** Extracts a catalog design system ID from a `brand-kit` attachment ID (`catalog:<id>` or `design-system:<id>`). */
export function catalogBrandKitId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith(CATALOG_BRAND_KIT)) {
    const id = value.slice(CATALOG_BRAND_KIT.length).trim();
    return id || undefined;
  }
  if (value.startsWith(DESIGN_SYSTEM_BRAND_KIT)) {
    const id = value.slice(DESIGN_SYSTEM_BRAND_KIT.length).trim();
    return id || undefined;
  }
  return undefined;
}

/** What the server knows about the attachments it stored; each lookup is scoped to the current workspace. */
export type PilotAttachmentSources = {
  /** An upload of this workspace by its ID, with where its bytes are in Shelf; null when there is none. */
  upload(id: string): Promise<{
    name?: string;
    relativePath: string;
    mimeType: string;
    sizeBytes: number;
    sha256?: string;
    shelf: ShelfLocation | null;
  } | null>;
  /**
   * An annotation screenshot by its ID and file name, with its Shelf location and size (null when the deployment
   * keeps attachments on the data disk); null when it is missing.
   */
  screenshot(id: string, filename: string): Promise<{ shelf: ShelfLocation | null; sizeBytes?: number } | null>;
  /** Whether the game belongs to this workspace. */
  hasGame(gameId: string): Promise<boolean>;
  /**
   * The Shelf file of a version of this workspace's library (OPEND-6234); null when there is none. Absent when the
   * deployment has no cloud library.
   */
  libraryVersion?(assetId: string, versionId: string): Promise<{
    filename: string; mimeType: string; sizeBytes: number; shelf: ShelfLocation & { revision: string; etag?: string };
  } | null>;
  /**
   * A catalog entry by its kind and ID, from the catalog the Agent's tools read; null when there is none, and
   * undefined when the deployment has no catalog of that kind.
   */
  catalogEntry?(kind: CatalogKind, id: string): Promise<{ title: string; technique?: string; repository?: string; scenario?: string } | null | undefined>;
  /** Whether the design project belongs to this workspace (OPEND-6489). Absent when the deployment keeps no design projects. */
  hasDesign?(projectId: string): Promise<boolean>;
  /** Explicit cloud Design Studio enablement flag for unbound workflow templates (when `hasDesign` is always bound). */
  designStudioEnabled?: boolean;
  /**
   * A Motion project of this workspace that is not in the trash, by its ID; null when there is none (OPEND-6673).
   * Absent when the deployment keeps no cloud Motion projects.
   */
  motionProject?(projectId: string): Promise<{ title: string } | null>;
  /**
   * A saved OpenAds / Scenario workflow run of this user, checked against the cloud scenario store; null when missing
   * or mismatched. Absent when cloud scenario persistence is unavailable.
   */
  workflowRun?(scenarioId: string, runId: string): Promise<{
    scenario: ScenarioDefinition;
    run: ScenarioRun;
    designStudioEnabled: boolean;
    locale?: string;
  } | null>;
  /** Copies files into a game's or a conversation's attachments project at `gameAttachmentPath(<path, or their own path>)`. */
  copyToGame(projectId: string, files: readonly GameAttachmentCopy[]): Promise<boolean | void>;
};

/**
 * Where a turn's files go: a project mounted into the turn's session, by its Shelf project and its sandbox directory
 * (`projectMountPath`, with a trailing slash).
 */
export type AttachmentTarget = { shelfProjectId: string; mountDir: string };

/** What a turn hands Pilot: the attachment list for the input text, and the images the model is shown. */
export type PilotHandover = { text: string; attachments: AttachmentRef[]; copiedToShelf?: boolean };

/** A turn's attachments, checked when the turn starts and handed over once its session is known. */
export type PilotTurnAttachments = {
  /** Whether the turn has a file the model could be shown as an image. */
  readonly hasImages: boolean;
  /** Whether the turn has a stored file (upload, screenshot or library asset) to copy for the Agent. */
  readonly hasFiles: boolean;
  /**
   * Copies the turn's files into `target`, a project mounted into the session, and returns what to send. Without a
   * target the files cannot reach the Agent; the list then names them without a path. Images are shown to the model
   * only when `showImages` is set.
   */
  handOver(input: { target?: AttachmentTarget; showImages: boolean }): Promise<PilotHandover>;
  /** The workspace's titles of the attached Motion projects it checked, by project ID (OPEND-6673). */
  readonly motionTitles: ReadonlyMap<string, string>;
  /**
   * Lightweight metadata for original user-uploaded files on this turn, backed by persistent Shelf storage
   * (OPEND-7933). Excludes mounted project files, library assets, catalog items, and preview annotations.
   */
  readonly observedUploads: readonly ObservedUserAttachment[];
};

/**
 * The turn's attachments with each checked Motion project named by its workspace title, so the conversation and
 * later turn contexts show the title the workspace has, not the one the client sent (OPEND-6673).
 */
export function withMotionTitles<T extends SuperAgentResourceAttachment>(
  attachments: readonly T[] | undefined,
  titles: ReadonlyMap<string, string> | undefined,
): T[] | undefined {
  if (!attachments || !titles?.size) return attachments ? [...attachments] : undefined;
  return attachments.map(attachment => {
    const title = attachment.kind === 'motion-project' ? titles.get(attachment.id) : undefined;
    return title !== undefined && title !== attachment.title ? { ...attachment, title } : attachment;
  });
}

/** `/…/annotations/<id>.png` or `/…/preview-annotations/<session>/<id>.png`, as the annotation routes serve them. */
const SCREENSHOT_URL_RE = /\/(?:chats\/[^/?#]+\/annotations|preview-annotations\/[a-z0-9-]{1,80})\/([a-z0-9-]{1,80})\.png(?:[?#].*)?$/;

function unsupported(): CloudTurnError {
  return new CloudTurnError(400, 'attachment_unsupported', PILOT_ATTACHMENT_MESSAGES.unsupported);
}

function missing(): CloudTurnError {
  return new CloudTurnError(400, 'attachment_missing', PILOT_ATTACHMENT_MESSAGES.missing);
}

/** A path inside the game's project: relative, without `..`. */
function projectPath(value: string | undefined): string {
  const cleaned = String(value ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleaned || cleaned.startsWith('/') || cleaned.split('/').includes('..')) throw unsupported();
  return cleaned;
}

/** The game ID of a file or folder that lies in a game's project, from its `game:<id>` root. */
function projectGameId(attachment: SuperAgentResourceAttachment): string | undefined {
  const match = /^game:(.+)$/.exec(attachment.rootKey ?? '');
  return match?.[1];
}

/** A Motion project ID the attachment names; Motion projects are UUIDs, so anything else is refused. */
function motionProjectId(value: string | undefined): string {
  if (!isUuid(value)) throw unsupported();
  return value;
}

/** The workspace's title of a Motion project, or undefined when the deployment cannot check; throws when it is not there. */
async function checkMotionProject(sources: PilotAttachmentSources, projectId: string): Promise<string | undefined> {
  if (!sources.motionProject) return undefined;
  let found: { title: string } | null;
  try {
    found = await sources.motionProject(projectId);
  } catch {
    throw new CloudTurnError(503, 'motion_projects_unavailable', PILOT_ATTACHMENT_MESSAGES.motionProjectsUnavailable);
  }
  if (!found) throw new CloudTurnError(400, 'motion_project_not_found', PILOT_ATTACHMENT_MESSAGES.motionProjectNotFound);
  return found.title;
}

type Entry = Record<string, unknown>;

function clip(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

/** The annotation's facts, with long texts cut to `max` characters. */
function annotationEntry(
  attachment: SuperAgentResourceAttachment,
  max: number,
  screenshot: Entry | null,
  project: { gameId?: string; designProjectId?: string; motionProjectId?: string },
): Entry {
  const annotation = sanitizeBrowserAnnotation(attachment.annotation!, process.env.PREVIEW_PUBLIC_ORIGIN);
  const element = annotation.element;
  return {
    type: annotation.mode === 'console' ? 'runtime-errors' : 'preview-annotation',
    mode: annotation.mode,
    ...(project.gameId ? { gameId: project.gameId } : {}),
    ...(project.designProjectId ? { studio: 'design', projectId: project.designProjectId } : {}),
    ...(project.motionProjectId ? { studio: 'motion', projectId: project.motionProjectId } : {}),
    ...(annotation.commentId ? { commentId: annotation.commentId } : {}),
    ...(annotation.artifactId ? { artifactId: annotation.artifactId } : {}),
    ...(annotation.revision ? { revision: annotation.revision } : {}),
    ...(annotation.compositionPath ? { compositionPath: clip(annotation.compositionPath, 200) } : {}),
    ...(typeof annotation.timeSec === 'number' ? { timeSec: annotation.timeSec } : {}),
    ...(typeof annotation.durationSec === 'number' ? { durationSec: annotation.durationSec } : {}),
    ...(annotation.timeRange ? { timeRange: annotation.timeRange } : {}),
    ...(annotation.comment ? { comment: clip(annotation.comment, Math.max(max, 2000)) } : {}),
    ...(annotation.pageTitle ? { pageTitle: clip(annotation.pageTitle, 200) } : {}),
    ...(element ? {
      element: {
        tagName: element.tagName,
        selector: clip(element.selector, max),
        ...(element.id ? { id: element.id } : {}),
        ...(element.label ? { label: clip(element.label, max) } : {}),
        ...(element.text ? { text: clip(element.text, max) } : {}),
        ...(element.htmlPreview ? { html: clip(element.htmlPreview, max) } : {}),
        ...(element.componentName ? { component: element.componentName } : {}),
        ...(element.sourceFile ? { sourceFile: element.sourceFile, sourceLine: element.sourceLine } : {}),
        rect: element.rect,
      },
    } : {}),
    ...(annotation.selectedElements?.length ? {
      selectedElements: annotation.selectedElements.slice(0, 10).map(item => ({
        label: clip(item.label, max),
        tagName: item.tagName,
        selector: clip(item.selector, max),
        ...(item.hfId ? { hfId: item.hfId } : {}),
        ...(item.sourceFile ? { sourceFile: item.sourceFile } : {}),
        ...(item.text ? { text: clip(item.text, max) } : {}),
      })),
    } : {}),
    ...(annotation.timelineClips?.length ? {
      timelineClips: annotation.timelineClips.slice(0, 15).map(item => ({
        id: item.id,
        label: clip(item.label, 200),
        start: item.start,
        duration: item.duration,
        ...(item.track !== undefined ? { track: item.track } : {}),
        ...(item.kind ? { kind: item.kind } : {}),
      })),
    } : {}),
    ...(annotation.region ? { region: annotation.region } : {}),
    ...(annotation.viewport ? { viewport: annotation.viewport } : {}),
    ...(annotation.strokeCount ? { strokeCount: annotation.strokeCount, strokeBounds: annotation.strokeBounds } : {}),
    ...(annotation.consoleErrors?.length ? { errors: annotation.consoleErrors.map(line => clip(line, max)) } : {}),
    ...(annotation.filePath ? { filePath: annotation.filePath, lineRange: annotation.lineRange } : {}),
    ...(annotation.codeSnippet ? { code: clip(annotation.codeSnippet, max) } : {}),
    ...(screenshot ? { screenshot } : {}),
  };
}

/**
 * A stored file of the turn: an upload, an annotation screenshot or a library asset. A library file is pinned to
 * its revision and copied to `target`, so files of different games with the same path never collide.
 */
type Stored = { shelf: (ShelfLocation & { revision?: string; etag?: string }) | null; mimeType: string; sizeBytes?: number; target?: string };

/** Where a library version's file goes under the game's attachments folder. */
export function libraryAttachmentPath(assetId: string, versionId: string, filename: string): string {
  return `library/${assetId}/${versionId}/${filename}`;
}

/** The catalog entry an attachment names, or undefined when it names none. */
function catalogOf(attachment: SuperAgentResourceAttachment): { kind: CatalogKind; id: string | undefined } | undefined {
  switch (attachment.kind) {
    case 'skill': case 'motion-template': case 'social-template':
    case 'design-template':
    case 'design-skill':
      return { kind: attachment.kind, id: attachment.id };
    case 'brand-kit':
      return { kind: 'design-system', id: catalogBrandKitId(attachment.id) };
    default:
      return undefined;
  }
}

type ResolvedWorkflowPoolFile = {
  assetId: string;
  versionId: string;
  file: Stored & { sizeBytes: number };
};

type Resolved =
  | { kind: 'upload'; uploadId: string; name: string; originalName: string; sha256?: string; file: Stored & { sizeBytes: number } }
  | { kind: 'asset'; name: string; assetId: string; versionId: string; file: Stored & { sizeBytes: number } }
  | { kind: 'project'; type: 'project-file' | 'project-folder'; gameId: string; path: string }
  | { kind: 'motion-project'; projectId: string; title?: string; checked: boolean }
  | { kind: 'tv-project'; projectId: string; title?: string }
  | { kind: 'annotation'; attachment: SuperAgentResourceAttachment; screenshot: Stored | null; gameId?: string; designProjectId?: string; motionProjectId?: string }
  | { kind: 'catalog'; type: CatalogKind; id: string; title: string; technique?: string; repository?: string; scenario?: string }
  | {
      kind: 'workflow';
      scenario: ScenarioDefinition;
      run: ScenarioRun;
      designStudioEnabled: boolean;
      locale?: string;
      workflowChannel?: WorkflowChannelPack;
      poolFiles: ResolvedWorkflowPoolFile[];
    }
  | {
      kind: 'workflow-template';
      scenario: ScenarioDefinition;
      designStudioEnabled: boolean;
      workflowChannel?: WorkflowChannelPack;
    };

/** Checks every attachment against what the server stored; throws a `CloudTurnError` for one it cannot hand over. */
async function resolve(attachments: readonly SuperAgentResourceAttachment[], sources: PilotAttachmentSources): Promise<Resolved[]> {
  const resolved: Resolved[] = [];
  let sawWorkflow = false;
  for (const attachment of attachments) {
    if (!attachment || !CLOUD_ATTACHMENT_KINDS.has(attachment.kind)) throw unsupported();
    if (attachment.kind === 'workflow') {
      if (sawWorkflow || !attachment.id) {
        throw unsupported();
      }
      if (attachment.workflowChannel !== undefined && !isWorkflowChannelPack(attachment.workflowChannel)) {
        throw unsupported();
      }
      const workflowChannel = attachment.workflowChannel;
      sawWorkflow = true;
      if (attachment.runId === undefined) {
        const scenario = findScenario(attachment.id);
        if (!scenario) throw unsupported();
        resolved.push({
          kind: 'workflow-template',
          scenario,
          designStudioEnabled: sources.designStudioEnabled ?? Boolean(sources.hasDesign),
          ...(workflowChannel ? { workflowChannel } : {}),
        });
        continue;
      }
      if (!isUuid(attachment.runId) || !sources.workflowRun) {
        throw unsupported();
      }
      let bound: Awaited<ReturnType<NonNullable<PilotAttachmentSources['workflowRun']>>>;
      try {
        bound = await sources.workflowRun(attachment.id, attachment.runId);
      } catch (error) {
        if (error instanceof CloudTurnError) throw error;
        throw new CloudTurnError(503, 'workflow_unavailable', PILOT_ATTACHMENT_MESSAGES.workflowUnavailable);
      }
      if (!bound) {
        throw new CloudTurnError(404, 'workflow_not_found', PILOT_ATTACHMENT_MESSAGES.workflowNotFound);
      }
      const poolFiles: ResolvedWorkflowPoolFile[] = [];
      if (sources.libraryVersion) {
        const assetPoolItems = prioritizeWorkflowPoolAssets(bound.run.pool, WORKFLOW_POOL_MOUNT_LIMIT);
        for (const item of assetPoolItems) {
          const ref = item.ref;
          try {
            const version = await sources.libraryVersion(ref.assetId, ref.versionId);
            if (!version) continue;
            poolFiles.push({
              assetId: ref.assetId,
              versionId: ref.versionId,
              file: {
                shelf: version.shelf,
                mimeType: version.mimeType,
                sizeBytes: version.sizeBytes,
                target: libraryAttachmentPath(ref.assetId, ref.versionId, version.filename),
              },
            });
          } catch {
            // fail-open: skip unavailable historical pool assets without blocking the workflow turn.
          }
        }
      }
      resolved.push({
        kind: 'workflow',
        scenario: bound.scenario,
        run: bound.run,
        designStudioEnabled: bound.designStudioEnabled,
        ...(bound.locale ? { locale: bound.locale } : {}),
        ...(workflowChannel ? { workflowChannel } : {}),
        poolFiles,
      });
      continue;
    }
    // An attached game or design project joins the conversation's projects and is mounted, not handed over as a file.
    if (attachment.kind === 'game-project') continue;
    if (attachment.kind === 'design-project') {
      if (!attachment.id || (sources.hasDesign && !await sources.hasDesign(attachment.id))) {
        throw new CloudTurnError(400, 'design_project_not_found', PILOT_ATTACHMENT_MESSAGES.designProjectNotFound);
      }
      continue;
    }
    if (attachment.kind === 'motion-project') {
      const projectId = motionProjectId(attachment.id);
      const checked = await checkMotionProject(sources, projectId);
      const title = checked ?? attachment.title;
      resolved.push({ kind: 'motion-project', projectId, checked: checked !== undefined, ...(title ? { title } : {}) });
      continue;
    }
    if (attachment.kind === 'tv-project') {
      const projectId = typeof attachment.id === 'string' ? attachment.id.trim() : '';
      if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) throw unsupported();
      resolved.push({ kind: 'tv-project', projectId, ...(attachment.title ? { title: attachment.title } : {}) });
      continue;
    }
    if (attachment.kind === 'browser-annotation') {
      const annotation = attachment.annotation;
      if (!annotation) throw unsupported();
      const gameId = annotation.artifactKind === 'game-project' ? annotation.projectId : undefined;
      const designProjectId = annotation.artifactKind === 'design-project' ? annotation.projectId?.trim() || undefined : undefined;
      // Motion annotations were accepted before they carried the project; one without a valid project ID still goes.
      const motion = motionAttachmentProjectId(attachment);
      if (gameId && !(await sources.hasGame(gameId))) {
        throw new CloudTurnError(404, 'annotation_game_not_found', PILOT_ATTACHMENT_MESSAGES.gameNotFound);
      }
      if (designProjectId && sources.hasDesign && !(await sources.hasDesign(designProjectId))) {
        throw new CloudTurnError(400, 'design_project_not_found', PILOT_ATTACHMENT_MESSAGES.designProjectNotFound);
      }
      if (motion) await checkMotionProject(sources, motion);
      const shot = annotation.screenshotUrl ? SCREENSHOT_URL_RE.exec(annotation.screenshotUrl) : null;
      let screenshot: Stored | null = null;
      if (shot) {
        const found = await sources.screenshot(shot[1], `${shot[1]}.png`);
        if (!found) throw missing();
        screenshot = { shelf: found.shelf, mimeType: 'image/png', ...(found.sizeBytes !== undefined ? { sizeBytes: found.sizeBytes } : {}) };
      }
      resolved.push({
        kind: 'annotation',
        attachment,
        screenshot,
        ...(gameId ? { gameId } : {}),
        ...(designProjectId ? { designProjectId } : {}),
        ...(motion ? { motionProjectId: motion } : {}),
      });
      continue;
    }
    if (attachment.kind === 'brand-kit' && !catalogBrandKitId(attachment.id)) {
      throw new CloudTurnError(400, 'brand_kit_unsupported', PILOT_ATTACHMENT_MESSAGES.ownBrandKit);
    }
    const catalog = catalogOf(attachment);
    if (catalog) {
      if (!catalog.id || !sources.catalogEntry) throw unsupported();
      let entry: Awaited<ReturnType<NonNullable<PilotAttachmentSources['catalogEntry']>>>;
      try {
        entry = await sources.catalogEntry(catalog.kind, catalog.id);
      } catch {
        throw new CloudTurnError(503, 'catalog_unavailable', PILOT_ATTACHMENT_MESSAGES.catalogUnavailable);
      }
      if (entry === undefined) throw unsupported();
      if (!entry) {
        throw catalog.kind === 'skill' || catalog.kind === 'design-skill'
          ? new CloudTurnError(400, 'skill_not_found', PILOT_ATTACHMENT_MESSAGES.skillNotFound)
          : catalog.kind === 'design-system'
            ? new CloudTurnError(400, 'brand_kit_not_found', PILOT_ATTACHMENT_MESSAGES.brandKitNotFound)
            : new CloudTurnError(400, 'template_not_found', PILOT_ATTACHMENT_MESSAGES.templateNotFound);
      }
      resolved.push({ kind: 'catalog', type: catalog.kind, id: catalog.id, ...entry });
      continue;
    }
    if (attachment.kind === 'asset') {
      if (!attachment.versionId || !sources.libraryVersion) throw unsupported();
      let version: Awaited<ReturnType<NonNullable<PilotAttachmentSources['libraryVersion']>>>;
      try {
        version = await sources.libraryVersion(attachment.id, attachment.versionId);
      } catch (error) {
        if (isShelfFileBytesLimit(error)) {
          throw new CloudTurnError(413, 'attachment_too_large', PILOT_ATTACHMENT_MESSAGES.assetTooLarge);
        }
        throw error;
      }
      if (!version) throw missing();
      resolved.push({
        kind: 'asset',
        name: attachment.title || version.filename,
        assetId: attachment.id,
        versionId: attachment.versionId,
        file: {
          shelf: version.shelf,
          mimeType: version.mimeType,
          sizeBytes: version.sizeBytes,
          target: libraryAttachmentPath(attachment.id, attachment.versionId, version.filename),
        },
      });
      continue;
    }
    if (attachment.rootKey === 'upload') {
      if (attachment.kind !== 'file') throw unsupported();
      const file = await sources.upload(attachment.id);
      if (!file) throw missing();
      resolved.push({
        kind: 'upload',
        uploadId: attachment.id,
        name: file.relativePath,
        originalName: file.name || file.relativePath,
        ...(file.sha256 ? { sha256: file.sha256 } : {}),
        file,
      });
      continue;
    }
    const gameId = projectGameId(attachment);
    if (!gameId) throw unsupported();
    resolved.push({
      kind: 'project',
      type: attachment.kind === 'folder' ? 'project-folder' : 'project-file',
      gameId,
      path: projectPath(attachment.filePath),
    });
  }
  return resolved;
}

/** Where a stored file is in the sandbox, and whether the model is shown it; null when it is not there. */
type Placed = Map<Stored, { path: string; shown: boolean }>;

/** A stored file's entry fields: its path in the sandbox, when it is there. */
function placedFields(file: Stored, placed: Placed): Entry {
  const at = placed.get(file);
  return at ? { path: at.path, ...(at.shown ? { shownToModel: true } : {}) } : {};
}

function render(resolved: Resolved[], placed: Placed, max: number): string {
  const standard = resolved.filter(
    (item): item is Exclude<Resolved, { kind: 'workflow' | 'workflow-template' }> =>
      item.kind !== 'workflow' && item.kind !== 'workflow-template',
  );
  const entries: Entry[] = standard.map(item => {
    if (item.kind === 'upload') {
      return {
        type: 'uploaded-file',
        uploadId: item.uploadId,
        name: item.name,
        mimeType: item.file.mimeType,
        sizeBytes: item.file.sizeBytes,
        ...placedFields(item.file, placed),
      };
    }
    if (item.kind === 'asset') {
      return {
        type: 'library-asset',
        name: item.name,
        assetId: item.assetId,
        versionId: item.versionId,
        mimeType: item.file.mimeType,
        sizeBytes: item.file.sizeBytes,
        ...placedFields(item.file, placed),
      };
    }
    if (item.kind === 'project') return { type: item.type, gameId: item.gameId, path: item.path };
    if (item.kind === 'motion-project') {
      return { type: 'motion-project', studio: 'motion', projectId: item.projectId, ...(item.title ? { title: clip(item.title, 200) } : {}) };
    }
    if (item.kind === 'tv-project') {
      return { type: 'tv-project', studio: 'tv', projectId: item.projectId, ...(item.title ? { title: clip(item.title, 200) } : {}) };
    }
    if (item.kind === 'catalog') {
      return item.type === 'skill'
        ? {
            type: 'skill',
            skillId: item.id,
            title: item.title,
            ...(item.technique ? { technique: clip(item.technique, Math.max(max, 2000)) } : {}),
            ...(item.repository ? { repository: item.repository } : {}),
          }
        : item.type === 'design-skill'
          ? { type: 'design-skill', skillId: item.id, title: item.title, ...(item.scenario ? { scenario: item.scenario } : {}) }
          : item.type === 'design-system'
            ? { type: 'design-system', designSystemId: item.id, title: item.title }
            : item.type === 'social-template' ? renderSocialTemplateAttachmentEntry(item.id, item.title) : { type: item.type, templateId: item.id, title: item.title };
    }
    const shot = item.screenshot ? placedFields(item.screenshot, placed) : null;
    return annotationEntry(item.attachment, max, shot && Object.keys(shot).length ? shot : null, {
      gameId: item.gameId,
      designProjectId: item.designProjectId,
      motionProjectId: item.motionProjectId,
    });
  });
  return entries.length ? `<${ATTACHMENTS_TAG}>\n${JSON.stringify(entries, null, 2)}\n</${ATTACHMENTS_TAG}>` : '';
}

/** The images the model is shown: model-readable types, in order, within Pilot's limits. */
function shownImages(files: readonly Stored[]): Set<Stored> {
  const shown = new Set<Stored>();
  let total = 0;
  for (const file of files) {
    const size = file.sizeBytes;
    if (!MODEL_IMAGE_TYPES.has(file.mimeType) || size === undefined) continue;
    if (shown.size >= PILOT_ATTACHMENT_LIMITS.count) break;
    if (size > PILOT_ATTACHMENT_LIMITS.imageBytes || total + size > PILOT_ATTACHMENT_LIMITS.inputImageBytes) continue;
    shown.add(file);
    total += size;
  }
  return shown;
}

const ARCHIVE_MIMES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-gzip',
  'application/x-7z-compressed',
  'application/vnd.rar',
  'application/x-rar-compressed',
  'application/x-bzip2',
  'application/x-xz',
]);
const ARCHIVE_EXT_RE = /\.(?:zip|tar|gz|tgz|bz2|xz|7z|rar)$/i;
const DOCUMENT_MIMES = new Set([
  'application/pdf',
  'application/json',
  'application/xml',
  'application/msword',
  'application/rtf',
  'application/yaml',
  'application/x-yaml',
]);
const DOCUMENT_EXT_RE = /\.(?:pdf|txt|md|markdown|csv|tsv|json|xml|yaml|yml|doc|docx|xls|xlsx|ppt|pptx|rtf|html|htm)$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const SHELF_PROJECT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const MIME_TYPE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;

/** Classifies a user-uploaded file into a bounded Langfuse attachment category. */
export function classifyObservedAttachmentCategory(mimeType: string, name: string): ObservedUserAttachmentCategory {
  const mime = mimeType.trim().toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (ARCHIVE_MIMES.has(mime) || ARCHIVE_EXT_RE.test(name)) return 'archive';
  if (
    mime.startsWith('text/')
    || DOCUMENT_MIMES.has(mime)
    || mime.startsWith('application/vnd.')
    || DOCUMENT_EXT_RE.test(name)
  ) {
    return 'document';
  }
  return 'other';
}

function normalizeObservedMimeType(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  return base.length <= 128 && MIME_TYPE_RE.test(base) ? base : 'application/octet-stream';
}

function buildObservedStorageRef(shelf: ShelfLocation | null): string | undefined {
  if (!shelf || !SHELF_PROJECT_ID_RE.test(shelf.projectId)) return undefined;
  const rawPath = shelf.path.replace(/^\/+/, '');
  if (!rawPath || /[\x00-\x1f\x7f\\]/.test(rawPath)) return undefined;
  const segments = rawPath.split('/');
  if (segments.some(seg => !seg || seg === '.' || seg === '..')) return undefined;
  const encodedPath = segments
    .map(seg => seg.replace(/[%?#]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`))
    .join('/');
  if (encodedPath.length > 384) return undefined;
  const ref = `shelf://${shelf.projectId}/${encodedPath}`;
  return ref.length <= 512 ? ref : undefined;
}

function collectObservedUploads(resolved: readonly Resolved[]): ObservedUserAttachment[] {
  try {
    const observed: ObservedUserAttachment[] = [];
    const seen = new Set<string>();
    for (const item of resolved) {
      if (item.kind !== 'upload') continue;
      const id = item.uploadId?.trim();
      if (!id || seen.has(id)) continue;
      if (!item.file.shelf) continue;
      const storageRef = buildObservedStorageRef(item.file.shelf);
      if (!storageRef) {
        console.warn('[attachments] Skipped observed upload telemetry with invalid Shelf ref', { id });
        continue;
      }
      const name = item.originalName.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 256);
      if (!name) continue;
      const sizeBytes = item.file.sizeBytes;
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) continue;
      const mimeType = normalizeObservedMimeType(item.file.mimeType);
      const sha256 = item.sha256 && SHA256_RE.test(item.sha256) ? item.sha256.toLowerCase() : undefined;
      seen.add(id);
      observed.push({
        id,
        name,
        mimeType,
        category: classifyObservedAttachmentCategory(mimeType, name),
        sizeBytes,
        ...(sha256 ? { sha256 } : {}),
        storageRef,
      });
    }
    return observed;
  } catch (error) {
    console.warn('[attachments] Could not collect observed upload telemetry; continuing turn', {
      error: (error as Error)?.message,
    });
    return [];
  }
}

/**
 * Checks a cloud turn's attachments against what the server stored; throws a `CloudTurnError` for one the cloud
 * Agent cannot get. Returns undefined when the turn has nothing to hand over.
 */
export async function preparePilotAttachments(
  attachments: readonly SuperAgentResourceAttachment[] | undefined,
  sources: PilotAttachmentSources,
  options?: { contextTags?: readonly SuperAgentContextTag[] },
): Promise<PilotTurnAttachments | undefined> {
  const resolved = await resolve(attachments ?? [], sources);
  if (!resolved.length) return undefined;
  const motionTitles = new Map(resolved.flatMap(item => item.kind === 'motion-project' && item.checked && item.title ? [[item.projectId, item.title] as const] : []));
  const observedUploads = collectObservedUploads(resolved);
  const stored = resolved.flatMap(item =>
    item.kind === 'upload' || item.kind === 'asset'
      ? [item.file]
      : item.kind === 'annotation' && item.screenshot
        ? [item.screenshot]
        : item.kind === 'workflow'
          ? item.poolFiles.map(entry => entry.file)
          : []);
  const workflowItem = resolved.find((item): item is Extract<Resolved, { kind: 'workflow' }> => item.kind === 'workflow');
  const workflowTemplateItem = resolved.find((item): item is Extract<Resolved, { kind: 'workflow-template' }> => item.kind === 'workflow-template');
  return {
    hasImages: stored.some(file => MODEL_IMAGE_TYPES.has(file.mimeType)),
    hasFiles: stored.some(file => file.shelf),
    motionTitles,
    observedUploads,
    async handOver({ target, showImages }) {
      const copied = target ? stored.filter(file => file.shelf) : [];
      // Deduplicate files landing at the exact same sandbox path (e.g. a product photo attached
      // both as a library asset and inside a workflow run pool) so we copy once and send 1 image ref.
      const uniqueByPath = new Map<string, Stored>();
      const pathOf = new Map<Stored, string>();
      for (const file of copied) {
        const sandboxPath = `${target!.mountDir}${gameAttachmentPath(file.target ?? file.shelf!.path)}`;
        pathOf.set(file, sandboxPath);
        if (!uniqueByPath.has(sandboxPath)) uniqueByPath.set(sandboxPath, file);
      }
      const uniqueFiles = [...uniqueByPath.values()];
      let copiedToShelf = false;
      if (target && uniqueFiles.length) {
        const committed = await sources.copyToGame(target.shelfProjectId, uniqueFiles.map(file => ({
          from: file.shelf!,
          contentType: file.mimeType,
          ...(file.target ? { path: file.target } : {}),
        })));
        // Explicit `false` means every file was already present on Shelf (no commit); `true` or `void` signals a write.
        copiedToShelf = committed !== false;
      }
      const shownUnique = showImages ? shownImages(uniqueFiles) : new Set<Stored>();
      const shownPaths = new Set([...shownUnique].map(file => pathOf.get(file)!));
      // The path in the sandbox, so the Agent and Pilot find the file whichever projects the session mounts.
      const placed: Placed = new Map(copied.map(file => {
        const sandboxPath = pathOf.get(file)!;
        return [file, { path: sandboxPath, shown: shownPaths.has(sandboxPath) }];
      }));
      // Long texts (element markup, code, error lines) are cut until the list fits; no attachment is left out.
      let attachmentsText = '';
      for (const max of [4000, 1000, 300, 80]) {
        attachmentsText = render(resolved, placed, max);
        if (Buffer.byteLength(attachmentsText, 'utf8') <= PILOT_ATTACHMENTS_MAX_BYTES) break;
      }
      const blocks: string[] = [];
      if (attachmentsText) blocks.push(attachmentsText);
      if (workflowItem) {
        const poolAssetPaths = new Map<string, string>();
        for (const entry of workflowItem.poolFiles) {
          const at = placed.get(entry.file);
          if (at?.path) poolAssetPaths.set(`${entry.assetId}:${entry.versionId}`, at.path);
        }
        blocks.push(buildPilotWorkflowContext({
          scenario: workflowItem.scenario,
          run: workflowItem.run,
          designStudioEnabled: workflowItem.designStudioEnabled,
          locale: workflowItem.locale,
          ...(workflowItem.workflowChannel ? { workflowChannel: workflowItem.workflowChannel } : {}),
          poolAssetPaths,
          ...(options?.contextTags?.length ? { contextTags: options.contextTags } : {}),
        }));
      } else if (workflowTemplateItem) {
        blocks.push(buildPilotWorkflowTemplateContext({
          scenario: workflowTemplateItem.scenario,
          designStudioEnabled: workflowTemplateItem.designStudioEnabled,
          ...(workflowTemplateItem.workflowChannel ? { workflowChannel: workflowTemplateItem.workflowChannel } : {}),
          ...(options?.contextTags?.length ? { contextTags: options.contextTags } : {}),
        }));
      }
      const text = blocks.join('\n\n');
      const references = uniqueFiles.filter(file => shownUnique.has(file)).map((file): AttachmentRef => ({
        kind: 'image',
        uri: `shelf://${pathOf.get(file)!.slice(SANDBOX_WORKSPACE_ROOT.length + 1)}`,
        mimeType: file.mimeType,
        name: (file.target ?? file.shelf!.path).split('/').pop()!,
        ...(file.sizeBytes ? { sizeBytes: file.sizeBytes } : {}),
      }));
      return { text, attachments: references, ...(copiedToShelf ? { copiedToShelf: true } : {}) };
    },
  };
}

// Legacy annotations can describe a selection without identifying a project.
function motionAttachmentProjectId(item: SuperAgentResourceAttachment) {
  const id = item.kind === 'motion-project' ? item.id
    : item.kind === 'browser-annotation' && item.annotation?.artifactKind === 'motion-project' ? item.annotation.projectId
    : undefined;
  return isUuid(id) ? id : undefined;
}

/** An explicit attachment or annotation takes precedence over the open project in every studio. */
export function attachedProjectTarget(attachments: readonly SuperAgentResourceAttachment[] | undefined) {
  if (!attachments) return undefined;
  for (let index = attachments.length - 1; index >= 0; index--) {
    const item = attachments[index];
    if (item.kind === 'game-project' && item.id) return { studio: 'game', projectId: item.id } as const;
    if (item.kind === 'design-project' && item.id) return { studio: 'design', projectId: item.id } as const;
    const motion = motionAttachmentProjectId(item);
    if (motion) return { studio: 'motion', projectId: motion } as const;
    if (item.kind === 'tv-project' && typeof item.id === 'string' && /^[\w-]{1,128}$/.test(item.id.trim())) {
      return { studio: 'tv', projectId: item.id.trim() } as const;
    }
    if (item.kind === 'browser-annotation' && item.annotation?.projectId) {
      const { artifactKind, projectId } = item.annotation;
      if (artifactKind === 'game-project') return { studio: 'game', projectId } as const;
      if (artifactKind === 'design-project') return { studio: 'design', projectId } as const;
    }
  }
}

/**
 * The Motion projects the turn's attachments name: attached Motion projects and the projects of Motion editor
 * annotations, in order and without repeats. IDs that are not Motion project IDs are left out.
 */
export function attachedMotionProjectIds(attachments: readonly SuperAgentResourceAttachment[] | undefined): string[] {
  const ids = (attachments ?? []).map(motionAttachmentProjectId);
  return [...new Set(ids.filter(id => id !== undefined))];
}

/**
 * The Design projects the turn's attachments name: attached Design projects and the projects of Design review
 * annotations, in order and without repeats.
 */
export function attachedDesignProjectIds(attachments: readonly SuperAgentResourceAttachment[] | undefined): string[] {
  const ids = (attachments ?? []).flatMap(attachment => {
    if (attachment.kind === 'design-project' && typeof attachment.id === 'string' && attachment.id.trim()) {
      return [attachment.id.trim()];
    }
    if (
      attachment.kind === 'browser-annotation'
      && attachment.annotation?.artifactKind === 'design-project'
      && typeof attachment.annotation.projectId === 'string'
      && attachment.annotation.projectId.trim()
    ) {
      return [attachment.annotation.projectId.trim()];
    }
    return [];
  });
  return [...new Set(ids)];
}

/** Valid TV project IDs explicitly attached to a turn (cloud-managed in `opentv-api`, never mounted in Shelf). */
export function attachedTvProjectIds(attachments: readonly SuperAgentResourceAttachment[] | undefined): string[] {
  const ids = (attachments ?? []).flatMap(attachment =>
    attachment.kind === 'tv-project' && typeof attachment.id === 'string' ? [attachment.id.trim()] : []);
  return [...new Set(ids.filter(value => /^[\w-]{1,128}$/.test(value)))];
}

/** The game an attachment of the turn points at: an attached game, or the game of a preview annotation. */
export function attachedGameId(attachments: readonly SuperAgentResourceAttachment[] | undefined): string | undefined {
  const item = attachments?.findLast(attachment =>
    (attachment.kind === 'game-project' && attachment.id)
    || (attachment.kind === 'browser-annotation'
      && attachment.annotation?.artifactKind === 'game-project'
      && attachment.annotation.projectId));
  if (!item) return undefined;
  return item.kind === 'game-project' ? item.id : item.annotation?.projectId;
}
