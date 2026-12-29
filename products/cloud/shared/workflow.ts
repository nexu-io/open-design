import { fontCatalogResource } from './font-catalog.ts';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export { workflowEntryGuide } from './workflow-entry.js';

export const workflowRegistry = {
  production: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/workflows/production.md',
      intake: 'skills/openmotion-video/references/shared/intake.md',
      templates: 'skills/openmotion-video/references/shared/templates.md',
      production: 'skills/openmotion-video/references/shared/production.md',
      verification: 'skills/openmotion-video/references/shared/verification.md',
      context: 'skills/openmotion-video/references/shared/context.md',
      native: 'skills/openmotion-video/references/shared/native.md',
      edit: 'skills/openmotion-video/references/shared/edit.md',
      portable: 'skills/openmotion-video/references/shared/portable-project.md',
      materials: 'skills/openmotion-video/references/shared/materials.md',
      transcripts: 'docs/transcripts.md',
      decisions: 'skills/openmotion-video/references/shared/decisions.md',
      review: 'skills/openmotion-video/references/shared/review.md',
      sound: 'skills/openmotion-video/references/shared/sound.md',
      // Provider guides live in openmotion-media; these production sections keep older resource URIs working.
      account: 'skills/openmotion-media/references/providers/account.md',
      compatible: 'skills/openmotion-media/references/providers/compatible.md',
      fal: 'skills/openmotion-media/references/providers/fal.md',
      opendesign: 'skills/openmotion-media/references/providers/opendesign.md',
      atlascloud: 'skills/openmotion-media/references/providers/atlascloud.md',
      wavespeed: 'skills/openmotion-media/references/providers/wavespeed.md',
      typography: 'skills/openmotion-video/references/shared/typography.md',
      fonts: 'skills/openmotion-video/references/shared/fonts.md',
      reference: 'skills/openmotion-video/references/shared/reference-video.md',
    },
  },
  video: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/SKILL.md',
    },
  },
  director: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/workflows/director.md',
      actions: 'skills/openmotion-video/references/director/action-script.md',
      craft: 'skills/openmotion-video/references/director/motion-craft.md',
      phrases: 'skills/openmotion-video/references/director/motion-phrases.md',
      decisions: 'skills/openmotion-video/references/shared/decisions.md',
      sound: 'skills/openmotion-video/references/director/sound-narrative.md',
      review: 'skills/openmotion-video/references/shared/review.md',
      examples: 'skills/openmotion-video/references/director/examples.md',
    },
  },
  template: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/workflows/template-to-video.md',
      unchanged: 'skills/openmotion-video/references/template-to-video/unchanged-export.md',
      firstuse: 'skills/openmotion-video/references/template-to-video/first-use.md',
      recipes: 'skills/openmotion-video/references/template-to-video/recipes.md',
      adaptation: 'skills/openmotion-video/references/template-to-video/adaptation.md',
    },
  },
  recreate: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/workflows/recreate.md',
      rebuild: 'skills/openmotion-video/references/recreate/rebuild.md',
      reconstruction: 'skills/openmotion-video/references/recreate/reconstruction.md',
      rendering: 'skills/openmotion-video/references/recreate/rendering.md',
      rendercode: 'skills/openmotion-video/assets/reconstruction.js',
      verification: 'skills/openmotion-video/references/recreate/verify.md',
    },
  },
  'video-to-template': {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-video/workflows/video-to-template.md',
      measure: 'skills/openmotion-video/references/video-to-template/measure.md',
      rebuild: 'skills/openmotion-video/references/video-to-template/rebuild.md',
      project: 'skills/openmotion-video/references/shared/portable-project.md',
      verification: 'skills/openmotion-video/references/video-to-template/verify.md',
      sources: 'skills/openmotion-video/references/video-to-template/rule-sources.md',
    },
  },
  media: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-media/SKILL.md',
      materials: 'skills/openmotion-media/references/materials.md',
      planning: 'skills/openmotion-media/references/planning.md',
      setup: 'skills/openmotion-media/references/setup.md',
      jobs: 'skills/openmotion-media/references/jobs.md',
      inspection: 'skills/openmotion-media/references/inspection.md',
      account: 'skills/openmotion-media/references/providers/account.md',
      compatible: 'skills/openmotion-media/references/providers/compatible.md',
      fal: 'skills/openmotion-media/references/providers/fal.md',
      opendesign: 'skills/openmotion-media/references/providers/opendesign.md',
      atlascloud: 'skills/openmotion-media/references/providers/atlascloud.md',
      wavespeed: 'skills/openmotion-media/references/providers/wavespeed.md',
      codex: 'skills/openmotion-media/references/providers/codex.md',
    },
  },
  game: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-game/SKILL.md',
      provenance: 'skills/openmotion-game/PROVENANCE.md',
      sdk: 'skills/openmotion-game/references/game-sdk.md',
      brief: 'skills/openmotion-game/references/game-brief.md',
      gates: 'skills/openmotion-game/references/game-gates.md',
      controls: 'skills/openmotion-game/references/game-3c-modules.md',
      craft: 'skills/openmotion-game/references/game-feel-craft.md',
      lookup: 'skills/openmotion-game/references/game-lookup.md',
      sourcing: 'skills/openmotion-game/references/game-model-sourcing.md',
      generation: 'skills/openmotion-game/references/game-local-generation.md',
      parts: 'skills/openmotion-game/references/game-local-parts.md',
      rendering: 'skills/openmotion-game/cinematic-scene-rendering/SKILL.md',
      lookdev: 'skills/openmotion-game/cinematic-scene-rendering/SKILL.md',
      materials: 'skills/openmotion-game/cinematic-scene-rendering/references/materials.md',
      finish: 'skills/openmotion-game/cinematic-scene-rendering/references/finish.md',
      genres: 'skills/openmotion-game/references/game-genres.md',
      minigame: 'skills/openmotion-game/references/game-portrait-minigame.md',
      playable: 'skills/openmotion-game/references/game-playable-ad.md',
      flow: 'skills/openmotion-game/references/game-flow.md',
      design: 'skills/openmotion-game/references/game-design-system.md',
      style: 'skills/openmotion-game/references/game-stylization.md',
      sprites: 'skills/openmotion-game/references/game-2d-animation.md',
      animation: 'skills/openmotion-game/references/game-3d-animation.md',
      procedural: 'skills/openmotion-game/references/game-procedural-animation.md',
      audio: 'skills/openmotion-game/references/game-audio.md',
      textures: 'skills/openmotion-game/references/game-textures.md',
      review: 'skills/openmotion-game/references/review-rubric.md',
      wechat: 'skills/openmotion-game/references/wechat-minigame-port.md',
      taptap: 'skills/openmotion-game/references/taptap-h5-publish.md',
      xiaohongshu: 'skills/openmotion-game/references/xiaohongshu-minitool-publish.md',
      crazygames: 'skills/openmotion-game/references/crazygames-publish.md',
      playgama: 'skills/openmotion-game/references/playgama-publish.md',
      openpaas: 'skills/openmotion-game/references/openpaas-runtime3-port.md',
      remake: 'skills/openmotion-game/references/game-original-remake.md',
    },
  },
  design: {
    status: 'ready',
    sections: {
      start: 'skills/openmotion-design/SKILL.md',
      scenarios: 'skills/openmotion-design/references/scenarios.md',
      iterate: 'skills/openmotion-design/references/iterate.md',
      export: 'skills/openmotion-design/references/export.md',
      systems: 'skills/openmotion-design/references/systems.md',
    },
  },
} as const;

