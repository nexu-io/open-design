import type { SuperAgentModeId } from '../../../shared/super-agent';
import { visualizationOptionsPatch, type ModeComposerOptions } from './ModeComposerControls';
import type { ResourceCategoryTab } from './ResourcePickerDialog';

export type SuperAgentCreationModeId = SuperAgentModeId;

export type SuperAgentModeSpec = {
  id: SuperAgentCreationModeId;
  tone: 'coding' | 'agent' | 'image' | 'video' | 'audio';
  icon: string;
  label: string;
  title: string;
  subtitle?: string;
  placeholder: string;
  defaultPrompt: string;
  pickerCategory: ResourceCategoryTab;
  quickIdeas: readonly { title: string; prompt: string; optionsPatch?: Partial<ModeComposerOptions> }[];
};

export const SUPER_AGENT_MODES: readonly SuperAgentModeSpec[] = [
  {
    id: 'design',
    tone: 'image',
    icon: 'palette-line',
    label: 'Design Studio',
    title: 'Design anything, from visuals to live HTML',
    subtitle: 'Switch between HTML Design Studio modules and AI Image design below, attach templates or Brand Kits, and describe what you want to create.',
    placeholder: 'Describe the website, mobile app, slide deck, or visual artwork you want to design…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
    ],
  },
  {
    id: 'coding',
    tone: 'coding',
    icon: 'code-s-slash-line',
    label: 'Coding',
    title: 'Code, debug & ship',
    subtitle: 'Pure coding workspace for inspecting repositories, editing files, running shell commands, and reviewing diffs.',
    placeholder: 'Ask your coding agent to inspect files, fix a bug, refactor, or run tests…',
    defaultPrompt: 'Inspect the working directory, run git status or check the files present, and summarize the structure.',
    pickerCategory: 'all',
    quickIdeas: [
      { title: 'Inspect repo & architecture', prompt: 'Inspect the repository structure and explain the main modules and entry points.' },
      { title: 'Debug & fix an issue', prompt: 'Reproduce and diagnose the bug, apply a minimal clean fix, and verify with tests.' },
      { title: 'Write & run tests', prompt: 'Add focused unit tests for the changed behavior and run the test suite to verify everything passes.' },
      { title: 'Refactor & review diff', prompt: 'Refactor the duplicated logic into a small clean helper, then review the git diff.' },
    ],
  },
  {
    id: 'research',
    tone: 'agent',
    icon: 'book-open-line',
    label: 'Research',
    title: 'Investigate deeply, present clearly',
    subtitle: 'Synthesize sources into visual reports, decision rooms, or research decks with cited charts and structured tables.',
    placeholder: 'Describe the topic, market, paper, or comparison you want to research…',
    defaultPrompt: 'Research the 2026 enterprise AI agent platform landscape with cited market figures, architecture comparisons, and risk tradeoffs, then build an interactive Visual Report in Design Studio and open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Market landscape report',
        prompt: 'Compare the top 6 AI coding and agent platforms on pricing, architecture, latency, and enterprise governance in a Visual Report.',
        optionsPatch: { researchFormat: 'report', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Technical architecture decision room',
        prompt: 'Build an interactive Decision Room comparing local-first SQLite sync engines versus cloud Postgres architectures with an evidence ledger and tradeoff matrix.',
        optionsPatch: { researchFormat: 'decision-room', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Executive research deck',
        prompt: 'Synthesize recent multimodal reasoning benchmarks into an 8-slide Research Deck with comparative charts and speaker notes.',
        optionsPatch: { researchFormat: 'deck', researchDepth: 'balanced', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Policy & competitive briefing memo',
        prompt: 'Write a concise two-page Briefing Memo analyzing regulatory shifts and competitive responses for executive leadership.',
        optionsPatch: { researchFormat: 'memo', researchDepth: 'quick', researchVisuals: false, researchCitations: true },
      },
    ],
  },
  {
    id: 'visualization',
    tone: 'coding',
    icon: 'bar-chart-box-line',
    label: 'Visualization',
    title: 'Turn data into interactive visuals',
    subtitle: 'Pick a chart, KPI dashboard, editorial infographic, or 3D WebGL scene below and attach live templates or Design Skills.',
    placeholder: 'Describe the dataset, chart type, metrics, or visual story you want to build…',
    defaultPrompt: 'Build an interactive KPI and cohort analytics visualization backed by data.json with responsive D3/SVG charts, hover tooltips, filter controls, and theme parity, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Live SaaS telemetry cockpit',
        prompt: 'Build an interactive KPI Dashboard powered by data.json with revenue trends, cohort retention curves, and regional drilldowns.',
        optionsPatch: { ...visualizationOptionsPatch('dashboard'), vizStyle: 'dark-terminal' },
      },
      {
        title: 'Interactive D3 chart story',
        prompt: 'Design an editorial multi-series D3 chart with annotations, hover scrubbing, logarithmic scale toggle, and source footnotes.',
        optionsPatch: { ...visualizationOptionsPatch('chart'), vizStyle: 'editorial' },
      },
      {
        title: 'System architecture & flow map',
        prompt: 'Create an interactive node-and-edge knowledge architecture diagram with clickable subsystems, dataflow highlighting, and search filter.',
        optionsPatch: { ...visualizationOptionsPatch('diagram'), vizStyle: 'minimal' },
      },
      {
        title: '3D spatial & WebGL data field',
        prompt: 'Author an interactive WebGL2 3D point-cloud visualization with orbit camera controls, category color filtering, and fluid point transitions.',
        optionsPatch: { ...visualizationOptionsPatch('webgl'), vizStyle: 'dark-terminal' },
      },
    ],
  },
  {
    id: 'website',
    tone: 'agent',
    icon: 'layout-line',
    label: 'Website & App',
    title: 'Your idea, live on the web',
    subtitle: 'Pick a Design Studio template or Brand Kit below to attach as context, then describe what you want to build.',
    placeholder: 'Describe the website, dashboard, or mobile app you want to build…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Interactive SaaS dashboard', prompt: 'Create a live analytics dashboard with KPI cards, interactive filters, and trend charts.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
    ],
  },
  {
    id: 'motion',
    tone: 'video',
    icon: 'movie-line',
    label: 'Motion Video',
    title: 'Direct an editable Motion film',
    subtitle: 'Select Motion Studio templates, Skills, or Brand Kits to feed into Super Agent and generate editable HyperFrames timelines.',
    placeholder: 'Describe the motion video you want to create…',
    defaultPrompt: 'Create an editable 15-second Motion Studio product launch video using HyperFrames HTML and GSAP timelines with bold kinetic typography and smooth transitions, then open it in the Artifact Viewer.',
    pickerCategory: 'motion-template',
    quickIdeas: [
      { title: '15s product launch reel', prompt: 'Create a 15-second product launch video with bold kinetic typography, feature callouts, and a crisp logo outro.' },
      { title: 'Website to launch video', prompt: 'Turn a product story into a fast-paced 20-second launch film with UI screen choreography.' },
      { title: 'Brand commercial intro', prompt: 'Design a sleek 12-second brand commercial opener with bold kinetic typography and crisp geometric transitions.' },
    ],
  },
  {
    id: 'deck',
    tone: 'audio',
    icon: 'slideshow-line',
    label: 'Slides & Docs',
    title: 'Make a deck. Tell it clearly.',
    subtitle: 'Choose a Design Studio presentation or document template to attach, and export to PDF or PPTX anytime.',
    placeholder: 'Describe your presentation or document topic…',
    defaultPrompt: 'Create a clean 8-slide investor pitch deck in Design Studio with speaker notes, KPI visualizations, and keyboard slide navigation, then present it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
      { title: 'Quarterly business review', prompt: 'Build a quarterly performance deck with metric comparisons, key milestones, and next-quarter priorities.' },
      { title: 'Competitor landscape report', prompt: 'Draft a structured competitor analysis report with positioning matrix and executive summary.' },
    ],
  },
  {
    id: 'game',
    tone: 'agent',
    icon: 'gamepad-line',
    label: 'Game Studio',
    title: 'Create and ship playable ads, all in one place',
    placeholder: 'Describe the game you want to make',
    defaultPrompt: 'Build a playable retro neon arcade space-shooter game in HTML5 Canvas with keyboard and mouse controls, score & wave HUD, particle explosions, and a restart button. Preview it in the Artifact Viewer.',
    pickerCategory: 'projects',
    quickIdeas: [],
  },
  {
    id: 'image',
    tone: 'image',
    icon: 'image-line',
    label: 'Image Artwork',
    title: 'Generate or remix visual assets',
    subtitle: 'Start from curated Image Studio cases, or attach your own workspace assets and Brand Kits as visual references.',
    placeholder: 'Describe the image artwork or reference edit you want to generate…',
    defaultPrompt: 'Check my configured image models and generate a cinematic product hero illustration in the workspace asset library, inspect the result, and display it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic product hero', prompt: 'Generate a studio-lit matte ceramic wireless speaker hero visual with warm rim lighting on a dark slate surface.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Character concept sheet', prompt: 'Create a consistent character concept illustration in 16:9 widescreen framing.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Editorial poster artwork', prompt: 'Design a bold editorial campaign visual with dramatic lighting and clean composition.', optionsPatch: { imageScene: 'text-to-image' } },
    ],
  },
  {
    id: 'media',
    tone: 'video',
    icon: 'clapperboard-line',
    label: 'Cinema Video',
    title: 'Direct cinema shots',
    subtitle: 'Choose a Cinema Studio shot template or Seedance scene to seed your prompt, or switch to Motion graphics anytime.',
    placeholder: 'Describe the cinema video shot, camera motion, and lighting you want to generate…',
    defaultPrompt: 'Inspect my configured video models and help me generate a short cinematic shot in workspace assets, then show it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic B-roll shot', prompt: 'Generate a 5-second cinematic slow push-in shot of a sunlit minimalist courtyard with drifting leaf shadows.' },
      { title: 'Product slow-motion reveal', prompt: 'Direct a 5-second studio macro slow-motion product reveal with dramatic rim lighting.' },
      { title: 'Multi-shot story sequence', prompt: 'Create a 3-shot cinematic sequence with matching lighting and smooth camera push-in.' },
    ],
  },
  {
    id: 'audio',
    tone: 'audio',
    icon: 'music-2-line',
    label: 'Audio & Sound',
    title: 'Create sound & audio',
    subtitle: 'Compose original soundtracks, studio voiceovers, podcast intros, or crisp sound effects into workspace assets.',
    placeholder: 'Describe the soundtrack, voiceover, podcast, or sound effect you want to create…',
    defaultPrompt: 'Inspect my configured audio models and help me compose a 30-second product launch soundtrack or narration in workspace assets, then preview it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Product launch soundtrack', prompt: 'Compose an upbeat 30-second electronic product launch soundtrack with a clean build-up and crisp finale.', optionsPatch: { audioType: 'music', audioModelId: 'auto' } },
      { title: 'Warm narration voiceover', prompt: 'Every idea deserves to be seen. This is where our story begins.', optionsPatch: { audioType: 'voiceover', audioModelId: 'auto' } },
      { title: 'UI & transition sound effects', prompt: 'Create a soft two-note notification chime with a light airy tail for a UI transition.', optionsPatch: { audioType: 'sfx', audioModelId: 'auto' } },
    ],
  },
];

export function findSuperAgentMode(id: string | null): SuperAgentModeSpec | null {
  return id ? SUPER_AGENT_MODES.find(item => item.id === id) ?? null : null;
}
