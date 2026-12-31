/**
 * Deterministic SVG visual-style cover generator for Design Skills.
 * Produces lightweight 16:10 (400x250) micro-UI / composition artwork so every
 * skill card in Super Agent Discovery and Resource Picker renders a distinct,
 * category-appropriate cover without bundling raster assets.
 */
import type { DesignSkillSummary } from './design-project.ts';

type SkillCoverInput = Pick<DesignSkillSummary, 'id' | 'title' | 'description' | 'category' | 'scenario'>;

type Palette = readonly [bg: string, surface: string, accent: string, fg: string, sub: string];

type Motif =
  | 'faq'
  | 'auth'
  | 'mobile'
  | 'luxury'
  | 'split'
  | 'editorial'
  | 'dashboard'
  | 'diagram'
  | 'deck'
  | 'document'
  | 'motion'
  | 'audio'
  | 'shader'
  | 'figma'
  | 'tokens'
  | 'poster'
  | 'gallery'
  | 'grid';

const PALETTES: readonly Palette[] = [
  ['#10131A', '#1B2230', '#38BDF8', '#E2E8F0', '#64748B'], // sky slate
  ['#0F1115', '#1C2029', '#A78BFA', '#F8FAFC', '#818CF8'], // violet ink
  ['#141210', '#241F1A', '#F97316', '#FAF7F2', '#FB923C'], // editorial ember
  ['#0B1416', '#132428', '#2DD4BF', '#ECFEFF', '#5EEAD4'], // teal blueprint
  ['#12101C', '#211B33', '#F472B6', '#FDF2F8', '#C084FC'], // rose studio
  ['#1A1714', '#2A251F', '#D4AF7A', '#F6F1E9', '#A68B64'], // warm champagne
  ['#0E1512', '#17261F', '#34D399', '#ECFDF5', '#6EE7B7'], // emerald mint
  ['#151218', '#251E2B', '#FB7185', '#FFF1F2', '#FDA4AF'], // coral dusk
  ['#111318', '#1D222D', '#60A5FA', '#EFF6FF', '#93C5FD'], // cobalt craft
  ['#16140F', '#262218', '#FBBF24', '#FFFBEB', '#FCD34D'], // amber signal
];

const GENERAL_MOTIFS: readonly Motif[] = ['grid', 'editorial', 'tokens', 'split', 'dashboard'];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function xml(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  })[ch]!);
}

