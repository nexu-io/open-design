import type {
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  ScriptShot,
  StoryEntity,
} from '../../../../packages/opentv-shared/types.ts';

const CHARACTER_ROLE_VALUES = new Set([
  'character',
  'cast',
  'casting',
  'turnaround',
  'character_sheet',
  'character-sheet',
]);

const SHARED_ROLE_VALUES = new Set([
  'scene',
  'prop',
  'style',
  'background',
  'location',
  'product',
  'environment',
]);

const CHARACTER_LABEL_RE =
  /(?:三视图|角色设定|角色参考|定妆|角色|人物|turnaround|character\s*(?:sheet|ref|reference|cast|anchor)|casting\s*sheet|cast\s*[·:：|-])/i;
const CHARACTER_ID_RE =
  /(?:^|[-_])(?:char|cast|turnaround|character[-_]?sheet)(?:[-_]|$)/i;
const CHARACTER_PROMPT_RE =
  /(?:character\s+turnaround|turnaround\s+(?:reference\s+)?sheet|角色三视图)/i;
const CJK_RE = /[\u3400-\u9fff]/;

const LABEL_ROLE_TOKEN_SRC =
  '(?:角色三视图|角色设定图?|角色参考图?|人物三视图|人物设定图?|人物参考图?|三视图|定妆照?|角色|人物|character\\s+turnaround(?:\\s+(?:reference\\s+)?sheet)?|turnaround(?:\\s+(?:reference\\s+)?sheet)?|character\\s+(?:sheet|ref|reference|cast|anchor)|casting\\s+sheet|character|cast)';
const LABEL_VIEW_META_TOKEN_SRC =
  '(?:正面|侧面|背面|正视图|侧视图|背视图|全视角|全身|半身|特写|近景|头像|立绘|线稿|上色|参考图?|图片|图像|v\\d+|front(?:\\s+view)?|side(?:\\s+(?:profile|view))?|back(?:\\s+view)?|3\\/4(?:\\s+(?:angle|view))?|full[- ]?body|half[- ]?body|close[- ]?up|portrait|headshot|sheet|reference(?:\\s+image)?|ref|image|img|photo|pic|picture|node)';
const LABEL_PREFIX_RE = new RegExp(`^${LABEL_ROLE_TOKEN_SRC}\\s*(?:[·•:：|—–-]\\s*)*`, 'i');
const LABEL_SUFFIX_RE = new RegExp(`(?:\\s*[·•:：|—–-]?\\s*)${LABEL_ROLE_TOKEN_SRC}$`, 'i');
const LABEL_ONLY_ROLE_RE = new RegExp(`^${LABEL_ROLE_TOKEN_SRC}$`, 'i');
const LABEL_META_ONLY_RE = new RegExp(
  `^(?:${LABEL_ROLE_TOKEN_SRC}|${LABEL_VIEW_META_TOKEN_SRC}(?:\\s*#?\\d+)?)$`,
  'i',
);
const LABEL_SEP_RE = /(?:\s*[·•:：|—–]\s*|\s+-\s+)/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripRoleTokens(segment: string): string {
  let current = segment.trim();
  for (let i = 0; i < 3; i++) {
    const next = current
      .replace(LABEL_PREFIX_RE, '')
      .replace(LABEL_SUFFIX_RE, '')
      .trim();
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

function splitNameAliases(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed || LABEL_META_ONLY_RE.test(trimmed)) return [];
  const out = new Set<string>();
  const addAlias = (candidate: string) => {
    const clean = candidate.trim();
    if (clean && !LABEL_META_ONLY_RE.test(clean)) {
      out.add(clean);
    }
  };
  // Split parenthetical or slash-separated bilingual aliases, e.g. "林夜 (Lin Ye)" or "Lin Ye / 林夜".
  const strippedParens = trimmed.replace(/[（(][^）)]*[）)]/g, ' ').trim();
  let hadMetaParen = false;
  for (const match of trimmed.matchAll(/[（(]([^）)]+)[）)]/g)) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    if (LABEL_META_ONLY_RE.test(inner)) {
      hadMetaParen = true;
    } else {
      addAlias(inner);
    }
  }
  if (!hadMetaParen) {
    addAlias(trimmed);
  }
  if (strippedParens && strippedParens !== trimmed) {
    addAlias(strippedParens);
  }
  if (/[/|｜]/.test(trimmed)) {
    for (const part of trimmed.split(/[/|｜]+/)) {
      addAlias(part);
    }
  }
  return [...out];
}

