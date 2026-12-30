import { readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AmrAttribution, CloudAmrClient } from '@open-design/cloud-amr-kit';
import {
  buildSrtFromBeats,
  detectDramaScriptLanguage,
  dialogueFromBeatLines,
  estimateNaturalShotDurationSec,
  extractJsonObjectFromText,
  extractSoftRoleRosterFromSkill,
  normalizeBeatLines,
  parseDramaDirectorSkillMarkdown,
  type DramaDirectorSkillBundle,
  type WorkflowAppDramaAdConfig,
  type WorkflowAppDramaPlan,
  type WorkflowAppPlanBeat,
  type WorkflowAppPlanCharacter,
} from '@open-design/workflow-apps-contracts';

let cachedBundle: DramaDirectorSkillBundle | null = null;

function resolveDirectorMarkdownPath(): string {
  const candidates = [
    fileURLToPath(new URL('../../../../packages/workflow-apps-contracts/src/drama-director.md', import.meta.url)),
    fileURLToPath(new URL('../../../../../../packages/workflow-apps-contracts/src/drama-director.md', import.meta.url)),
    path.resolve(process.cwd(), 'packages/workflow-apps-contracts/src/drama-director.md'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('Could not locate drama-director.md skill markdown');
}

export function loadStandaloneDirectorSkill(): DramaDirectorSkillBundle {
  if (cachedBundle) return cachedBundle;
  cachedBundle = parseDramaDirectorSkillMarkdown(readFileSync(resolveDirectorMarkdownPath(), 'utf8'));
  return cachedBundle;
}

export interface StandalonePlanInput {
  readonly title: string;
  readonly script: string;
  readonly adaptationNote?: string;
  readonly config: WorkflowAppDramaAdConfig;
  readonly modelOverride?: string;
  readonly idempotencyKey?: string;
}

/**
 * Generates a structured Drama Ad director plan by calling AMR Link `/v1/chat/completions`
 * directly with the canonical AI Director Skill markdown, billed to the user's workspace.
 */
export async function planDramaScriptViaAmr(
  amr: Pick<CloudAmrClient, 'chatCompletion'>,
  actor: AmrAttribution,
  input: StandalonePlanInput,
): Promise<WorkflowAppDramaPlan> {
  const skill = loadStandaloneDirectorSkill();
  const lang = detectDramaScriptLanguage(input.script);
  const softRoster = extractSoftRoleRosterFromSkill(input.script, skill);
  const rosterHint =
    softRoster.length > 0
      ? `Detected speaker hints (advisory only): ${softRoster.map((r) => (r.voiceOnly ? `${r.name} (voice-only)` : r.name)).join(', ')}.`
      : 'Free-form script detected; infer any characters/scenes directly from the story.';

  const userPrompt = [
    `Title: ${input.title}`,
    `Target shot count: up to ${input.config.shotCount} shots (aspect ratio ${input.config.aspectRatio})`,
    rosterHint,
    input.adaptationNote?.trim() ? `Adaptation / style note: ${input.adaptationNote.trim()}` : '',
    '--- USER SCRIPT ---',
    input.script.trim(),
    '--- END SCRIPT ---',
    'Return ONLY valid JSON matching the schema.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const model = input.modelOverride?.trim() || input.config.llmModel || 'gemini-3.8-flash';
  const completion = await amr.chatCompletion(actor, {
    model,
    systemPrompt: skill.directorSkill,
    prompt: userPrompt,
    maxTokens: 4096,
    temperature: 0.3,
    idempotencyKey: input.idempotencyKey,
  });

  const parsed = extractJsonObjectFromText(completion.text);
  if (!parsed) {
    throw new Error(`AI Director returned non-JSON output from model "${model}"`);
  }

  const rawChars = Array.isArray(parsed.characters) ? parsed.characters : [];
  const characters: WorkflowAppPlanCharacter[] = rawChars
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .slice(0, 8)
    .map((c) => ({
      name: typeof c.name === 'string' && c.name.trim() ? c.name.trim().slice(0, 60) : 'Character',
      appearance: typeof c.appearance === 'string' ? c.appearance.trim().slice(0, 320) : '',
      wardrobe: typeof c.wardrobe === 'string' ? c.wardrobe.trim().slice(0, 240) : '',
    }));

  const rawBeats = Array.isArray(parsed.beats) ? parsed.beats : [];
  if (rawBeats.length === 0) {
    throw new Error(`AI Director JSON from "${model}" contained zero storyboard beats`);
  }

  const maxShots = Math.max(1, Math.min(12, input.config.shotCount || 6));
  const beats: WorkflowAppPlanBeat[] = rawBeats
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .slice(0, maxShots)
    .map((b, idx) => {
      const requestedDur = typeof b.durationSec === 'number' ? b.durationSec : input.config.shotDurationSec;
      const flatDialogue = typeof b.dialogue === 'string' ? b.dialogue.trim() : '';
      const lines = normalizeBeatLines(b.lines, requestedDur || 5, flatDialogue);
      const dialogue = flatDialogue || dialogueFromBeatLines(lines);
      const durationSec = estimateNaturalShotDurationSec(
        { lines, dialogue, requestedDurationSec: requestedDur },
        lang,
      );
      return {
        index: idx + 1,
        durationSec,
        camera: typeof b.camera === 'string' ? b.camera.trim().slice(0, 240) : '',
        action: typeof b.action === 'string' ? b.action.trim().slice(0, 400) : '',
        dialogue,
        lines,
        visualPrompt: typeof b.visualPrompt === 'string' ? b.visualPrompt.trim().slice(0, 1200) : '',
      };
    });

  const turnaroundPrompt =
    typeof parsed.turnaroundPrompt === 'string' && parsed.turnaroundPrompt.trim()
      ? parsed.turnaroundPrompt.trim().slice(0, 1500)
      : `${input.config.turnaroundPromptPrefix}. Cast: ${characters.map((c) => `${c.name} (${c.appearance}, ${c.wardrobe})`).join('; ')}`;

  return {
    title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 160) : input.title,
    visualStyle:
      typeof parsed.visualStyle === 'string' && parsed.visualStyle.trim()
        ? parsed.visualStyle.trim().slice(0, 300)
        : 'Cinematic vertical short drama',
    continuityNote:
      typeof parsed.continuityNote === 'string' && parsed.continuityNote.trim()
        ? parsed.continuityNote.trim().slice(0, 800)
        : undefined,
    productProp:
      typeof parsed.productProp === 'string' && parsed.productProp.trim()
        ? parsed.productProp.trim().slice(0, 240)
        : undefined,
    turnaroundPrompt,
    modelUsed: completion.model,
    characters,
    beats,
    srt: buildSrtFromBeats(beats),
  };
}