function pickMotif(skill: SkillCoverInput, hash: number): Motif {
  const idText = `${skill.id} ${skill.title}`.toLowerCase();
  const haystack = `${idText} ${skill.description}`.toLowerCase();

  // Check explicit ID/title motifs first so generic description words like "workflow" do not override domain artwork.
  if (/\b(dubbing|lipsync|audio|music|sound|voice)\b/.test(idText)) return 'audio';
  if (/\b(playable[- ]?game|game[- ]?pv|game[- ]?builder|blindbox|blind[- ]?box|3d|shader)\b/.test(idText)) return 'shader';
  if (/\b(lookbook|style[- ]?bible|script[- ]?doctor)\b/.test(idText)) return 'document';
  if (/\b(turnaround|relight|upscale|realism|portrait)\b/.test(idText)) return 'gallery';
  if (/\b(thumbnail|cover[- ]?maker|ecommerce|listing|poster|xiaohongshu)\b/.test(idText)) return 'poster';
  if (/\b(packaging|brandkit|brand[- ]?packaging)\b/.test(idText)) return 'figma';
  if (/\b(video|remix|storyboard|cinema|vfx|transition|ugc|motion|hyperframes)\b/.test(idText)) return 'motion';

  if (/\b(faq|accordion|help[- ]?center)\b/.test(haystack)) return 'faq';
  if (/\b(login|auth|sign[- ]?in|sign[- ]?up|onboarding)\b/.test(haystack)) return 'auth';
  if (/\b(mobile|ios|android|swiftui|app[- ]?store)\b/.test(haystack)) return 'mobile';
  if (/\b(luxury|minimalist|editorial|magazine|serif)\b/.test(haystack)) return 'luxury';
  if (/\b(image[- ]?to[- ]?code|web[- ]?clone|redesign|screenshot|audit)\b/.test(haystack)) return 'split';
  if (/\b(taste|anti[- ]?slop|art[- ]?direction|awwwards|creative[- ]?director)\b/.test(haystack)) return 'editorial';
  if (/\b(dashboard|chart|kpi|d3|data[- ]?report|visuali[sz]ation|analytics)\b/.test(haystack)) return 'dashboard';
  if (/\b(diagram|mermaid|flowchart|architecture|workflow|agent[- ]?browser|brainstorm)\b/.test(haystack)) return 'diagram';
  if (/\b(deck|slide|ppt|presentation|pitch)\b/.test(haystack)) return 'deck';
  if (/\b(doc|document|copywriting|readme|prd|article|report|paper|script[- ]?doctor|lookbook|bible)\b/.test(haystack)) return 'document';
  if (/\b(motion|animat|video|hyperframes|remotion|orbit|cinema|storyboard|vfx|transition|ugc|remix|camera)\b/.test(haystack)) return 'motion';
  if (/\b(audio|music|sound|speech|voice|album|dubbing|lipsync)\b/.test(haystack)) return 'audio';
  if (/\b(3d|webgl|shader|three\.?js|algorithmic|blind[- ]?box|playable[- ]?game|game[- ]?pv|game[- ]?builder)\b/.test(haystack)) return 'shader';
  if (/\b(figma|vector|svg|icon|logo|packaging)\b/.test(haystack)) return 'figma';
  if (/\b(brand|design[- ]?system|token|color|palette|typography|guideline)\b/.test(haystack)) return 'tokens';
  if (/\b(ad[- ]?creative|marketing|poster|xiaohongshu|twitter|social|card[- ]|thumbnail|cover[- ]?maker|ecommerce|listing)\b/.test(haystack)) return 'poster';
  if (/\b(image|photo|illustrat|canvas|midjourney|flux|banana|turnaround|character|relight|upscale|realism|slop|portrait)\b/.test(haystack)) return 'gallery';

  if (skill.scenario === 'deck') return 'deck';
  if (skill.scenario === 'document') return 'document';
  if (skill.scenario === 'web-clone') return 'split';

  switch (skill.category) {
    case 'animation-motion':
    case 'video-generation':
      return 'motion';
    case 'image-generation':
    case 'assets':
      return 'gallery';
    case 'design-systems':
      return 'tokens';
    case 'creative-direction':
      return 'editorial';
    case 'figma':
      return 'figma';
    case 'marketing-creative':
      return 'poster';
    case 'web-artifacts':
    case 'design-engineering':
      return 'grid';
    case 'documents':
    case 'documentation':
      return 'document';
    case 'slides':
      return 'deck';
    case 'audio-music':
      return 'audio';
    case 'screenshots':
      return 'split';
    case 'diagrams':
    case 'agent-workflow':
      return 'diagram';
    case '3d-shaders':
      return 'shader';
    default:
      return GENERAL_MOTIFS[hash % GENERAL_MOTIFS.length];
  }
}

function pickPalette(skill: SkillCoverInput, motif: Motif, hash: number): Palette {
  if (motif === 'luxury') return PALETTES[5];
  if (motif === 'faq') return PALETTES[0];
  if (motif === 'mobile') return PALETTES[4];
  if (motif === 'split') return PALETTES[3];
  if (motif === 'editorial') return PALETTES[2];
  return PALETTES[hash % PALETTES.length];
}