function extractNameFromLabel(label: string): string | undefined {
  const trimmed = label.trim();
  if (!trimmed || LABEL_META_ONLY_RE.test(trimmed)) return undefined;

  const sepParts = trimmed.split(LABEL_SEP_RE).filter(Boolean);
  const cleanedParts: string[] = [];
  for (const rawPart of sepParts) {
    const part = rawPart.trim();
    if (!part || LABEL_META_ONLY_RE.test(part)) continue;
    const stripped = stripRoleTokens(part);
    if (!stripped || LABEL_META_ONLY_RE.test(stripped)) continue;
    cleanedParts.push(stripped);
  }

  if (cleanedParts.length > 0) {
    return cleanedParts.join(' · ').trim() || undefined;
  }

  const fallback = stripRoleTokens(trimmed);
  if (fallback && !LABEL_ONLY_ROLE_RE.test(fallback) && !LABEL_META_ONLY_RE.test(fallback)) {
    return fallback;
  }
  return undefined;
}

export function matchesCharacterName(
  text: string,
  name: string,
  allowSingleChar = false,
): boolean {
  const target = name.trim();
  if (!target || !text.trim()) return false;
  if (CJK_RE.test(target)) {
    if (target.length < 2 && !allowSingleChar) return false;
    return text.toLowerCase().includes(target.toLowerCase());
  }
  if (target.length < 2 && !allowSingleChar) return false;
  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(target)}(?![a-z0-9])`, 'i');
  return pattern.test(text);
}

export function hasDirectedPath(
  edges: readonly Pick<CanvasEdge, 'source' | 'target'>[],
  fromId: string,
  toId: string,
): boolean {
  if (fromId === toId) return true;
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
  }
  const visited = new Set<string>([fromId]);
  const queue: string[] = [fromId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of outgoing.get(current) ?? []) {
      if (next === toId) return true;
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/**
 * Resolves the Director node(s) on a canvas that extracted character turnaround
 * sheet nodes should automatically connect into as upstream visual references.
 */
export function resolveTargetDirectorNodeIds(
  canvas: Pick<CanvasDocument, 'nodes' | 'edges'>,
  sourceNodeId?: string,
  sourceText?: string,
): string[] {
  const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
  if (sourceNodeId) {
    const sourceNode = byId.get(sourceNodeId);
    if (sourceNode?.type === 'director') {
      return [sourceNode.id];
    }
    if (sourceNode && (sourceNode.type === 'text' || sourceNode.type === 'script')) {
      const outgoing = new Map<string, string[]>();
      for (const edge of canvas.edges) {
        const list = outgoing.get(edge.source) ?? [];
        list.push(edge.target);
        outgoing.set(edge.source, list);
      }
      const visited = new Set<string>([sourceNode.id]);
      const queue: string[] = [sourceNode.id];
      const downstreamDirectors = new Set<string>();
      while (queue.length > 0) {
        const currentId = queue.shift()!;
        for (const nextId of outgoing.get(currentId) ?? []) {
          const target = byId.get(nextId);
          if (!target) continue;
          if (target.type === 'director') {
            downstreamDirectors.add(target.id);
          } else if ((target.type === 'text' || target.type === 'script') && !visited.has(target.id)) {
            visited.add(target.id);
            queue.push(target.id);
          }
        }
      }
      if (downstreamDirectors.size > 0) {
        return [...downstreamDirectors];
      }
    }
  }

  const directorNodes = canvas.nodes.filter((n) => n.type === 'director');
  if (directorNodes.length === 1) {
    return [directorNodes[0].id];
  }
  if (directorNodes.length > 1 && sourceText?.trim()) {
    const needle = sourceText.trim();
    const candidatesFor = (node: CanvasNode) =>
      [node.data.prompt?.trim(), node.data.outputText?.trim()].filter(
        (v): v is string => Boolean(v && v.length >= 4),
      );
    const exactMatched = directorNodes.filter((node) =>
      candidatesFor(node).some((c) => c === needle),
    );
    if (exactMatched.length === 1) {
      return [exactMatched[0].id];
    }
    const matched = directorNodes.filter((node) =>
      candidatesFor(node).some((c) => needle.includes(c) || c.includes(needle)),
    );
    if (matched.length === 1) {
      return [matched[0].id];
    }
  }
  return [];
}

export interface ClassifiedUpstreamRef {
  readonly node: CanvasNode;
  readonly names: readonly string[];
}

export function classifyUpstreamRefNodes(
  upstreamRefNodes: readonly CanvasNode[],
  entities: readonly StoryEntity[] = [],
): {
  characterRefs: ClassifiedUpstreamRef[];
  sharedRefs: CanvasNode[];
} {
  const entityByRefNodeId = new Map<string, StoryEntity>();
  const characterEntities: StoryEntity[] = [];
  for (const ent of entities) {
    if (ent.refNodeId) {
      entityByRefNodeId.set(ent.refNodeId, ent);
    }
    if (ent.kind === 'character') {
      characterEntities.push(ent);
    }
  }

  const characterRefs: ClassifiedUpstreamRef[] = [];
  const sharedRefs: CanvasNode[] = [];

  for (const node of upstreamRefNodes) {
    const linked = entityByRefNodeId.get(node.id);
    if (linked) {
      if (linked.kind === 'character') {
        const aliases = new Set<string>(splitNameAliases(linked.name));
        const labelName = extractNameFromLabel(node.data.label ?? '');
        if (labelName) {
          for (const alias of splitNameAliases(labelName)) aliases.add(alias);
        }
        characterRefs.push({ node, names: [...aliases] });
      } else {
        sharedRefs.push(node);
      }
      continue;
    }

    if (node.type === 'stage3d') {
      sharedRefs.push(node);
      continue;
    }

    const role = typeof node.data.role === 'string' ? node.data.role.trim().toLowerCase() : '';
    if (role && SHARED_ROLE_VALUES.has(role)) {
      sharedRefs.push(node);
      continue;
    }

    const label = node.data.label ?? '';
    const prompt = node.data.prompt ?? '';
    const matchedEntityByLabel = characterEntities.find((ent) =>
      splitNameAliases(ent.name).some((alias) => matchesCharacterName(label, alias, false)),
    );

    const isCharacter =
      CHARACTER_ROLE_VALUES.has(role) ||
      Boolean(matchedEntityByLabel) ||
      CHARACTER_LABEL_RE.test(label) ||
      CHARACTER_ID_RE.test(node.id) ||
      CHARACTER_PROMPT_RE.test(prompt);

    if (!isCharacter) {
      sharedRefs.push(node);
      continue;
    }

    const aliases = new Set<string>();
    if (matchedEntityByLabel) {
      for (const alias of splitNameAliases(matchedEntityByLabel.name)) aliases.add(alias);
    }
    const labelName = extractNameFromLabel(label);
    if (labelName) {
      for (const alias of splitNameAliases(labelName)) aliases.add(alias);
    }
    characterRefs.push({ node, names: [...aliases] });
  }

  return { characterRefs, sharedRefs };
}

/**
 * Selects which upstream visual reference nodes connected to a Director node
 * should be wired into a given shot's keyframe image node.
 *
 * - Non-character shared refs (scene/prop/style/stage3d) wire to every shot.
 * - For multi-character canvases (>= 2 character turnarounds), wires only the
 *   character turnaround(s) participating in the shot so solo shots are not
 *   polluted by unrelated cast members.
 * - For single-character canvases, wires the lead character turnaround unless
 *   the shot explicitly declares `characters: []` and omits the character name.
 */
export function matchShotReferenceNodeIds(
  shot: Pick<ScriptShot, 'title' | 'scene' | 'visualPrompt' | 'motionPrompt' | 'dialogue' | 'characters'>,
  upstreamRefNodes: readonly CanvasNode[],
  entities: readonly StoryEntity[] = [],
): string[] {
  if (upstreamRefNodes.length === 0) return [];
  const { characterRefs, sharedRefs } = classifyUpstreamRefNodes(upstreamRefNodes, entities);
  const sharedIds = sharedRefs.map((n) => n.id);
  if (characterRefs.length === 0) {
    return sharedIds;
  }

  const explicitChars = Array.isArray(shot.characters)
    ? shot.characters.map((c) => String(c).trim()).filter(Boolean)
    : undefined;
  const explicitlyCharacterless = Array.isArray(shot.characters) && explicitChars!.length === 0;

  const matchedCharIds = new Set<string>();
  let hasUnmatchedExplicitEntry = false;
  if (explicitChars && explicitChars.length > 0) {
    for (const entry of explicitChars) {
      let entryMatched = false;
      for (const ref of characterRefs) {
        const matched = ref.names.some(
          (alias) =>
            entry.toLowerCase() === alias.toLowerCase() ||
            matchesCharacterName(entry, alias, true) ||
            matchesCharacterName(alias, entry, true),
        );
        if (matched) {
          matchedCharIds.add(ref.node.id);
          entryMatched = true;
        }
      }
      if (!entryMatched) {
        hasUnmatchedExplicitEntry = true;
      }
    }
  }

  if (matchedCharIds.size === 0 || hasUnmatchedExplicitEntry) {
    const visualShotText = [
      shot.title,
      shot.scene,
      shot.visualPrompt,
      shot.motionPrompt,
    ]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join('\n');
    if (visualShotText) {
      for (const ref of characterRefs) {
        if (ref.names.some((alias) => matchesCharacterName(visualShotText, alias, false))) {
          matchedCharIds.add(ref.node.id);
        }
      }
    }
    if (matchedCharIds.size === 0 && typeof shot.dialogue === 'string' && shot.dialogue.trim()) {
      for (const ref of characterRefs) {
        if (ref.names.some((alias) => matchesCharacterName(shot.dialogue!, alias, false))) {
          matchedCharIds.add(ref.node.id);
        }
      }
    }
  }

  if (matchedCharIds.size > 0) {
    return Array.from(new Set([...matchedCharIds, ...sharedIds]));
  }

  if (explicitlyCharacterless) {
    return sharedIds;
  }

  if (characterRefs.length === 1) {
    return Array.from(new Set([characterRefs[0].node.id, ...sharedIds]));
  }

  return sharedIds;
}