// Keep the original production section export and getWorkflow(section) API.
export const workflowFiles = workflowRegistry.production.sections;
export const workflowNames = Object.keys(workflowRegistry);
export const workflowSections = [...new Set(Object.values(workflowRegistry).flatMap(workflow => Object.keys(workflow.sections)))];
export const phase1WorkflowNames = ['video', 'production', 'director', 'template', 'recreate', 'video-to-template', 'media', 'design', 'game'];
export const phase1Skills = ['openmotion-video'];
export const supportingSkills = ['openmotion-media', 'openmotion-design', 'openmotion-game'];
export const packagedSkills = [...phase1Skills, ...supportingSkills];
export const opendesignKernelSkills = ['opendesign'] as const;
export type WorkflowUriScheme = 'openmotion' | 'opendesign' | 'opengame';

export const opendesignStartSkillByDomain: Readonly<Record<string, string>> = {
  game: 'skills/opendesign/references/game/start.md',
  design: 'skills/opendesign/references/design/start.md',
  motion: 'skills/opendesign/references/motion/start.md',
  video: 'skills/opendesign/references/motion/start.md',
  media: 'skills/opendesign/references/media/start.md',
  'html-community': 'skills/opendesign/references/html-community/start.md',
};

type KernelV2ToolReplacement = { bare: string; label: string };

const LEGACY_TO_KERNEL_V2_TOOLS: Readonly<Record<string, KernelV2ToolReplacement>> = {
  // Game Studio
  openmotion_game_create: { bare: 'opendesign_project_write', label: 'opendesign_project_write(action="create", studio="game")' },
  openmotion_game_get: { bare: 'opendesign_project_read', label: 'opendesign_project_read(action="get", studio="game")' },
  openmotion_game_read_file: { bare: 'opendesign_file_read', label: 'opendesign_file_read(studio="game")' },
  openmotion_game_write_files: { bare: 'opendesign_file_write', label: 'opendesign_file_write(action="write", studio="game")' },
  openmotion_game_update_meta: { bare: 'opendesign_project_write', label: 'opendesign_project_write(action="update_meta", studio="game")' },
  openmotion_game_set_status: { bare: 'opendesign_project_write', label: 'opendesign_project_write(action="set_status", studio="game")' },
  openmotion_game_validate: { bare: 'opendesign_verify', label: 'opendesign_verify(studio="game", verifier="validate")' },
  openmotion_game_compliance_audit: { bare: 'opendesign_verify', label: 'opendesign_verify(studio="game", verifier="compliance")' },
  openmotion_game_simulate: { bare: 'opendesign_verify', label: 'opendesign_verify(studio="game", verifier="simulate")' },
  openmotion_game_playtest: { bare: 'opendesign_verify', label: 'opendesign_verify(studio="game", verifier="playtest")' },
  openmotion_game_capture_cover: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="game", action="capture_cover")' },
  openmotion_game_trailer: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="game", action="trailer")' },
  openmotion_game_customize: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="game", action="customize")' },
  openmotion_game_tune: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="game", action="tune")' },
  openmotion_game_publish: { bare: 'opendesign_publish', label: 'opendesign_publish(target="local_market", action="publish", studio="game")' },
  openmotion_game_wechat: { bare: 'opendesign_publish', label: 'opendesign_publish(target="wechat_minigame", action="status", studio="game")' },
  openmotion_game_community: { bare: 'opendesign_catalog', label: 'opendesign_catalog(kind="community", action="search")' },
  // Design Studio
  openmotion_design_catalog: { bare: 'opendesign_catalog', label: 'opendesign_catalog(studio="design")' },
  openmotion_design_project: { bare: 'opendesign_project_read', label: 'opendesign_project_read / opendesign_project_write / opendesign_studio_action (studio="design")' },
  openmotion_design_edit: { bare: 'opendesign_file_write', label: 'opendesign_file_read / opendesign_file_write (studio="design")' },
  openmotion_design_comments: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="design", action="comments")' },
  openmotion_design_verify: { bare: 'opendesign_verify', label: 'opendesign_verify(studio="design", verifier="verify")' },
  // Motion Studio
  openmotion_create_project: { bare: 'opendesign_project_write', label: 'opendesign_project_write(action="create", studio="motion")' },
  openmotion_get_project: { bare: 'opendesign_project_read', label: 'opendesign_project_read(studio="motion")' },
  openmotion_edit_project: { bare: 'opendesign_file_write', label: 'opendesign_file_write(action="write", studio="motion")' },
  openmotion_list_versions: { bare: 'opendesign_project_read', label: 'opendesign_project_read(action="versions", studio="motion")' },
  openmotion_restore_version: { bare: 'opendesign_project_write', label: 'opendesign_project_write(action="restore_version", studio="motion")' },
  openmotion_import_assets: { bare: 'opendesign_file_write', label: 'opendesign_file_write(action="import_asset", studio="motion")' },
  openmotion_export_request: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="motion", action="export")' },
  openmotion_export_cancel: { bare: 'opendesign_job_write', label: 'opendesign_job_write(action="cancel", studio="motion")' },
  openmotion_project_archive: { bare: 'opendesign_studio_action', label: 'opendesign_studio_action(studio="motion", action="archive")' },
  openmotion_manage_project: { bare: 'opendesign_project_write', label: 'opendesign_project_write(studio="motion")' },
  openmotion_list_templates: { bare: 'opendesign_catalog', label: 'opendesign_catalog(kind="templates", action="list")' },
  openmotion_get_template: { bare: 'opendesign_catalog', label: 'opendesign_catalog(kind="templates", action="get")' },
  openmotion_list_skills: { bare: 'opendesign_catalog', label: 'opendesign_catalog(kind="skills", action="list")' },
  openmotion_get_skill: { bare: 'opendesign_catalog', label: 'opendesign_catalog(kind="skills", action="get")' },
  openmotion_open_preview: { bare: 'opendesign_present', label: 'opendesign_present' },
  openmotion_show_video: { bare: 'opendesign_show_video', label: 'opendesign_show_video' },
  openmotion_show_templates: { bare: 'opendesign_show_templates', label: 'opendesign_show_templates' },
  // Multimodal capabilities, assets & jobs
  openmotion_capability_discover: { bare: 'opendesign_discover', label: 'opendesign_discover(target="capabilities")' },
  openmotion_capability_run: { bare: 'opendesign_capability_run', label: 'opendesign_capability_run' },
  openmotion_media_use: { bare: 'opendesign_discover', label: 'opendesign_discover / opendesign_capability_run' },
  openmotion_asset_manage: { bare: 'opendesign_asset_read', label: 'opendesign_asset_read / opendesign_asset_write' },
  openmotion_assets_use: { bare: 'opendesign_capability_run', label: 'opendesign_capability_run / opendesign_asset_read / opendesign_asset_write' },
  openmotion_assets: { bare: 'opendesign_asset_read', label: 'opendesign_asset_read / opendesign_asset_write' },
  openmotion_job_manage: { bare: 'opendesign_job_read', label: 'opendesign_job_read / opendesign_job_write' },
};