function shortLabel(title: string, maxLen = 14): string {
  const clean = title.trim().replace(/\s+/g, ' ');
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function renderArtwork(motif: Motif, palette: Palette, skill: SkillCoverInput, hash: number): string {
  const [bg, surface, accent, fg, sub] = palette;
  const tag = xml((skill.category || 'design-skill').replace(/[-_]/g, ' ').toUpperCase().slice(0, 18));
  const heading = xml(shortLabel(skill.title, 15));

  switch (motif) {
    case 'faq':
      return `
        <rect x="44" y="42" width="312" height="32" rx="8" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <circle cx="62" cy="58" r="5" fill="none" stroke="${accent}" stroke-width="2"/>
        <rect x="76" y="54" width="96" height="8" rx="4" fill="${fg}" fill-opacity="0.45"/>
        <rect x="44" y="88" width="312" height="58" rx="10" fill="${surface}" stroke="${accent}" stroke-opacity="0.55"/>
        <rect x="60" y="102" width="132" height="9" rx="4.5" fill="${fg}" fill-opacity="0.9"/>
        <rect x="60" y="119" width="236" height="6" rx="3" fill="${fg}" fill-opacity="0.32"/>
        <rect x="60" y="131" width="176" height="6" rx="3" fill="${fg}" fill-opacity="0.22"/>
        <circle cx="336" cy="107" r="7" fill="${accent}" fill-opacity="0.2"/>
        <path d="M332 107h8" stroke="${accent}" stroke-width="2" stroke-linecap="round"/>
        <rect x="44" y="158" width="312" height="30" rx="8" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="60" y="169" width="148" height="8" rx="4" fill="${fg}" fill-opacity="0.55"/>
        <path d="M332 173h8M336 169v8" stroke="${fg}" stroke-opacity="0.4" stroke-width="1.8" stroke-linecap="round"/>
        <rect x="44" y="198" width="312" height="26" rx="8" fill="${surface}" stroke="${fg}" stroke-opacity="0.08"/>
        <rect x="60" y="207" width="118" height="7" rx="3.5" fill="${fg}" fill-opacity="0.4"/>
      `;

    case 'auth':
      return `
        <rect x="108" y="34" width="184" height="184" rx="14" fill="${surface}" stroke="${fg}" stroke-opacity="0.16"/>
        <circle cx="200" cy="64" r="14" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-opacity="0.7"/>
        <circle cx="200" cy="64" r="5" fill="${accent}"/>
        <rect x="148" y="88" width="104" height="8" rx="4" fill="${fg}" fill-opacity="0.85"/>
        <rect x="128" y="110" width="144" height="24" rx="6" fill="${bg}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="138" y="119" width="66" height="6" rx="3" fill="${fg}" fill-opacity="0.35"/>
        <rect x="128" y="142" width="144" height="24" rx="6" fill="${bg}" stroke="${accent}" stroke-opacity="0.5"/>
        <rect x="138" y="151" width="48" height="6" rx="3" fill="${fg}" fill-opacity="0.5"/>
        <rect x="128" y="176" width="144" height="26" rx="8" fill="${accent}"/>
        <rect x="172" y="186" width="56" height="6" rx="3" fill="${bg}" fill-opacity="0.85"/>
      `;

    case 'mobile':
      return `
        <rect x="86" y="34" width="112" height="186" rx="20" fill="${surface}" stroke="${fg}" stroke-opacity="0.2" stroke-width="1.5"/>
        <rect x="124" y="44" width="36" height="6" rx="3" fill="${bg}"/>
        <rect x="98" y="60" width="88" height="54" rx="10" fill="${accent}" fill-opacity="0.88"/>
        <rect x="108" y="72" width="44" height="7" rx="3.5" fill="${bg}" fill-opacity="0.9"/>
        <rect x="108" y="85" width="62" height="6" rx="3" fill="${bg}" fill-opacity="0.5"/>
        <rect x="98" y="124" width="40" height="36" rx="8" fill="${fg}" fill-opacity="0.1"/>
        <rect x="146" y="124" width="40" height="36" rx="8" fill="${sub}" fill-opacity="0.22"/>
        <rect x="98" y="170" width="88" height="28" rx="10" fill="${fg}" fill-opacity="0.12"/>
        <rect x="214" y="54" width="106" height="166" rx="18" fill="${surface}" stroke="${accent}" stroke-opacity="0.45" stroke-width="1.5"/>
        <rect x="226" y="72" width="82" height="10" rx="5" fill="${fg}" fill-opacity="0.8"/>
        <rect x="226" y="92" width="82" height="44" rx="9" fill="${sub}" fill-opacity="0.2"/>
        <rect x="226" y="146" width="82" height="24" rx="8" fill="${fg}" fill-opacity="0.09"/>
        <rect x="226" y="180" width="82" height="24" rx="12" fill="${accent}"/>
      `;

    case 'luxury':
      return `
        <rect x="34" y="30" width="332" height="190" rx="4" fill="none" stroke="${accent}" stroke-opacity="0.4"/>
        <rect x="42" y="38" width="316" height="174" rx="2" fill="none" stroke="${accent}" stroke-opacity="0.16"/>
        <text x="200" y="82" text-anchor="middle" font-size="11" letter-spacing="3.5" fill="${accent}" font-family="Georgia, 'Times New Roman', serif">${tag}</text>
        <text x="200" y="136" text-anchor="middle" font-size="34" font-weight="400" letter-spacing="0.5" fill="${fg}" font-family="Georgia, 'Times New Roman', serif">${heading}</text>
        <line x1="156" y1="156" x2="244" y2="156" stroke="${accent}" stroke-opacity="0.7"/>
        <text x="200" y="180" text-anchor="middle" font-size="10.5" letter-spacing="2.2" fill="${fg}" fill-opacity="0.52" font-family="ui-sans-serif, system-ui, sans-serif">EDITORIAL · CRAFT · SYSTEM</text>
      `;

    case 'split':
      return `
        <rect x="36" y="42" width="152" height="168" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="48" y="54" width="128" height="86" rx="8" fill="${accent}" fill-opacity="0.18"/>
        <circle cx="88" cy="86" r="16" fill="${accent}" fill-opacity="0.9"/>
        <path d="M58 130 L94 98 L122 120 L144 102 L166 130 Z" fill="${sub}" fill-opacity="0.72"/>
        <rect x="48" y="152" width="84" height="7" rx="3.5" fill="${fg}" fill-opacity="0.75"/>
        <rect x="48" y="166" width="112" height="6" rx="3" fill="${fg}" fill-opacity="0.28"/>
        <rect x="48" y="180" width="64" height="14" rx="7" fill="${accent}"/>
        <path d="M196 126 L210 126 M205 120 L211 126 L205 132" stroke="${accent}" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="218" y="42" width="146" height="168" rx="12" fill="${bg}" stroke="${accent}" stroke-opacity="0.45"/>
        <circle cx="234" cy="58" r="3.5" fill="#F87171"/>
        <circle cx="246" cy="58" r="3.5" fill="#FBBF24"/>
        <circle cx="258" cy="58" r="3.5" fill="#34D399"/>
        <rect x="232" y="76" width="66" height="6" rx="3" fill="${accent}"/>
        <rect x="244" y="92" width="96" height="6" rx="3" fill="${fg}" fill-opacity="0.65"/>
        <rect x="244" y="108" width="82" height="6" rx="3" fill="${sub}" fill-opacity="0.75"/>
        <rect x="256" y="124" width="90" height="6" rx="3" fill="${fg}" fill-opacity="0.4"/>
        <rect x="256" y="140" width="70" height="6" rx="3" fill="${accent}" fill-opacity="0.6"/>
        <rect x="244" y="156" width="88" height="6" rx="3" fill="${fg}" fill-opacity="0.5"/>
        <rect x="232" y="172" width="54" height="6" rx="3" fill="${accent}"/>
      `;

    case 'editorial': {
      const words = skill.title.trim().split(/\s+/).filter(Boolean);
      const line1 = xml((words[0] || 'Craft').slice(0, 10));
      const line2 = xml((words[1] || 'System').slice(0, 10));
      return `
        <line x1="36" y1="54" x2="364" y2="54" stroke="${fg}" stroke-opacity="0.16"/>
        <text x="36" y="45" font-size="11" font-weight="600" letter-spacing="1.6" fill="${fg}" fill-opacity="0.55" font-family="ui-sans-serif, system-ui, sans-serif">${tag}</text>
        <text x="36" y="118" font-size="38" font-weight="800" letter-spacing="-1.2" fill="${fg}" font-family="ui-sans-serif, system-ui, sans-serif">${line1}</text>
        <text x="36" y="158" font-size="38" font-weight="800" letter-spacing="-1.2" fill="${accent}" font-family="ui-sans-serif, system-ui, sans-serif">${line2}.</text>
        <rect x="228" y="72" width="136" height="136" rx="14" fill="${surface}" stroke="${accent}" stroke-opacity="0.5"/>
        <rect x="244" y="88" width="104" height="64" rx="8" fill="${accent}"/>
        <path d="M262 134 L286 106 L306 124 L322 108 L334 134 Z" fill="${bg}" fill-opacity="0.85"/>
        <rect x="244" y="164" width="76" height="7" rx="3.5" fill="${fg}" fill-opacity="0.8"/>
        <rect x="244" y="178" width="96" height="6" rx="3" fill="${fg}" fill-opacity="0.3"/>
        <line x1="36" y1="194" x2="206" y2="194" stroke="${fg}" stroke-opacity="0.16"/>
        <rect x="36" y="204" width="120" height="6" rx="3" fill="${fg}" fill-opacity="0.35"/>
      `;
    }

    case 'dashboard':
      return `
        <rect x="36" y="36" width="100" height="58" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="48" y="48" width="38" height="6" rx="3" fill="${fg}" fill-opacity="0.4"/>
        <rect x="48" y="64" width="60" height="14" rx="4" fill="${accent}"/>
        <rect x="150" y="36" width="100" height="58" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="162" y="48" width="44" height="6" rx="3" fill="${fg}" fill-opacity="0.4"/>
        <rect x="162" y="64" width="52" height="14" rx="4" fill="${fg}" fill-opacity="0.85"/>
        <rect x="264" y="36" width="100" height="58" rx="10" fill="${surface}" stroke="${accent}" stroke-opacity="0.4"/>
        <rect x="276" y="48" width="34" height="6" rx="3" fill="${fg}" fill-opacity="0.4"/>
        <rect x="276" y="64" width="66" height="14" rx="4" fill="${sub}"/>
        <rect x="36" y="106" width="328" height="108" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="60" y="156" width="22" height="40" rx="5" fill="${fg}" fill-opacity="0.18"/>
        <rect x="94" y="138" width="22" height="58" rx="5" fill="${fg}" fill-opacity="0.28"/>
        <rect x="128" y="148" width="22" height="48" rx="5" fill="${sub}" fill-opacity="0.55"/>
        <rect x="162" y="124" width="22" height="72" rx="5" fill="${accent}"/>
        <rect x="196" y="142" width="22" height="54" rx="5" fill="${accent}" fill-opacity="0.72"/>
        <path d="M238 178 C258 168, 272 132, 294 140 C314 148, 326 122, 344 128" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round"/>
        <circle cx="344" cy="128" r="5" fill="${accent}"/>
      `;

    case 'diagram':
      return `
        <path d="M126 96 C158 96, 158 72, 190 72 M126 96 C158 96, 158 158, 190 158 M274 72 C298 72, 298 118, 316 118 M274 158 C298 158, 298 118, 316 118" fill="none" stroke="${accent}" stroke-opacity="0.55" stroke-width="2.2"/>
        <rect x="38" y="72" width="88" height="48" rx="10" fill="${surface}" stroke="${accent}" stroke-opacity="0.7"/>
        <rect x="52" y="88" width="48" height="7" rx="3.5" fill="${fg}" fill-opacity="0.85"/>
        <rect x="52" y="102" width="60" height="5" rx="2.5" fill="${fg}" fill-opacity="0.32"/>
        <rect x="190" y="48" width="84" height="48" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.18"/>
        <rect x="204" y="64" width="44" height="7" rx="3.5" fill="${accent}"/>
        <rect x="204" y="78" width="54" height="5" rx="2.5" fill="${fg}" fill-opacity="0.32"/>
        <rect x="190" y="134" width="84" height="48" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.18"/>
        <rect x="204" y="150" width="52" height="7" rx="3.5" fill="${sub}"/>
        <rect x="204" y="164" width="46" height="5" rx="2.5" fill="${fg}" fill-opacity="0.32"/>
        <rect x="316" y="92" width="48" height="52" rx="12" fill="${accent}"/>
        <path d="M332 118 l6 6 l12 -14" fill="none" stroke="${bg}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      `;

    case 'deck':
      return `
        <rect x="36" y="34" width="248" height="148" rx="10" fill="${surface}" stroke="${accent}" stroke-opacity="0.5"/>
        <rect x="54" y="52" width="42" height="10" rx="5" fill="${accent}" fill-opacity="0.25"/>
        <rect x="54" y="74" width="144" height="14" rx="4" fill="${fg}" fill-opacity="0.9"/>
        <rect x="54" y="98" width="112" height="9" rx="4" fill="${fg}" fill-opacity="0.35"/>
        <rect x="54" y="126" width="88" height="36" rx="8" fill="${accent}" fill-opacity="0.82"/>
        <rect x="152" y="126" width="112" height="36" rx="8" fill="${bg}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="298" y="34" width="66" height="42" rx="7" fill="${surface}" stroke="${accent}" stroke-opacity="0.7"/>
        <rect x="298" y="86" width="66" height="42" rx="7" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="298" y="138" width="66" height="42" rx="7" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="36" y="196" width="328" height="20" rx="6" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="46" y="203" width="92" height="6" rx="3" fill="${accent}"/>
      `;

    case 'document':
      return `
        <rect x="44" y="34" width="82" height="182" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="56" y="50" width="48" height="6" rx="3" fill="${accent}"/>
        <rect x="56" y="68" width="56" height="5" rx="2.5" fill="${fg}" fill-opacity="0.45"/>
        <rect x="56" y="84" width="44" height="5" rx="2.5" fill="${fg}" fill-opacity="0.28"/>
        <rect x="56" y="100" width="52" height="5" rx="2.5" fill="${fg}" fill-opacity="0.28"/>
        <rect x="138" y="34" width="218" height="182" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="156" y="52" width="124" height="12" rx="4" fill="${fg}" fill-opacity="0.9"/>
        <rect x="156" y="76" width="180" height="6" rx="3" fill="${fg}" fill-opacity="0.34"/>
        <rect x="156" y="90" width="164" height="6" rx="3" fill="${fg}" fill-opacity="0.26"/>
        <rect x="156" y="110" width="180" height="46" rx="8" fill="${accent}" fill-opacity="0.14" stroke="${accent}" stroke-opacity="0.45"/>
        <rect x="168" y="124" width="96" height="7" rx="3.5" fill="${accent}"/>
        <rect x="168" y="138" width="144" height="6" rx="3" fill="${fg}" fill-opacity="0.38"/>
        <rect x="156" y="170" width="172" height="6" rx="3" fill="${fg}" fill-opacity="0.28"/>
        <rect x="156" y="184" width="132" height="6" rx="3" fill="${fg}" fill-opacity="0.22"/>
      `;

    case 'motion':
      return `
        <rect x="38" y="32" width="324" height="114" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <circle cx="152" cy="89" r="30" fill="${accent}" fill-opacity="0.24"/>
        <circle cx="200" cy="89" r="24" fill="${accent}"/>
        <path d="M194 79 L212 89 L194 99 Z" fill="${bg}"/>
        <circle cx="250" cy="89" r="14" fill="${sub}" fill-opacity="0.45"/>
        <rect x="38" y="158" width="324" height="60" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="54" y="170" width="116" height="12" rx="6" fill="${accent}" fill-opacity="0.85"/>
        <rect x="180" y="170" width="92" height="12" rx="6" fill="${sub}" fill-opacity="0.5"/>
        <rect x="92" y="192" width="160" height="12" rx="6" fill="${fg}" fill-opacity="0.24"/>
        <line x1="172" y1="154" x2="172" y2="222" stroke="${fg}" stroke-width="2"/>
        <polygon points="166,154 178,154 172,162" fill="${fg}"/>
      `;

    case 'audio': {
      const bars = [22, 46, 74, 58, 96, 68, 108, 82, 54, 92, 64, 42, 78, 48, 28];
      return `
        <rect x="36" y="36" width="328" height="136" rx="14" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        ${bars.map((h, i) => `
          <rect x="${64 + i * 19}" y="${104 - h / 2}" width="9" height="${h}" rx="4.5" fill="${i >= 4 && i <= 10 ? accent : fg}" fill-opacity="${i >= 4 && i <= 10 ? '0.92' : '0.28'}"/>
        `).join('')}
        <rect x="36" y="186" width="328" height="28" rx="14" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <circle cx="56" cy="200" r="8" fill="${accent}"/>
        <rect x="76" y="197" width="160" height="6" rx="3" fill="${accent}" fill-opacity="0.75"/>
        <rect x="236" y="197" width="108" height="6" rx="3" fill="${fg}" fill-opacity="0.18"/>
      `;
    }

    case 'shader':
      return `
        <circle cx="200" cy="125" r="78" fill="none" stroke="${accent}" stroke-opacity="0.28" stroke-dasharray="6 6"/>
        <ellipse cx="200" cy="125" rx="116" ry="42" fill="none" stroke="${sub}" stroke-opacity="0.45" transform="rotate(-18 200 125)"/>
        <ellipse cx="200" cy="125" rx="116" ry="42" fill="none" stroke="${accent}" stroke-opacity="0.55" transform="rotate(22 200 125)"/>
        <polygon points="200,66 254,96 254,154 200,184 146,154 146,96" fill="${surface}" fill-opacity="0.9" stroke="${accent}" stroke-width="2"/>
        <path d="M200 66 V125 M200 125 L254 96 M200 125 L146 96 M200 125 V184" stroke="${accent}" stroke-opacity="0.75" stroke-width="1.6"/>
        <circle cx="200" cy="125" r="8" fill="${accent}"/>
      `;

    case 'figma':
      return `
        <rect x="64" y="48" width="272" height="154" rx="4" fill="${surface}" stroke="${accent}" stroke-width="1.5" stroke-dasharray="5 4"/>
        <rect x="60" y="44" width="8" height="8" fill="${fg}" stroke="${accent}"/>
        <rect x="332" y="44" width="8" height="8" fill="${fg}" stroke="${accent}"/>
        <rect x="60" y="198" width="8" height="8" fill="${fg}" stroke="${accent}"/>
        <rect x="332" y="198" width="8" height="8" fill="${fg}" stroke="${accent}"/>
        <rect x="92" y="76" width="96" height="96" rx="16" fill="${accent}" fill-opacity="0.85"/>
        <circle cx="246" cy="124" r="46" fill="${sub}" fill-opacity="0.32" stroke="${sub}" stroke-width="2"/>
        <path d="M124 146 C154 90, 212 162, 268 98" fill="none" stroke="${fg}" stroke-width="2.2"/>
        <circle cx="124" cy="146" r="4" fill="${fg}"/>
        <circle cx="268" cy="98" r="4" fill="${fg}"/>
      `;

    case 'tokens':
      return `
        <rect x="36" y="34" width="328" height="76" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <text x="54" y="84" font-size="38" font-weight="700" fill="${fg}" font-family="ui-sans-serif, system-ui, sans-serif">Aa</text>
        <rect x="122" y="54" width="112" height="9" rx="4.5" fill="${fg}" fill-opacity="0.78"/>
        <rect x="122" y="72" width="162" height="6" rx="3" fill="${fg}" fill-opacity="0.32"/>
        <rect x="122" y="86" width="88" height="6" rx="3" fill="${accent}"/>
        ${[accent, sub, fg, surface].map((c, i) => `
          <rect x="${36 + i * 85}" y="124" width="73" height="90" rx="12" fill="${c}" stroke="${fg}" stroke-opacity="0.18"/>
        `).join('')}
      `;

    case 'poster':
      return `
        <rect x="44" y="32" width="154" height="186" rx="12" fill="${accent}"/>
        <rect x="60" y="48" width="54" height="14" rx="7" fill="${bg}" fill-opacity="0.22"/>
        <rect x="60" y="76" width="112" height="16" rx="4" fill="${bg}" fill-opacity="0.9"/>
        <rect x="60" y="100" width="88" height="14" rx="4" fill="${bg}" fill-opacity="0.68"/>
        <circle cx="146" cy="164" r="30" fill="${bg}" fill-opacity="0.2"/>
        <rect x="212" y="32" width="144" height="86" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="228" y="50" width="84" height="9" rx="4.5" fill="${fg}" fill-opacity="0.85"/>
        <rect x="228" y="68" width="106" height="6" rx="3" fill="${fg}" fill-opacity="0.3"/>
        <rect x="228" y="86" width="58" height="16" rx="8" fill="${accent}"/>
        <rect x="212" y="130" width="144" height="88" rx="12" fill="${surface}" stroke="${accent}" stroke-opacity="0.4"/>
        <path d="M230 198 L266 154 L294 182 L316 160 L338 198 Z" fill="${sub}" fill-opacity="0.6"/>
        <circle cx="252" cy="156" r="10" fill="${accent}"/>
      `;

    case 'gallery':
      return `
        <rect x="36" y="34" width="186" height="182" rx="12" fill="${surface}" stroke="${accent}" stroke-opacity="0.45"/>
        <circle cx="92" cy="90" r="22" fill="${accent}" fill-opacity="0.9"/>
        <path d="M52 192 L110 124 L154 166 L182 138 L208 192 Z" fill="${sub}" fill-opacity="0.65"/>
        <rect x="234" y="34" width="130" height="86" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <circle cx="299" cy="77" r="24" fill="${accent}" fill-opacity="0.25" stroke="${accent}" stroke-width="2"/>
        <rect x="234" y="132" width="130" height="84" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.14"/>
        <rect x="250" y="150" width="76" height="8" rx="4" fill="${fg}" fill-opacity="0.8"/>
        <rect x="250" y="168" width="96" height="6" rx="3" fill="${fg}" fill-opacity="0.3"/>
        <rect x="250" y="184" width="54" height="16" rx="8" fill="${accent}" fill-opacity="0.25"/>
      `;

    case 'grid':
    default: {
      const flip = hash % 2 === 1;
      const heroX = flip ? 166 : 38;
      const badgeX = flip ? 38 : 246;
      return `
        <rect x="${heroX}" y="38" width="196" height="106" rx="12" fill="${surface}" stroke="${fg}" stroke-opacity="0.12"/>
        <rect x="${heroX + 16}" y="56" width="52" height="14" rx="7" fill="${accent}" fill-opacity="0.22"/>
        <rect x="${heroX + 24}" y="61" width="36" height="4" rx="2" fill="${accent}"/>
        <rect x="${heroX + 16}" y="82" width="142" height="14" rx="4" fill="${fg}" fill-opacity="0.9"/>
        <rect x="${heroX + 16}" y="104" width="108" height="10" rx="4" fill="${fg}" fill-opacity="0.35"/>
        <rect x="${badgeX}" y="38" width="116" height="106" rx="12" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.45"/>
        <circle cx="${badgeX + 58}" cy="91" r="28" fill="${accent}" fill-opacity="0.85"/>
        <circle cx="${badgeX + 58}" cy="91" r="40" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-dasharray="4 4"/>
        <rect x="38" y="156" width="102" height="58" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="150" y="156" width="102" height="58" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="262" y="156" width="100" height="58" rx="10" fill="${surface}" stroke="${fg}" stroke-opacity="0.1"/>
        <rect x="52" y="172" width="44" height="7" rx="3.5" fill="${fg}" fill-opacity="0.7"/>
        <rect x="52" y="186" width="68" height="6" rx="3" fill="${fg}" fill-opacity="0.25"/>
        <rect x="164" y="172" width="52" height="7" rx="3.5" fill="${sub}" fill-opacity="0.85"/>
        <rect x="164" y="186" width="64" height="6" rx="3" fill="${fg}" fill-opacity="0.25"/>
        <rect x="276" y="172" width="38" height="7" rx="3.5" fill="${fg}" fill-opacity="0.7"/>
        <rect x="276" y="186" width="66" height="6" rx="3" fill="${fg}" fill-opacity="0.25"/>
      `;
    }
  }
}

export function designSkillCoverSvg(skill: SkillCoverInput): string {
  const hash = hashString(`${skill.id}:${skill.category}:${skill.title}`);
  const motif = pickMotif(skill, hash);
  const palette = pickPalette(skill, motif, hash);
  const [bg, , accent] = palette;
  const gradId = `g${hash.toString(36)}`;
  const glowX = hash % 2 === 0 ? '82%' : '18%';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="250" viewBox="0 0 400 250">
  <defs>
    <radialGradient id="${gradId}" cx="${glowX}" cy="18%" r="72%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${bg}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="400" height="250" fill="${bg}"/>
  <rect width="400" height="250" fill="url(#${gradId})"/>
  ${renderArtwork(motif, palette, skill, hash)}
</svg>`;
}
