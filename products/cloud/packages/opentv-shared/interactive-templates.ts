import templateData from "./interactive-templates.json" with { type: "json" };
import interactiveCopy from "./interactive-copy.json" with { type: "json" };
import { autoLayoutStoryNodes, getStoryEdges } from './interactive-engine.ts';
import { INTERACTIVE_SCHEMA_VERSION } from './interactive-types.ts';
import type {
  InteractiveStoryDocument, InteractiveTemplateMeta, StoryAspectRatio, StoryChoice,
  InteractiveTemplateTopology, StoryEffect, StoryNode,
} from './interactive-types.ts';

function frame(width: number, height: number, sky: string, light: string, art: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset=".58" stop-color="${light}"/><stop offset="1" stop-color="#090e21"/></linearGradient>
      <radialGradient id="glow"><stop stop-color="#fff6cb" stop-opacity=".9"/><stop offset="1" stop-color="${light}" stop-opacity="0"/></radialGradient>
      <linearGradient id="shade" x2="0" y2="1"><stop stop-color="#060a19" stop-opacity=".1"/><stop offset=".6" stop-color="#060a19" stop-opacity="0"/><stop offset="1" stop-color="#050812" stop-opacity=".96"/></linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#sky)"/>${art}
    <rect width="100%" height="100%" fill="url(#shade)"/>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function repeat(count: number, draw: (index: number) => string) {
  return Array.from({ length: count }, (_, index) => draw(index)).join('');
}

function stationFrame(shot: number) {
  const dawn = shot === 10;
  const red = shot === 12 || shot === 9;
  const lamp = red ? '#ff6b50' : dawn ? '#ffd39a' : '#a3f5ff';
  const train = shot >= 6;
  const focus = [0, 307, 675, 390, 328, 410, 732, 490, 812, 894, 540, 390, 680][shot];
  const zoom = [2, 7, 8, 12].includes(shot) ? 1.35 : 1;
  return frame(1280, 720, red ? '#260d24' : dawn ? '#67547f' : '#091634', red ? '#a33848' : dawn ? '#ffbd87' : '#326b85', `
    <circle cx="${focus}" cy="312" r="396" fill="url(#glow)"/>
    <circle cx="${focus}" cy="231" r="${dawn ? 114 : 52}" fill="#ffefc5" opacity=".65"/>
    ${repeat(22, index => `<rect x="${index * 61}" y="${250 + index * 43 % 120}" width="64" height="210" fill="#132442" opacity=".58"/>`)}
    <path fill="#0a142c" d="M0 425H1280V720H0Z"/>
    <path fill="#26435c" d="M0 430H630L1120 720H0Z"/>
    <path d="M0 720L602 426M1250 720L689 426M816 720L638 426" stroke="${lamp}" stroke-width="5" opacity=".6"/>
    ${repeat(12, index => `<path d="M0 ${430 + index * index * 2}h1280" stroke="#7fd6ed" opacity=".18"/>`)}
    ${train ? `<g transform="translate(${(shot % 4) * 74} 0)">
      <path fill="#0b2036" stroke="#55869c" stroke-width="4" d="M524 388L587 238Q609 207 666 204L1280 141V480L524 432Z"/>
      <path d="M553 355L601 249H737V355Z" fill="${lamp}" opacity=".69"/>
      ${repeat(7, index => `<rect x="${775 + index * 85}" y="${240 - index * 6}" width="61" height="${110 + index * 6}" rx="5" fill="${index % 3 ? lamp : '#23394f'}" opacity=".62"/>`)}
      <path d="M535 386L1280 384" stroke="#ee5945" stroke-width="14"/>
      <circle cx="586" cy="405" r="98" fill="url(#glow)"/><circle cx="586" cy="405" r="13" fill="#fff6d9"/>
    </g>` : ''}
    <path d="M0 0H1280V52L653 183L0 114Z" fill="#09152b"/>
    <path d="M0 114L653 183L1280 52M0 48L653 183L982 0" fill="none" stroke="#5a8394" stroke-width="5"/>
    ${repeat(4, index => `<g transform="translate(${64 + index * 135} ${110 + index * 16}) scale(${1 - index * .15})">
      <rect x="-16" width="32" height="481" fill="#0a172c"/><path d="M0 105L108 6H-97L0 105" fill="none" stroke="#0a172c" stroke-width="16"/>
      <path d="M29 22h83" stroke="${lamp}" stroke-width="8"/><circle cx="65" cy="26" r="78" fill="url(#glow)" opacity=".55"/>
    </g>`)}
    <g transform="translate(1028 125)"><path d="M0 -86V0" stroke="#0b1427" stroke-width="8"/><rect x="-107" width="214" height="68" rx="4" fill="#081223" stroke="#59869a" stroke-width="3"/>
      <text x="0" y="47" text-anchor="middle" fill="#ffae6d" font-size="38" letter-spacing="8" font-family="monospace">${dawn ? '05:40' : shot < 6 ? '23:59' : '00:00'}</text></g>
    ${shot === 1 ? `<path d="M900 505V291H1096V505" stroke="#0a172c" stroke-width="34" fill="none"/>
      <path d="M900 505V291H1096V505M948 391H1048M1014 357L1048 391L1014 425" stroke="${lamp}" stroke-width="6" fill="none"/>` : ''}
    ${shot === 2 ? `<path d="M200 510V445H422V510M176 433H446M186 396H436" fill="none" stroke="#10172b" stroke-width="20"/>
      <circle cx="307" cy="497" r="65" fill="url(#glow)"/><g stroke="#ffdf82" stroke-width="6" fill="none">
        <circle cx="287" cy="497" r="12"/><path d="M299 497H340V510M326 497V507"/></g>` : ''}
    <g transform="translate(${focus} 568) scale(${zoom})">
      <ellipse cy="7" rx="114" ry="11" fill="#070e22" opacity=".8"/>
      <path d="M-19 -31L-29 2H-7L0 -36L8 2H29L18 -46Z" fill="#070f20"/>
      <path d="M-37 -149Q-48 -224 0 -220Q43 -218 32 -153L67 -40Q25 -19 -66 -36Z" fill="#091021" stroke="${lamp}" stroke-width="2"/>
      <path d="M-31 -163Q2 -142 39 -162L102 -130L48 -137Q6 -127 -32 -149Z" fill="#ec584a"/>
      <path d="M19 -265V-108" stroke="#211327" stroke-width="5"/>
      <path d="M-125 -215Q8 -342 152 -215Q74 -231 -125 -215" fill="#ad2e3b"/>
      <path d="M-60 -220Q12 -338 87 -220Q28 -227 -60 -220" fill="#ee5244"/>
    </g>
    ${dawn ? '' : repeat(98, index => `<path d="M${index * 223 % 1340} ${index * 157 % 712}l-10 31" stroke="#b4d9eb" stroke-width="${index % 3 + 1}" opacity=".24"/>`)}
    ${shot === 4 || shot === 8 ? `<g transform="translate(620 309) rotate(38)" stroke="#ffdf82" fill="none" stroke-width="16">
      <circle r="122" fill="url(#glow)" stroke="none"/><circle r="35"/><path d="M0 36V170H42M0 131H29"/></g>` : ''}`);
}

function neonFrame(shot: number) {
  const accent = shot === 6 ? '#ff575e' : shot === 5 ? '#71ffb9' : '#59faff';
  const scale = [0, .65, 1.1, .82, 1, .76, 1.24][shot];
  return frame(720, 1280, '#120e31', shot === 6 ? '#b91444' : '#3f378e', `
    <circle cx="360" cy="616" r="350" fill="url(#glow)"/>
    ${[-1, 1].map(side => `<g transform="translate(360 0) scale(${side} 1)">
      <path d="M68 688V350L178 277V128L360 0V976Z" fill="#100e28"/>
      ${repeat(5, index => `<path d="M${90 + index * 58} ${410 - index * 60}v218" stroke="${side > 0 ? accent : '#ff489d'}" stroke-width="${5 + index * 3}"/>`)}
      <path d="M66 694L360 1020M102 743L297 1210" stroke="${side > 0 ? accent : '#ff489d'}" stroke-width="9" opacity=".7"/>
    </g>`).join('')}
    ${repeat(78, index => `<path d="M${index * 107 % 760} ${(index * 191 + shot * 59) % 1200}l-12 51" stroke="#bbeaff" stroke-width="3" opacity=".36"/>`)}
    <ellipse cx="360" cy="886" rx="226" ry="42" stroke="${accent}" stroke-width="4" fill="none"/>
    <g transform="translate(360 ${shot === 1 ? 830 : 595}) rotate(${shot * 11 - 36}) scale(${scale})" stroke="${accent}" stroke-width="7">
      <circle r="210" fill="url(#glow)" stroke="none"/>
      ${repeat(4, index => `<path transform="rotate(${index * 90})" d="M-60 80v35M-30 80v35M0 80v35M30 80v35M60 80v35"/>`)}
      <rect x="-82" y="-82" width="164" height="164" rx="16" fill="#141534"/>
      <rect x="-47" y="-47" width="94" height="94" rx="8" fill="${accent}" fill-opacity=".4"/>
    </g>`);
}

function palaceFrame(shot: number) {
  const gold = shot === 5;
  const night = shot === 6;
  const scale = [0, 1, 1.22, .83, 1.38, .94, .78][shot];
  return frame(720, 1280, night ? '#10142c' : '#42172d', gold ? '#efb65b' : night ? '#5f5d80' : '#ce6150', `
    <circle cx="${shot % 2 ? 420 : 270}" cy="392" r="345" fill="url(#glow)"/>
    <circle cx="${shot % 2 ? 420 : 270}" cy="392" r="177" fill="#ffe3a5" opacity=".82"/>
    <path d="M0 706L360 529L720 706V1280H0Z" fill="#47182c"/>
    ${repeat(3, index => `<g transform="translate(360 ${392 + index * 114}) scale(${.55 + index * .25})">
      <rect x="-265" width="530" height="205" fill="#631c29"/>
      ${repeat(11, column => `<rect x="${column * 48 - 252}" y="25" width="26" height="100" fill="#fbb966" opacity=".65"/>`)}
      <path d="M-394 -68Q-309 4 0 -119Q309 4 394 -68L314 12H-314Z" fill="#211528" stroke="#ffca77" stroke-width="5"/>
    </g>`)}
    ${[-1, 1].map(side => `<g transform="translate(360 0) scale(${side} 1)">
      <path d="M241 0H360V1280H252Z" fill="#420f1b"/><path d="M260 0V1100M322 0V1100" stroke="#b74836" stroke-width="10"/>
      <path d="M0 0Q211 104 257 419L360 569V0Z" fill="#770f27"/><path d="M0 0Q211 104 257 419" fill="none" stroke="#ffbb69" stroke-width="9"/>
      <path d="M198 0V384" stroke="#dda15a" stroke-width="4"/><ellipse cx="198" cy="298" rx="45" ry="70" fill="#bd2935"/>
      <circle cx="198" cy="298" r="95" fill="url(#glow)"/><path d="M168 231h60M168 365h60" stroke="#512132" stroke-width="12"/>
    </g>`).join('')}
    <path d="M0 838H720V1280H0Z" fill="#240f22"/>
    ${repeat(8, index => `<path d="M0 ${850 + index * index * 8}h720" stroke="#b45c44" stroke-width="5"/>`)}
    <g transform="translate(360 610) scale(${scale})">
      <path d="M-73 38Q-99 -97 -55 -101Q-69 -150 0 -140Q70 -150 55 -101Q99 -97 73 38L128 280H-128Z" fill="#1b1021"/>
      <path d="M-74 -89L-112 -162L-37 -120L0 -195L37 -120L112 -162L74 -89Q0 -70 -74 -89" fill="#d08c3e" stroke="#ffda86" stroke-width="5"/>
      ${repeat(9, index => `<path d="M${index * 21 - 84} -108v${59 + Math.abs(index - 4) * 21}" stroke="#ffd27d" stroke-width="3" stroke-dasharray="4 5"/>`)}
      <path d="M-55 35L-166 91L-250 404L-106 321L-171 623H171L106 321L250 404L166 91L55 35Q0 144 -55 35" fill="${gold ? '#b67228' : night ? '#34213b' : '#951832'}" stroke="#ffd185" stroke-width="5"/>
      <path d="M-166 95Q0 230 166 95M-121 285Q0 251 121 285M-87 48L0 160L87 48" stroke="#f2b45b" stroke-width="12" fill="none"/>
      <circle cy="164" r="23" fill="#60aea0" stroke="#ffd36d" stroke-width="7"/>
    </g>
    ${repeat(50, index => `<ellipse cx="${index * 151 % 720}" cy="${(index * 263 + shot * 41) % 1110}" rx="3" ry="6" fill="#ffd88a" opacity=".64"/>`)}`);
}

function landscape(focus: number) {
  return frame(1280, 720, '#1c3157', focus === 2 ? '#7cdbb3' : '#ffc186', `
      <g transform="translate(${[0, 310, -340][focus]} 0)">
        <circle cx="320" cy="244" r="225" fill="url(#glow)"/><circle cx="320" cy="244" r="90" fill="#ffefbe"/>
        ${repeat(16, i => `<path fill="#374368" d="M${i * 43 - 65} 465v-${100 + i * 73 % 180}h38V465Z"/>`)}
        ${repeat(18, i => `<path fill="#103945" d="M${i * 44 + 595} 460l58 -${170 + i * 59 % 220}L${i * 44 + 711} 460Z"/>`)}
        <path fill="#17273c" d="M-330 423H1630V720H-330Z"/>
        <path fill="#e5b284" d="M485 720L580 540L285 423H335L640 505L965 423H1015L700 540L795 720Z"/>
        <path d="M640 505V282M640 301H540L514 320L540 339H740L766 358L740 377H640" stroke="#331f31" stroke-width="15" fill="#f6c576"/>
      </g>`);
}

function emblem(sky: string, light: string, glyph: string) {
  return frame(720, 1280, sky, light, `
    <circle cx="360" cy="492" r="330" fill="url(#glow)" opacity=".55"/>
    <g transform="translate(360 492)" stroke="#fff5d8" stroke-width="5" fill="none">
      <circle r="249" stroke-dasharray="2 24.08"/><circle r="210" fill="${sky}" fill-opacity=".68"/>
      <path d="${glyph}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
    </g>`);
}

const studio = (art: string) => frame(720, 1280, '#181934', '#8885ab', `
    <circle cx="360" cy="510" r="390" fill="url(#glow)" opacity=".6"/>${art}`);
const speaker = (fill: string, x = 360, scale = 1) => `
    <g transform="translate(${x} 576) scale(${scale})">
      <ellipse cy="192" rx="183" ry="26" fill="#11122a" opacity=".45"/>
      <rect x="-140" y="-190" width="280" height="380" rx="84" fill="${fill}" stroke="#fff" stroke-width="4"/>
      <circle cy="34" r="108" fill="#16172c" stroke="#dedff8" stroke-width="6"/>
      <circle cy="34" r="78" fill="none" stroke="${fill}" stroke-width="8" stroke-dasharray="3 6"/>
      <circle cy="-121" r="31" fill="#f6d99e"/><path d="M0 -140v19" stroke="#432c37" stroke-width="6"/>
    </g>`;

type FrameSpec =
  | { kind: 'station' | 'palace' | 'neon'; shot: number }
  | { kind: 'landscape'; focus: number }
  | { kind: 'emblem'; sky: string; light: string; glyph: string }
  | { kind: 'gift' }
  | { kind: 'speaker'; fill: string; scale: number }
  | { kind: 'colors'; fills: string[] };

function renderFrame(spec: FrameSpec): string {
  switch (spec.kind) {
    case 'station': return stationFrame(spec.shot);
    case 'palace': return palaceFrame(spec.shot);
    case 'neon': return neonFrame(spec.shot);
    case 'landscape': return landscape(spec.focus);
    case 'emblem': return emblem(spec.sky, spec.light, spec.glyph);
    case 'speaker': return studio(speaker(spec.fill, 360, spec.scale));
    case 'colors': return studio(spec.fills.map((fill, i) => speaker(fill, 144 + i * 216, .65)).join(''));
    case 'gift': return studio(`
      <rect x="138" y="354" width="444" height="444" rx="22" fill="#312c51" stroke="#f9dfb1" stroke-width="4"/>
      <path d="M360 354V798M138 576H582" stroke="#edc581" stroke-width="53"/>
      <circle cx="360" cy="576" r="86" fill="#b34857" stroke="#ffedbc" stroke-width="8"/>`);
  }
}

type StoryOptions = { projectId: string; storyId?: string; title?: string; sourceCanvasId?: string };

export function createBlankStory(opts: StoryOptions & { aspectRatio?: StoryAspectRatio }): InteractiveStoryDocument {
  const now = new Date().toISOString();
  const startNodeId = 'scene-1';
  return {
    schemaVersion: INTERACTIVE_SCHEMA_VERSION, storyVersion: 1, id: opts.storyId ?? `story-${crypto.randomUUID()}`,
    projectId: opts.projectId, sourceCanvasId: opts.sourceCanvasId, sourceKind: 'blank',
    title: opts.title ?? interactiveCopy.story.untitled, aspectRatio: opts.aspectRatio ?? '16:9', createdAt: now, updatedAt: now,
    startNodeId, variables: [], nodes: [{
      id: startNodeId, code: '01', title: interactiveCopy.story.opening, role: 'main', position: { x: 64, y: 64 },
      media: { kind: 'placeholder', durationMs: 8000 }, events: [], choices: [],
    }],
  };
}

type TemplateDefinition = Required<Pick<InteractiveStoryDocument, 'nodes' | 'variables' | 'cast' | 'production'>> & {
  meta: Omit<InteractiveTemplateMeta, 'nodeCount' | 'endingCount'>;
  layout: Array<{ x: number; y: number }>;
};

type TemplateScene = Pick<StoryNode, 'id' | 'title' | 'visualPrompt'> &
  Partial<Pick<StoryNode, 'role' | 'events' | 'branchInteraction' | 'choiceTrigger' | 'nextNodeId' | 'ending' | 'characterIds' | 'subtitles'>> & {
    dialogue: string;
    preview: { x: number; y: number };
    frame: FrameSpec;
    sharedAsset?: boolean;
    durationMs?: number;
    choices?: Array<Omit<StoryChoice, 'effects'> & { effects: (StoryEffect | string)[] }>;
  };

type TemplateSource = Omit<TemplateDefinition, 'nodes' | 'layout'> & {
  sharedEffects?: Record<string, StoryEffect>;
  nodes: TemplateScene[];
};

function buildTemplate({ nodes, sharedEffects = {}, ...settings }: TemplateSource): TemplateDefinition {
  return {
    ...settings,
    layout: nodes.map(node => node.preview),
    nodes: nodes.map(({ id, title, dialogue, preview: _preview, frame, durationMs = 8000, sharedAsset, choices = [], ...extra }, index) => {
      const url = renderFrame(frame);
      return {
        id, code: String(index + 1).padStart(2, '0'), title, dialogue, summary: dialogue, role: 'main',
        position: { x: 0, y: 0 },
        media: { kind: 'storyboard', url, posterUrl: url, durationMs, placeholderConfirmed: true,
          ...(sharedAsset && { assetPath: url }) },
        choices: choices.map(choice => ({
          ...choice,
          effects: choice.effects.map(effect => typeof effect === 'string' ? sharedEffects[effect] : effect),
        })),
        events: [], ...extra,
      };
    }),
  };
}

const definitions = (templateData as TemplateSource[]).map(buildTemplate);

function previewTopology(nodes: StoryNode[], layout: TemplateDefinition['layout']): InteractiveTemplateTopology {
  const edges: InteractiveTemplateTopology['edges'] = [];
  for (const node of nodes) {
    // Draw shared destinations only once (e.g. timeout and incorrect answer).
    const seen = new Set<string>();
    for (const { targetNodeId, kind } of getStoryEdges(node)) {
      if (seen.has(targetNodeId)) continue;
      seen.add(targetNodeId);
      edges.push({ from: node.id, to: targetNodeId, dashed: kind === 'hidden_route' });
    }
  }
  return { edges, nodes: nodes.map(({ id, role, choices }, index) => {
    const { x, y } = layout[index];
    return { id, role, x, y, hasChoice: choices.length > 0 };
  }) };
}

export const INTERACTIVE_TEMPLATES: InteractiveTemplateMeta[] = definitions.map(({ nodes, layout, meta }) => ({
  ...meta, nodeCount: nodes.length, endingCount: nodes.filter(node => node.role === 'ending').length,
  interactionCount: nodes.filter(node => node.choices.length || node.events.some(event => event.kind !== 'variable_adjust')).length,
  topology: previewTopology(nodes, layout),
}));

const INTERACTIVE_CATEGORY_EN: Record<string, string> = {
  悬疑: 'Suspense',
  古风: 'Historical',
  科幻: 'Sci-Fi',
  冒险: 'Adventure',
  测评: 'Quiz',
  营销: 'Marketing',
  剧情: 'Drama',
  短剧: 'Short Drama',
  互动: 'Interactive',
};

const INTERACTIVE_TEMPLATE_EN: Record<
  string,
  { title: string; subtitle?: string; description: string; category: string; tags: string[] }
> = {
  'midnight-station': {
    title: 'Midnight Last Train',
    subtitle: 'After midnight, every train departs for yesterday.',
    description:
      'Your sister, missing for ten years, stands in the rain holding a one-way ticket. You have one train ride to uncover the truth.',
    category: 'Suspense',
    tags: ['Suspense', 'Trust Meter', 'Hidden Ending', 'Character Control'],
  },
  'palace-reborn-vertical': {
    title: 'Palace Coup at Dawn',
    subtitle: 'Reborn on the night of your execution — eight seconds before the imperial seal falls.',
    description:
      'Someone swapped the imperial decree before the court. Seize the seal in open hall, or force the scribe to name the mastermind?',
    category: 'Historical',
    tags: ['Rebirth', 'Palace Drama', 'Timed Choice'],
  },
  'neon-rain-drama': {
    title: 'Neon Rain: Memory Chip',
    subtitle: 'A glowing memory chip in a rain-soaked alley — 30 seconds to decide its fate.',
    description:
      'A 9:16 vertical interactive short drama built from real OpenTV AI live-action video clips with classic choice buttons and multiple endings.',
    category: 'Sci-Fi',
    tags: ['AI Live-Action', 'Short Drama', 'Cyber Suspense'],
  },
  'fork-road': {
    title: 'The Fork in the Road',
    subtitle: 'One letter, two paths.',
    description:
      'Follow the courier and choose between the bell tower and the fireflies to reach two distinct endings.',
    category: 'Adventure',
    tags: ['Branching Choice', 'Starter Template', 'Two-Way Split'],
  },
  'quiz-gauntlet': {
    title: 'Three-Round Timed Quiz',
    subtitle: 'Eight seconds per question to light up the observatory.',
    description:
      'Answer three astronomy questions in a row to claim victory — one wrong answer or timeout sends you back.',
    category: 'Quiz',
    tags: ['Timed Choice', 'Quiz Challenge', 'Interactive Trivia'],
  },
  'personality-test': {
    title: 'Hidden Personality Test',
    subtitle: 'Shape an ordinary day in your own way.',
    description:
      'From morning commute to dinner, three everyday choices quietly tally hidden traits to reveal your persona.',
    category: 'Quiz',
    tags: ['Branching Choice', 'Hidden Stats', 'Multi-Ending Quiz'],
  },
  'unboxing-showcase': {
    title: 'Interactive Product Unboxing',
    subtitle: 'Unseal, wake, and pick your signature colorway.',
    description:
      'Tap the gift box seal, triple-tap to wake the speaker, and choose your favorite colorway to explore close-up details.',
    category: 'Marketing',
    tags: ['Hotspot Click', 'Rapid Tap', 'Product Showcase'],
  },
};

function isZhLocale(locale?: string | null): boolean {
  if (!locale) return true;
  return locale.trim().toLowerCase().startsWith('zh');
}

export function localizeInteractiveTemplateMeta(
  meta: InteractiveTemplateMeta,
  locale?: string | null,
): InteractiveTemplateMeta {
  if (isZhLocale(locale)) return meta;
  const en = INTERACTIVE_TEMPLATE_EN[meta.id];
  if (en) {
    return {
      ...meta,
      title: en.title,
      ...(en.subtitle ? { subtitle: en.subtitle } : {}),
      description: en.description,
      category: en.category,
      tags: en.tags,
    };
  }
  const translatedCategory = meta.category ? (INTERACTIVE_CATEGORY_EN[meta.category] ?? meta.category) : meta.category;
  return {
    ...meta,
    ...(translatedCategory ? { category: translatedCategory } : {}),
  };
}

export function getLocalizedInteractiveTemplates(locale?: string | null): InteractiveTemplateMeta[] {
  return INTERACTIVE_TEMPLATES.map(item => localizeInteractiveTemplateMeta(item, locale));
}

export function createStoryFromTemplate(templateId: string, opts: StoryOptions): InteractiveStoryDocument {
  const template = definitions.find(item => item.meta.id === templateId);
  if (!template) throw new Error(`${interactiveCopy.story.unknownTemplate} ${templateId}`);
  const { nodes, variables, cast, production } = structuredClone(template);
  const startNodeId = nodes[0].id;
  return {
    ...createBlankStory({ ...opts, title: opts.title ?? template.meta.title, aspectRatio: template.meta.aspectRatio }),
    sourceKind: 'template', templateId, description: template.meta.description, coverUrl: nodes[0].media.url,
    startNodeId, nodes: autoLayoutStoryNodes(nodes, startNodeId),
    defaultBranchMode: templateId === 'midnight-station' ? 'character_walk' : 'drama_buttons',
    variables, cast, production,
  };
}