function resolveContextualKernelV2Label(tool: string, before: string, after: string): string | null {
  if (tool === 'openmotion_design_project') {
    const actionMatch = /^\s*\(?`?action="(export|import|open_in|open|create|get|apply_design_system)"`?/.exec(after)
      ?? /with `action="(export|import|open_in|open|create|get|apply_design_system)"`/.exec(after.slice(0, 60));
    if (actionMatch) {
      const action = actionMatch[1];
      if (action === 'export' || action === 'import' || action === 'open_in') {
        return `opendesign_studio_action(studio="design", action="${action}")`;
      }
      if (action === 'open') return 'opendesign_present(target="artifact", studio="design")';
      if (action === 'create') return 'opendesign_project_write(action="create", studio="design")';
      if (action === 'get') return 'opendesign_project_read(action="get", studio="design")';
      if (action === 'apply_design_system') {
        return 'opendesign_asset_write(action="acquire_catalog", catalogId="design-system:<id>", params={ projectId })';
      }
    }
  }
  if (tool === 'openmotion_design_edit') {
    const actionMatch = /^\s*\(?`?action="(read_file|write|list_versions|restore_version)"`?/.exec(after);
    if (actionMatch) {
      const action = actionMatch[1];
      if (action === 'read_file') return 'opendesign_file_read(studio="design")';
      if (action === 'write') return 'opendesign_file_write(action="write", studio="design")';
      if (action === 'list_versions') return 'opendesign_project_read(action="versions", studio="design")';
      if (action === 'restore_version') return 'opendesign_project_write(action="restore_version", studio="design")';
    }
  }
  if (tool === 'openmotion_asset_manage') {
    if (/\b(?:search_models|browse_models)\b|"kind":"(?:models_2d|models_3d|textures|audio)"/.test(after)) {
      return 'opendesign_catalog(kind="models_2d"|"models_3d"|"textures"|"audio", action="search"|"list")';
    }
    if (/\bacquire_model\b/.test(after)) return 'opendesign_asset_write(action="acquire_catalog")';
    if (/\bimport_to_project\b/.test(after)) return 'opendesign_file_write(action="import_asset", studio="motion"|"game"|"design")';
    if (/action\s*[=:]\s*"(?:get|read|list)"/.test(after.slice(0, 80))) return 'opendesign_asset_read';
  }
  if (tool === 'openmotion_assets_use' || tool === 'openmotion_assets') {
    if (/\bweb_publish\b/.test(after.slice(0, 80))) return 'opendesign_publish(target="cloud_web", action="publish")';
    if (/\btranscript\b/.test(after.slice(0, 80))) return 'opendesign_studio_action(studio="motion", action="captions")';
    if (/\bimport_to_project\b/.test(after.slice(0, 80))) return 'opendesign_file_write(action="import_asset", studio="motion"|"game"|"design")';
    if (/action\s*[=:]\s*"(?:status|wait_all)"/.test(after.slice(0, 80))) return 'opendesign_job_read';
    if (/action\s*[=:]\s*"(?:get|read|list)"/.test(after.slice(0, 80))) return 'opendesign_asset_read';
    if (/\bgenerate\b/i.test(before.slice(-80)) || /\bgenerate\b/i.test(after.slice(0, 80)) || /codex:image-generation|submit through/i.test(before.slice(-80))) {
      return 'opendesign_capability_run';
    }
  }
  if (tool === 'openmotion_media_use') {
    if (/\b(?:inspect|models|reference)\b/.test(after.slice(0, 80)) || /\bdiscover\b/i.test(before.slice(-60))) {
      return 'opendesign_discover(target="providers"|"models")';
    }
    if (/submitted through|keeps its own reference form/i.test(before.slice(-100)) || /\b(?:generate|referenceAsset)\b/.test(after.slice(0, 100))) {
      return 'opendesign_capability_run';
    }
  }
  if (tool === 'openmotion_open_preview') {
    if (/target\s*[=:]\s*"providers"/.test(after.slice(0, 80))) {
      return 'opendesign_present(target="workspace_surface", surface="providers")';
    }
    if (/target\s*[=:]\s*"templates"/.test(after.slice(0, 80))) {
      return 'opendesign_present(target="workspace_surface", surface="templates")';
    }
  }
  return null;
}

function stripLegacyToolMappingColumn(content: string): string {
  const lines = content.split('\n');
  const out: string[] = [];
  let inLegacyTable = false;
  for (const line of lines) {
    if (/^###\s+Tool mapping \(Kernel v2 and Legacy\)\s*$/.test(line)) {
      out.push('### Tool mapping (Kernel v2)');
      continue;
    }
    if (/^\|\s*Operation\s*\|\s*Kernel v2 \(`opendesign_\*`\)\s*\|\s*Legacy \(`openmotion_\*`\)\s*\|\s*$/.test(line)) {
      inLegacyTable = true;
      out.push('| Operation | Kernel v2 (`opendesign_*`) |');
      continue;
    }
    if (inLegacyTable) {
      if (line.trim().startsWith('|')) {
        const cells = line.split('|');
        if (cells.length >= 5) {
          out.push(`${cells.slice(0, 3).join('|')}|`);
          continue;
        }
      }
      inLegacyTable = false;
    }
    out.push(line);
  }
  return out.join('\n');
}

export function adaptWorkflowForOpendesignKernel(content: string): string {
  let adapted = stripLegacyToolMappingColumn(content);

  // Structured JSON and parenthesized call-site rewrites preserve required Kernel v2 discriminators.
  adapted = adapted.replace(
    /\{"tool":"openmotion_game_create","arguments":\{(\s*\})?/g,
    (_m, closing) => (closing
      ? `{"tool":"opendesign_project_write","arguments":{"action":"create","studio":"game"${closing}`
      : '{"tool":"opendesign_project_write","arguments":{"action":"create","studio":"game",'),
  );
  adapted = adapted.replace(
    /\bopenmotion_game_set_status\(\s*"(building|ready|failed)"\s*\)/g,
    'opendesign_project_write(action="set_status", studio="game", status="$1")',
  );
  adapted = adapted.replace(
    /\bopenmotion_game_update_meta\(\s*/g,
    'opendesign_project_write(action="update_meta", studio="game", ',
  );
  adapted = adapted.replace(
    /`openmotion_game_trailer`\s*\(`action:\s*"start"\s*\|\s*"status"`\)/g,
    '`opendesign_studio_action(studio="game", action="trailer")` (`params: { subAction: "start" | "status" }`)',
  );
  adapted = adapted.replace(
    /\bopenmotion_game_tune\(\s*id\s*,\s*action="([^"]+)"(?:\s*,\s*([^)]*))?\)/g,
    (_m, subAction, rest) => (rest
      ? `opendesign_studio_action(studio="game", action="tune", projectId=id, params={subAction:"${subAction}", ${rest.trim()}})`
      : `opendesign_studio_action(studio="game", action="tune", projectId=id, params={subAction:"${subAction}"})`),
  );
  adapted = adapted.replace(
    /`openmotion_assets_use`\s+`action:"web_publish"`,\s*`targetKind:"game"`/g,
    '`opendesign_publish(target="cloud_web", action="publish", studio="game")`',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*\{\s*target:\s*"templates"\s*\}\s*\)/g,
    'opendesign_present({target: "workspace_surface", surface: "templates"})',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*target:\s*"providers"\s*,/g,
    'opendesign_present(target: "workspace_surface", surface: "providers",',
  );
  adapted = adapted.replace(
    /`openmotion_open_preview`\s*\(`target:\s*"providers"`/g,
    '`opendesign_present` (`target: "workspace_surface", surface: "providers"`',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*\{\s*projectId\s*\}\s*\)/g,
    'opendesign_present({target:"artifact",studio:"motion",projectId})',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*\{\s*action:\s*"begin"\s*,\s*projectId\s*,\s*requestId\s*,\s*([^}]+)\}\s*\)/g,
    'opendesign_studio_action({studio:"motion",action:"work_round",projectId,requestId,params:{subAction:"begin",$1}})',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*\{\s*action:\s*"complete_generation"\s*,\s*projectId\s*,\s*workId\s*,\s*requestId\s*,\s*([^}]+)\}\s*\)/g,
    'opendesign_studio_action({studio:"motion",action:"work_round",projectId,requestId,params:{subAction:"complete_generation",workId,$1}})',
  );
  adapted = adapted.replace(
    /\bopenmotion_open_preview\(\s*\{\s*action:\s*"record_display"\s*,\s*projectId\s*,\s*requestId\s*,\s*presentation\s*,\s*display:\s*(\{[^}]+\})\s*\}\s*\)/g,
    'opendesign_studio_action({studio:"motion",action:"work_round",projectId,requestId,params:{subAction:"record_display",presentation,display:$1}})',
  );
  adapted = adapted.replace(
    /\bopenmotion_get_project\(\s*\{\s*projectId\s*,\s*file:\s*\{\s*path\s*,\s*offset\s*,\s*length\s*\}\s*,\s*expectedRevision\s*\}\s*\)/g,
    'opendesign_file_read({studio:"motion",projectId,path,offset,length})',
  );
  adapted = adapted.replace(
    /\bopenmotion_get_project\(\s*\{/g,
    'opendesign_project_read({action:"get",studio:"motion",',
  );
  adapted = adapted.replace(
    /\bopenmotion_import_assets\(\s*\{\s*projectId\s*,\s*requestId\s*,\s*items:/g,
    'opendesign_file_write({action:"import_asset",studio:"motion",projectId,requestId,expectedRevision,expectedVersionId,items:',
  );
  adapted = adapted.replace(
    /\bopenmotion_import_assets\(\s*\{/g,
    'opendesign_file_write({action:"import_asset",studio:"motion",',
  );
  adapted = adapted.replace(
    /\bopenmotion_edit_project\(\s*\{/g,
    'opendesign_file_write({action:"write",studio:"motion",',
  );
  adapted = adapted.replace(
    /\bopenmotion_list_versions\(\s*\{/g,
    'opendesign_project_read({action:"versions",studio:"motion",',
  );
  adapted = adapted.replace(
    /\bopenmotion_export_request\(\s*\{\s*projectId\s*,\s*(workId\s*,\s*)?requestId\s*,\s*([^}]+)\}\s*\)/g,
    (_m, workIdPart, rest) => `opendesign_studio_action({studio:"motion",action:"export",projectId,requestId,params:{subAction:"request",${workIdPart ? 'workId,' : ''}${rest}}})`,
  );
  adapted = adapted.replace(
    /\bopenmotion_export_cancel\(\s*\{/g,
    'opendesign_job_write({action:"cancel",studio:"motion",',
  );
  adapted = adapted.replace(
    /\bopenmotion_assets_use\(\s*\{\s*action:\s*"transcript"\s*,\s*transcript:\s*\{\s*command:\s*"([^"]+)"\s*,\s*projectId\s*,\s*([^}]+)\}\s*\}\s*\)/g,
    'opendesign_studio_action({studio:"motion",action:"captions",projectId,params:{command:"$1",$2}})',
  );
  adapted = adapted.replace(
    /\bopenmotion_asset_manage\(\s*action="import"\s*,/g,
    'opendesign_asset_write(action="import",',
  );
  adapted = adapted.replace(
    /\bopenmotion_asset_manage\(\s*action\s*[:=]\s*"acquire_model"\s*,\s*projectId\s*[:=]\s*([^,)]+)\s*,\s*id\s*[:=]\s*("game-kit:[^"]+")\s*\)/g,
    'opendesign_asset_write(action="acquire_catalog", catalogId=$2, params={ projectId: $1 })',
  );
  adapted = adapted.replace(
    /\bopenmotion_job_manage\(\s*action="(cancel|retry_save|resume)"/g,
    'opendesign_job_write(action="$1"',
  );
  adapted = adapted.replace(
    /\bopenmotion_assets_use\(\s*action\s*[:=]\s*"wait_all"\s*(,\s*)?/g,
    (_m, comma) => `opendesign_job_read(action="wait_all"${comma ? ', ' : ''}`,
  );
  adapted = adapted.replace(
    /\bopenmotion_job_manage\(\s*action\s*[:=]\s*"wait_all"\s*(,\s*)?/g,
    (_m, comma) => `opendesign_job_read(action="wait_all"${comma ? ', ' : ''}`,
  );
  adapted = adapted.replace(
    /\bopenmotion_capability_discover\(\s*/g,
    'opendesign_discover(target="capabilities", ',
  );
  adapted = adapted.replace(
    /\bopenmotion_media_use\(\s*action\s*[:=]\s*"inspect"\s*(,\s*)?/g,
    (_m, comma) => `opendesign_discover(target="providers"${comma ? ', ' : ''}`,
  );
  // Media jobs guide: strip legacy action discriminators on opendesign_capability_run and obsolete openmotion_assets fallback prose.
  adapted = adapted.replace(
    /`openmotion_capability_run`\s*\(`action:\s*"run"`,\s*/g,
    '`opendesign_capability_run` (',
  );
  adapted = adapted.replace(
    /If only `openmotion_assets` is exposed, use its compatible asset actions; it has no `read`, so inspect adopted local files with `ffprobe`, extracted frames and available playback tools\./g,
    'In Kernel v2, use `opendesign_asset_read` / `opendesign_asset_write` for library assets and `opendesign_capability_run` for generation.',
  );
  adapted = adapted.replace(
    /Submit `action: "generate"` with a deterministic `requestId`/g,
    'Submit `opendesign_capability_run` with a deterministic `requestId`',
  );
  // Provider request templates target opendesign_capability_run in Kernel v2 (which forbids an "action" property).
  adapted = adapted.replace(
    /(These are |Its request templates are )`openmotion_assets_use`( arguments)/g,
    '$1`opendesign_capability_run`$2',
  );
  // Adapt legacy action-discriminated JSON argument templates across all provider and studio guides.
  adapted = adapted.replace(/\{"action":"generate",(?="requestId":)/g, '{');
  adapted = adapted.replace(/\{"action":"models",/g, '{"target":"models",');
  adapted = adapted.replace(/\{"action":"inspect",/g, '{"target":"providers",');
  adapted = adapted.replace(
    /\{"action":"transcript","transcript":\{"command":"models"\}\}/g,
    '{"target":"capabilities","action":"list","modality":"audio"}',
  );
  adapted = adapted.replace(
    /\{"action":"transcript","transcript":\{"command":"submit",([^\n]+)\}\}/g,
    '{"capabilityId":"asr-transcribe",$1}',
  );
  adapted = adapted.replace(/\{"action":"search_models",/g, '{"kind":"models_3d","action":"search",');
  adapted = adapted.replace(
    /\{"action":"browse_models","conversationId":"[^"]+",/g,
    '{"kind":"models_3d","action":"list",',
  );
  adapted = adapted.replace(/\{"action":"browse_models",/g, '{"kind":"models_3d","action":"list",');
  adapted = adapted.replace(
    /then call `\{"action":"acquire_model","conversationId":"<conversation UUID>","id":"<selected result ID>"\}`/g,
    'then call `opendesign_asset_write(action="acquire_catalog", catalogId="<selected result ID>", params={conversationId:"<conversation UUID>"})` with the exact result ID, including any `cms:` prefix',
  );

  adapted = adapted.replace(/\b(?:openmotion|opengame):\/\//g, 'opendesign://');
  adapted = adapted.replace(/\bopenmotion_(?:[a-z0-9_]+_)?\*/g, 'opendesign_*');
  adapted = adapted.replace(/\b(openmotion_[a-z0-9_]+)\b/g, (match, _g1, offset: number, source: string) => {
    const mapped = LEGACY_TO_KERNEL_V2_TOOLS[match];
    if (!mapped) throw new Error(`Unmapped legacy workflow tool for opendesign_v2: ${match}`);
    const prev = offset > 0 ? source[offset - 1] : '';
    const next = source[offset + match.length] ?? '';
    if (next === '(' || prev === '"' || prev === "'" || next === '"' || next === "'") return mapped.bare;
    const before = source.slice(Math.max(0, offset - 120), offset);
    const after = source.slice(offset + match.length, offset + match.length + 160);
    return resolveContextualKernelV2Label(match, before, after) ?? mapped.label;
  });
  return adapted;
}

export function workflowResources(scheme: WorkflowUriScheme = 'openmotion') {
  const brandTitle = scheme === 'opendesign' ? 'OpenDesign' : scheme === 'opengame' ? 'OpenGame' : 'OpenMotion';
  const base = Object.entries(workflowRegistry).filter(([name]) => phase1WorkflowNames.includes(name)).flatMap(([workflow, definition]) => Object.keys(definition.sections).map(section => ({
    uri: `${scheme}://workflow/${workflow}/${section}`, name: `${workflow}/${section}`, title: `${brandTitle} · ${workflow}/${section}`, mimeType: 'application/json',
  })));
  const extras = scheme === 'opendesign'
    ? [{ uri: 'opendesign://workflow/motion/start', name: 'motion/start', title: 'OpenDesign · motion/start', mimeType: 'application/json' }]
    : [];
  return [...base, ...extras,
    { uri: `${scheme}://fonts/index`, name: 'fonts/index', title: `${brandTitle} · Curated fonts`, mimeType: 'application/json' },
    { uri: `${scheme}://engine/SKILL.md`, name: 'Hyperframes pinned authoring guide', title: `${brandTitle} · Hyperframes authoring guide`, mimeType: 'text/markdown' },
  ];
}
/**
 * Resolve one file inside the pinned guide root, rejecting anything that escapes it.
 * Exported so the containment rule can be tested without an installed runtime.
 */
export async function resolveGuideFile(root: string, relative: string) {
  // A missing or unreadable target is a rejected URI, not a filesystem error: the raw
  // ENOENT message would echo the resolved absolute path back to the caller.
  const file = await realpath(path.join(root, relative)).catch(() => { throw new Error('INVALID_RESOURCE_URI'); });
  if (!file.startsWith(root + path.sep)) throw new Error('INVALID_RESOURCE_URI');
  return file;
}

export async function readWorkflowResource(uri: unknown, dataDirectory = '') {
  if (typeof uri !== 'string') throw new Error('INVALID_RESOURCE_URI');
  if (/^(?:opendesign|openmotion|opengame|motion):\/\/fonts\//.test(uri)) {
    const normalizedUri = uri.replace(/^(?:opendesign|opengame):\/\//, 'openmotion://');
    return { uri, mimeType: 'application/json', text: JSON.stringify(await fontCatalogResource(normalizedUri)) };
  }
  const match = /^(opendesign|openmotion|opengame|motion):\/\/workflow\/([a-z]+(?:-[a-z]+)*)\/([a-z]+)$/.exec(uri);
  if (match) {
    const [, scheme, requestedWorkflow, section] = match;
    if (scheme === 'opendesign' && section === 'start' && Object.hasOwn(opendesignStartSkillByDomain, requestedWorkflow)) {
      const documentId = opendesignStartSkillByDomain[requestedWorkflow];
      const url = new URL('../' + documentId, import.meta.url);
      const content = await readFile(url, 'utf8');
      const backingWorkflow = requestedWorkflow === 'motion' ? 'production' : requestedWorkflow;
      const sections = Object.keys(workflowRegistry[backingWorkflow as keyof typeof workflowRegistry]?.sections ?? { start: documentId });
      return {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify({
          workflow: requestedWorkflow,
          section: 'start',
          status: 'ready',
          toolSurface: 'opendesign_v2',
          documentId,
          contentHash: createHash('sha256').update(content).digest('hex'),
          content,
          path: fileURLToPath(url),
          sections,
          workflows: [...phase1WorkflowNames, 'motion'],
          references: [],
        }),
      };
    }
    const resolvedWorkflow = scheme === 'opendesign' && requestedWorkflow === 'motion' ? 'production' : requestedWorkflow;
    if (phase1WorkflowNames.includes(resolvedWorkflow)) {
      const baseDoc = await getWorkflow(section, resolvedWorkflow);
      if (scheme === 'opendesign') {
        const adaptedContent = adaptWorkflowForOpendesignKernel(baseDoc.content);
        const kernelBridge = 'Kernel v2 session: use the 15 opendesign_* tools from opendesign://workflow/<domain>/start; tool names and URIs in this guide are adapted for opendesign_v2.';
        return {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify({
            ...baseDoc,
            content: adaptedContent,
            contentHash: createHash('sha256').update(adaptedContent).digest('hex'),
            toolSurface: 'opendesign_v2',
            workflows: [...phase1WorkflowNames, 'motion'],
            readNext: `${kernelBridge} ${baseDoc.readNext}`,
          }),
        };
      }
      return { uri, mimeType: 'application/json', text: JSON.stringify({ ...baseDoc, workflows: phase1WorkflowNames }) };
    }
  }
  const engine = /^(?:opendesign|openmotion|opengame|motion):\/\/engine\/([a-zA-Z0-9_/-]+\.md)$/.exec(uri);
  if (!engine) throw new Error('INVALID_RESOURCE_URI');
  // In container/cloud deployments, resolve Hyperframes guide directly from app node_modules without local runtime bootstrapping.
  let root: string | null = await realpath(fileURLToPath(new URL('../node_modules/hyperframes/dist/skills/hyperframes', import.meta.url))).catch(() => null);
  if (!root && dataDirectory) {
    const legacyRuntimeModule = '../hyperframes' + '.ts';
    const { ensureRuntime } = (await import(legacyRuntimeModule)) as {
      ensureRuntime(dir: string, install?: boolean): Promise<string>;
    };
    root = await realpath(path.join(await ensureRuntime(dataDirectory, false), 'node_modules/hyperframes/dist/skills/hyperframes'));
  }
  if (!root) throw new Error('INVALID_RESOURCE_URI');
  const file = await resolveGuideFile(root, engine[1]);
  return { uri, mimeType: 'text/markdown', text: await readFile(file, 'utf8').catch(() => { throw new Error('INVALID_RESOURCE_URI'); }) };
}

// A document shared by several workflows takes its identity from the workflow whose Skill directory holds it, else the first registration.
const skillDirectory = (documentId: string) => documentId.split('/').slice(0, 2).join('/');
const documents = new Map<string, { workflow: string; section: string; documentId: string }>();
for (const [workflow, definition] of Object.entries(workflowRegistry)) for (const [section, documentId] of Object.entries(definition.sections)) {
  const owner = skillDirectory(documentId) === skillDirectory(definition.sections.start);
  const current = documents.get(documentId);
  if (!current || owner && skillDirectory(documentId) !== skillDirectory(workflowRegistry[current.workflow as keyof typeof workflowRegistry].sections.start)) documents.set(documentId, { workflow, section, documentId });
}

// Legacy installed Markdown paths resolve to the maintained openmotion-video bodies.
// Keep requested routes on direct MCP reads, and canonical identity in resolved references.
export const workflowDocumentAliases = {
  'skills/openmotion-director/SKILL.md': 'skills/openmotion-video/workflows/director.md',
  'skills/openmotion-production/SKILL.md': 'skills/openmotion-video/workflows/production.md',
  'skills/openmotion-recreate/SKILL.md': 'skills/openmotion-video/workflows/recreate.md',
  'skills/openmotion-template-to-video/SKILL.md': 'skills/openmotion-video/workflows/template-to-video.md',
  'skills/openmotion-video-to-template/SKILL.md': 'skills/openmotion-video/workflows/video-to-template.md',
  'skills/openmotion-director/references/production-decisions.md': 'skills/openmotion-video/references/shared/decisions.md',
  'skills/openmotion-director/references/motion-review.md': 'skills/openmotion-video/references/shared/review.md',
  'skills/openmotion-director/references/action-script.md': 'skills/openmotion-video/references/director/action-script.md',
  'skills/openmotion-director/references/examples.md': 'skills/openmotion-video/references/director/examples.md',
  'skills/openmotion-director/references/motion-craft.md': 'skills/openmotion-video/references/director/motion-craft.md',
  'skills/openmotion-director/references/motion-phrases.md': 'skills/openmotion-video/references/director/motion-phrases.md',
  'skills/openmotion-director/references/sound-narrative.md': 'skills/openmotion-video/references/director/sound-narrative.md',
  'skills/openmotion-recreate/references/rebuild.md': 'skills/openmotion-video/references/recreate/rebuild.md',
  'skills/openmotion-recreate/references/reconstruction.md': 'skills/openmotion-video/references/recreate/reconstruction.md',
  'skills/openmotion-recreate/references/rendering.md': 'skills/openmotion-video/references/recreate/rendering.md',
  'skills/openmotion-recreate/references/verify.md': 'skills/openmotion-video/references/recreate/verify.md',
  'skills/openmotion-template-to-video/references/adaptation.md': 'skills/openmotion-video/references/template-to-video/adaptation.md',
  'skills/openmotion-template-to-video/references/first-use.md': 'skills/openmotion-video/references/template-to-video/first-use.md',
  'skills/openmotion-template-to-video/references/recipes.md': 'skills/openmotion-video/references/template-to-video/recipes.md',
  'skills/openmotion-template-to-video/references/unchanged-export.md': 'skills/openmotion-video/references/template-to-video/unchanged-export.md',
  'skills/openmotion-video-to-template/references/measure.md': 'skills/openmotion-video/references/video-to-template/measure.md',
  'skills/openmotion-video-to-template/references/rebuild.md': 'skills/openmotion-video/references/video-to-template/rebuild.md',
  'skills/openmotion-video-to-template/references/rule-sources.md': 'skills/openmotion-video/references/video-to-template/rule-sources.md',
  'skills/openmotion-video-to-template/references/verify.md': 'skills/openmotion-video/references/video-to-template/verify.md',
  'skills/openmotion-production/references/context.md': 'skills/openmotion-video/references/shared/context.md',
  'skills/openmotion-production/references/decisions.md': 'skills/openmotion-video/references/shared/decisions.md',
  'skills/openmotion-production/references/edit.md': 'skills/openmotion-video/references/shared/edit.md',
  'skills/openmotion-production/references/fonts.md': 'skills/openmotion-video/references/shared/fonts.md',
  'skills/openmotion-production/references/intake.md': 'skills/openmotion-video/references/shared/intake.md',
  'skills/openmotion-production/references/materials.md': 'skills/openmotion-video/references/shared/materials.md',
  'skills/openmotion-production/references/native.md': 'skills/openmotion-video/references/shared/native.md',
  'skills/openmotion-production/references/portable-project.md': 'skills/openmotion-video/references/shared/portable-project.md',
  'skills/openmotion-production/references/production.md': 'skills/openmotion-video/references/shared/production.md',
  'skills/openmotion-production/references/reference-video.md': 'skills/openmotion-video/references/shared/reference-video.md',
  'skills/openmotion-production/references/review.md': 'skills/openmotion-video/references/shared/review.md',
  'skills/openmotion-production/references/sound.md': 'skills/openmotion-video/references/shared/sound.md',
  'skills/openmotion-production/references/templates.md': 'skills/openmotion-video/references/shared/templates.md',
  'skills/openmotion-production/references/typography.md': 'skills/openmotion-video/references/shared/typography.md',
  'skills/openmotion-production/references/verification.md': 'skills/openmotion-video/references/shared/verification.md',
} as const;
for (const [legacy, canonical] of Object.entries(workflowDocumentAliases)) {
  const target = documents.get(canonical);
  if (!target) throw new Error('Unknown canonical workflow document: ' + canonical);
  documents.set(legacy, target);
}

// A fence closes only on a run of the same character at least as long as its opener; an unclosed fence runs to the end of the document.
function withoutFences(content: string) {
  let fence: string | undefined;
  return content.split(/\r\n?|\n/).filter(line => {
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`).test(line)) fence = undefined;
      return false;
    }
    fence = line.match(/^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/)?.[1];
    return !fence;
  }).join('\n');
}

// Inline links and reference-link definitions; ignore fenced examples and inline code.
export function markdownHrefs(content: string) {
  const prose = withoutFences(content).replace(/(`+)[^\n]*?\1/g, '');
  return [
    ...prose.matchAll(/\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+[^)]*)?\)/g),
    ...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/gm),
  ].map(link => link[1] ?? link[2]);
}

function registeredTarget(href: string, documentId: string) {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href)) return null;
  const target = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  if (!/\.md$/i.test(target)) return null;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(documentId), target));
  const reference = !target.startsWith('/') && !target.includes('\\') ? documents.get(resolved) : undefined;
  if (!reference) throw new Error(`Unregistered workflow Markdown link in ${documentId}: ${href}`);
  return reference;
}

/** Resolve packaged Markdown links through the registry, never through a caller-supplied path. */
export function workflowReferences(content: string, documentId: string) {
  if (!documents.has(documentId)) throw new Error('Unknown workflow document: ' + documentId);
  const references = new Map<string, { workflow: string; section: string; documentId: string }>();
  for (const href of markdownHrefs(content)) {
    const reference = registeredTarget(href, documentId);
    if (reference) references.set(reference.documentId, reference);
  }
  return [...references.values()];
}

/**
 * GitHub-style anchors for ATX (`#`) headings: visible text without link, emphasis or HTML markup,
 * with -1, -2 suffixes that never collide with another heading's slug. Setext headings and custom
 * HTML anchors are outside the supported subset for workflow documents.
 */
export function markdownAnchors(content: string) {
  const anchors = new Set<string>();
  const repeats = new Map<string, number>();
  for (const [, heading] of withoutFences(content).matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm)) {
    const visible = heading.split(/(`+[^`]*`+)/).map((part, index) => index % 2 ? part
      : part.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/(^|[^\p{L}\p{N}_])(_+)(?=\S)(.+?)(?<=\S)\2(?=$|[^\p{L}\p{N}_])/gu, '$1$3')).join('');
    const base = visible.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
    let anchor = base;
    while (anchors.has(anchor)) {
      const repeat = (repeats.get(base) ?? 0) + 1;
      repeats.set(base, repeat);
      anchor = `${base}-${repeat}`;
    }
    anchors.add(anchor);
  }
  return anchors;
}

/** `#fragment` links to registered documents, including same-document links. Stripping fragments in workflowReferences keeps them out of MCP identity, so they are validated separately. */
export function workflowLinkAnchors(content: string, documentId: string) {
  const self = documents.get(documentId);
  if (!self) throw new Error('Unknown workflow document: ' + documentId);
  const anchors: Array<{ workflow: string; section: string; documentId: string; anchor: string; href: string }> = [];
  for (const href of markdownHrefs(content)) {
    const hash = href.indexOf('#');
    if (hash < 0 || hash === href.length - 1) continue;
    const reference = href.startsWith('#') ? self : registeredTarget(href, documentId);
    if (reference) anchors.push({ ...reference, anchor: decodeURIComponent(href.slice(hash + 1)), href });
  }
  return anchors;
}

export async function getWorkflow(section: unknown = 'start', workflow: unknown = 'production') {
  if (typeof workflow !== 'string' || !Object.hasOwn(workflowRegistry, workflow)) {
    throw new Error('Unknown workflow. Use ' + workflowNames.join(', ') + '.');
  }
  const definition = workflowRegistry[workflow as keyof typeof workflowRegistry];
  const files: Record<string, string> = definition.sections;
  if (typeof section !== 'string' || !Object.hasOwn(files, section)) {
    throw new Error(`Unknown workflow section for ${workflow}. Use ${Object.keys(files).join(', ')}.`);
  }
  const documentId = files[section];
  const url = new URL('../' + documentId, import.meta.url);
  const content = await readFile(url, 'utf8');
  return {
    workflow, section, status: definition.status, documentId,
    contentHash: createHash('sha256').update(content).digest('hex'),
    content, path: fileURLToPath(url), sections: Object.keys(files), workflows: workflowNames,
    references: workflowReferences(content, documentId),
    readNext: 'Read the matching workflow document first; use production/context for scoped dependency lookup and production/edit when changing existing content. Reuse complete bodies still available. Read missing instructions and target sources in a read-only call that finishes and returns to the model before a later call performs dependent template application, imports, writes or export. Sequential read/write operations inside one outer tool call do not satisfy this boundary. Check actual returned output for truncation; split long reads as needed. Reload only missing, truncated or changed content, not merely for a new turn. Do not restart routing or repeat completed operations. Guidance is not execution or verification evidence.',
  };
}
