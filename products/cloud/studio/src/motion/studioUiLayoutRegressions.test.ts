import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readStudioCss = (relativePath: string) =>
  readFileSync(resolve(import.meta.dirname, relativePath), 'utf8');

describe('Studio UI layout regressions', () => {
  it('reserves the selector for owned game previews at 560px without a feed rail', () => {
    const css = readStudioCss('../super-agent/gameSessionToolbar.css');
    const rules = [...css.matchAll(/@container sa-viewer \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)]
      .filter(([, width]) => Number(width) >= 560)
      .map(([, , body]) => body).join('\n');
    expect(css).not.toContain('.om-gf-rail');
    expect(css).toMatch(/om-sa-game-studio-bar[^{}]*:has\(\.om-sa-publish-trigger\)\s*\{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/om-sa-game-studio-center\s*\{[^}]*flex: 1 1 min\(220px, 40%\);/);
    expect(css).toContain('grid-template-columns: auto minmax(0, 1fr) max-content;');
    expect(rules).toMatch(/om-sa-publish-trigger[^{}]*om-game-mcp\s*\{\s*display: none/);
    expect(rules).toMatch(/om-sa-publish-trigger[^{}]*a\[data-layout="header"\]\s*\{\s*display: none/);
  });

  it('keeps design template metadata labels on one line while tag values wrap', () => {
    const css = readStudioCss('../design/design.css');
    expect(css).toMatch(/\.om-design-tpl-meta-row > \.om-design-muted\s*\{[^}]*flex-shrink: 0;[^}]*white-space: nowrap;/);
  });

  it('uses the shell surface throughout the pinned sidebar and mobile drawer', () => {
    const css = readStudioCss('./appSidebar.css');
    for (const suffix of ['', '-slot', '-drawer', '-foot']) {
      const selector = 'om-app-sidebar' + suffix;
      const rule = css.match(new RegExp(`^\\.${selector}\\s*\\{([^}]*)\\}`, 'm'));
      expect(rule?.[1], selector).toContain('background: var(--design-shell);');
    }
  });

  it('reserves the viewer toggle space after the account actions until the viewer takes the right edge', () => {
    const css = readStudioCss('../super-agent/superAgent.css');
    expect(css).toMatch(/\.om-sa-center-slot:has\(\.om-sa-viewer-toggle\) \.om-sa-stream-head-actions\s*\{\s*margin-inline-end: var\(--sa-toggle-space\);/);
    const split = css.split('@container app-stage (width > 820px)').find(rule => rule.includes('& .om-sa-viewer-win-actions'));
    expect(split).toMatch(/& \.om-sa-stream-head-actions\s*\{\s*margin-inline-end: 0;/);
    expect(split).toMatch(/& \.om-sa-viewer-win-actions\s*\{\s*margin-inline-end: var\(--sa-toggle-space\);/);
  });

  it('restores full pricing padding with the session label in split view', () => {
    const pricing = readStudioCss('./PricingEntry.module.css');
    const full = pricing.split('@container (min-width: 420px)')[1];
    expect(pricing).toMatch(/\.trigger\s*\{[^}]*padding: var\(--pricing-header-padding\);/);
    expect(full).toMatch(/:global\(\.om-session-actions\) \.trigger:not\(\.sidebar\)\s*\{\s*padding: var\(--pricing-header-padding\);/);
    expect(full).toMatch(/\.label\s*\{\s*display: inline;/);
  });

  it('keeps the conversation footer clear of floating Help without padding landing or split-view composers', () => {
    const css = readStudioCss('../super-agent/composerInput.css');
    const help = readStudioCss('./AppsCornerEntries.module.css');
    const tokens = readStudioCss('../../../packages/design-system/tokens.css');
    const inset = Number(help.match(/\.floatingHelpRoot\s*\{[^}]*right:\s*(\d+)px/)?.[1]);
    const size = Number(help.match(/\.floatingHelpFab\s*\{[^}]*width:\s*(\d+)px/)?.[1]);
    const rule = css.match(/@media \(min-width: 768px\)\s*\{([^}]+)/)?.[1] ?? '';
    expect(rule).toContain('.om-super-agent:not([data-viewer-open]) .om-sa-stream > .om-sa-composer-placement .om-sa-composer-wrap');
    const space = rule.match(/padding-inline: var\((--motion-space-\d+)\)/)?.[1];
    expect(space).toBeDefined();
    const clearance = Number(tokens.match(new RegExp(`${space}: (\\d+)px`))?.[1]);
    expect(clearance).toBeGreaterThan(inset + size);
  });

  it('shares the inline card surface across composers and preserves pending approvals', () => {
    const workspace = readStudioCss('../super-agent/superAgent.css');
    expect(workspace).toContain("@import './composerInput.css'");
    const css = readStudioCss('../super-agent/composerInput.css') + '\n' + workspace;
    expect(css).toMatch(/^\.om-sa-composer\s*\{[^}]*background: var\(--design-card\);/m);
    expect(css).not.toMatch(/^\.om-sa-composer\[data-(?:design|motion)-integrated\]\s*\{[^}]*background:/m);
    expect(css).toMatch(/\.om-sa-composer\[data-approval-pending\]:focus-within\s*\{[^}]*background: color-mix\([^;]*--motion-warning-soft/);
  });

  it('keeps creation panels on the same card surface as their inline prompts', () => {
    expect(readStudioCss('../../../packages/design-system/studio/application.css'))
      .toMatch(/\.om-sound-block\s*\{[^}]*background: var\(--design-card\)/);
    expect(readStudioCss('../design/design.css')).toMatch(/\.om-design-card\s*\{[^}]*background: var\(--design-card\)/);
    expect(readStudioCss('./sceneDiscovery.css')).toMatch(/\.om-studio-new-project-button\s*\{[^}]*background: var\(--design-card\)/);
  });

  it('keeps the video guide glass independent of the shared card surface', () => {
    const css = readStudioCss('./CreateVideoGuide.module.css');
    const card = css.match(/^\.card\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(card).toContain('background: color-mix(in srgb, var(--motion-neutral-n0) 8%, transparent);');
    expect(card).toContain('--guide-backdrop: blur(28px) saturate(1.8);');
    expect(card).toMatch(/^\s*backdrop-filter: var\(--guide-backdrop\);/m);
    expect(card).not.toContain('var(--design-card)');
  });

  it('swaps guest avatar icons for account triggers in every layout (OPEND-6448)', () => {
    const css = readStudioCss('./application.css');
    expect(css).toMatch(/^\.om-account-trigger \.om-default-avatar-icon-solid\s*\{\s*display: none;\s*\}/m);
    const activeTrigger = '.om-account-trigger:is(:hover, :focus-visible, [aria-expanded="true"])';
    expect(css.split('\n')).toContain(`${activeTrigger} .om-default-avatar-icon-outline { display: none; }`);
    expect(css.split('\n')).toContain(`${activeTrigger} .om-default-avatar-icon-solid { display: block; }`);
    expect(readStudioCss('./appSidebar.css')).not.toContain('.om-default-avatar-icon-solid');
  });

  it('applies the active tab offset only once in MCP tab strips (OPEND-9574)', () => {
    const css = readStudioCss('./McpConnectionPage.css');
    const indicator = css.match(/^\.om-mcp-tab-indicator\s*\{([^}]*)\}/m)?.[1];
    expect(indicator).toContain('translate: none;');
    expect(indicator).toContain('transform: translate(var(--active-tab-left), var(--active-tab-top));');
  });

  it('scopes Black Friday negative hero offsets away from hosted MCP media guides (OPEND-6435)', () => {
    const css = readStudioCss('./McpConnectionPage.css');
    expect(css).toContain('.om-application[data-has-bf-banner="true"] .om-mcp-page:not([data-media-guide]) .om-mcp-hero-h1');
    expect(css).toContain('.om-application[data-has-bf-banner="true"] .om-mcp-page:not([data-media-guide]) .om-mcp-hero-endpoint');
    expect(css).not.toMatch(/\.om-application\[data-has-bf-banner="true"\]\s+\.om-mcp-hero-h1\s*\{/);
    expect(css).not.toMatch(/\.om-application\[data-has-bf-banner="true"\]\s+\.om-mcp-hero-endpoint\s*\{/);
  });

  it('moves leaderboard hover actions into flex flow so Remix never overlaps row text (OPEND-6450)', () => {
    const css = readStudioCss('./game/gameLeaderboards.css');
    const hoverBlock = css.match(
      /\.om-game-boards-scroll \.om-game-board-row:hover \.om-game-board-action-wrap,[\s\S]*?\{([\s\S]*?)\}/,
    );
    expect(hoverBlock?.[1]).toContain('position: relative;');
    expect(hoverBlock?.[1]).toContain('transform: none;');
  });

  it('centers ChipRail scroll arrow icons and sizes the rail for narrow split panes (OPEND-6457)', () => {
    const chipRailCss = readStudioCss('./game/chipRail.css');
    const arrowBlock = chipRailCss.match(/:root \.om-chip-rail-arrow\s*\{([\s\S]*?)\}/);
    expect(arrowBlock?.[1]).toContain('display: inline-flex;');
    expect(arrowBlock?.[1]).toContain('align-items: center;');
    expect(arrowBlock?.[1]).toContain('justify-content: center;');

    const superAgentCss = readStudioCss('../super-agent/superAgent.css');
    expect(superAgentCss).toContain('.om-sa-showcase-bar > :is(.om-sa-showcase-tabs, .om-sa-showcase-tabs-rail, .om-chip-rail)');
    expect(superAgentCss).toContain(':root .om-chip-rail-arrow');
  });

  it('keeps the video sidebar hero model preview sharp without default blur (OPEND-6743)', () => {
    const css = readStudioCss('./assets.css');
    const heroArtBlock = css.match(/^\.om-hero-model-art\s*\{([\s\S]*?)\}/m);
    expect(heroArtBlock?.[1]).toBeTruthy();
    expect(heroArtBlock?.[1]).not.toMatch(/\bblur\s*\(/);
    const heroArtHoverBlock = css.match(/^\.om-hero-model-card:hover\s+\.om-hero-model-art\s*\{([\s\S]*?)\}/m);
    expect(heroArtHoverBlock?.[1]).toBeTruthy();
    expect(heroArtHoverBlock?.[1]).not.toMatch(/\bblur\s*\(/);
  });

  it('stacks and wraps the image dock composer inside narrow containers like the asset inspector pane', () => {
    const assetsCss = readStudioCss('./assets.css');
    const cardBlock = assetsCss.match(/\.om-image-dock-card\s*\{([\s\S]*?)\}/);
    expect(cardBlock?.[1]).toContain('container: image-dock / inline-size;');

    const inspectorDockBlock = assetsCss.match(
      /:root\[data-motion-ui\]\[data-motion-studio\] \.om-asset-inspector-pane \.om-image-dock-composer\s*\{([\s\S]*?)\}/,
    );
    expect(inspectorDockBlock?.[1]).toContain('padding: var(--motion-space-12);');
    expect(inspectorDockBlock?.[1]).toContain('overflow-y: auto;');

    const controlsRowBlock = assetsCss.match(/\.om-dock-controls-row\s*\{([\s\S]*?)\}/);
    expect(controlsRowBlock?.[1]).toContain('flex: 1 1 auto;');
    expect(controlsRowBlock?.[1]).toContain('flex-wrap: wrap;');

    const paramsBlock = assetsCss.match(/\.om-dock-params\s*\{([\s\S]*?)\}/);
    expect(paramsBlock?.[1]).toContain('flex-wrap: wrap;');

    const narrowDockBlock = assetsCss.match(/@container image-dock \(max-width: 640px\)\s*\{([\s\S]*?)\n\}/);
    expect(narrowDockBlock?.[1]).toContain('.om-dock-bottom-bar');
    expect(narrowDockBlock?.[1]).toContain('flex-direction: column;');
    expect(narrowDockBlock?.[1]).toContain('.om-dock-actions');
    expect(narrowDockBlock?.[1]).toContain('width: 100%;');
  });

  it('keeps the Odi dock clear of the bottom-right floating Help button on desktop viewports (OPEND-8908)', () => {
    const css = readStudioCss('./personal-agent/personalAgentCore.css');
    const help = readStudioCss('./AppsCornerEntries.module.css');
    const tokens = readStudioCss('../../../packages/design-system/tokens.css');
    const inset = Number(help.match(/\.floatingHelpRoot\s*\{[^}]*right:\s*(\d+)px/)?.[1]);
    const size = Number(help.match(/\.floatingHelpFab\s*\{[^}]*width:\s*(\d+)px/)?.[1]);
    const rule = css.match(
      /@media \(min-width: 768px\)\s*\{\s*\.om-application\[data-host-chrome="false"\] \.om-pa-canvas:not\(\[data-drawer-open="true"\]\) \.om-pa-stage\s*\{([^}]+)\}/,
    )?.[1] ?? '';
    const space = rule.match(/--om-pa-conversation-inset: var\((--motion-space-\d+)\)/)?.[1];
    expect(space).toBeDefined();
    const clearance = Number(tokens.match(new RegExp(`${space}: (\\d+)px`))?.[1]);
    expect(clearance).toBeGreaterThan(inset + size);
  });

  it('places the Skills action below the faded card row (OPEND-9720)', () => {
    const css = readStudioCss('./sceneDiscovery.css');
    expect(css).toMatch(/\.om-explore-skills-preview \.om-explore-grid-teaser \+ \.om-explore-grid-action\s*\{[^}]*grid-row: 2;/);
  });

  it('compensates the Explore arcade hero height when the campaign banner is mounted inside .om-app-shell (#986)', () => {
    const heroCss = readStudioCss('./ExploreYearEndArcadeHero.module.css');
    expect(heroCss).toContain(':global(.om-app-shell:has(> [data-bf-top-banner="true"])) .hero');
    expect(heroCss).toContain('min-height: 390px;');
  });

  it('prevents .om-mcp-page flex children from shrinking and collapsing the MCP hero behind FAQ (OPEND-8955)', () => {
    const css = readStudioCss('./McpConnectionPage.css');
    expect(css).toMatch(/\.om-mcp-page\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0;/);
  });

  it('balances headline wrapping in Magi2LaunchModal and narrow campaign banner (OPEND-8959, OPEND-8960)', () => {
    const modalCss = readStudioCss('./Magi2LaunchModal.module.css');
    expect(modalCss).toMatch(/\.headline\s*\{[^}]*text-wrap:\s*balance;/);
    const bannerCss = readStudioCss('./BlackFridayTopBanner.module.css');
    expect(bannerCss).toMatch(/\.offer\s*\{[^}]*text-wrap:\s*balance;/);
  });

  it('prevents MCP manual configuration preview blocks from clipping URLs', () => {
    const css = readStudioCss('./McpConnectionPage.css');
    const rule = css.match(/^\.om-mcp-manual-code\[data-preview\]\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(rule).toContain('overflow-x: auto;');
    expect(rule).toContain('white-space: pre-wrap;');
    expect(rule).toContain('overflow-wrap: anywhere;');
    expect(rule).not.toMatch(/overflow:\s*hidden/);
  });

  it('balances promo modal headlines inside both default and Shadow DOM CMS bodies', () => {
    const css = readStudioCss('./Magi2LaunchModal.module.css');
    const headline = css.match(/^\.headline\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(headline).toContain('text-wrap: balance;');
    const tsx = readStudioCss('./Magi2LaunchModal.tsx');
    expect(tsx).toMatch(/extraCss="[^"]*h2[^"]*\{text-wrap:balance;\}"/);
  });

  it('reserves a workspace header row above the Explore cards without a tab bar', () => {
    const css = readStudioCss('./appSidebar.css');
    const controls = css.match(/\.om-app-stage-body\[data-workspace-explore\] > :is\(([^{}]+)\)\s*\{([^}]*)\}/);
    expect(controls?.[1]).toContain('.om-stage-top-right-bar');
    expect(controls?.[1]).toContain('.om-app-collapsed-bar');
    expect(controls?.[2]).toContain('position: relative;');
    const workspace = css.match(/\.om-app-stage-body\[data-workspace-explore\] > \.motion-workspace\s*\{([^}]*)\}/);
    expect(workspace?.[1]).toContain('--stage-inset: 0px;');
  });

  it('preserves line breaks and wraps long URLs in HTML agent setup snippets', () => {
    const css = readStudioCss('./html-community/styles/detail-modal.css');
    expect(css).toMatch(/^\.om-html-mcp-code(?=,|\s)[^{}]*\{[^}]*white-space: pre-wrap;/m);
    expect(css).toMatch(/^\.om-html-mcp-code(?=,|\s)[^{}]*\{[^}]*overflow-wrap: anywhere;/m);
  });

  it('sizes workspace cards by feed width and keeps the discovery rail beside them', () => {
    const feed = readStudioCss('./html-community/styles/hero-sidebar.css');
    const responsive = readStudioCss('./html-community/styles/detail-modal.css');
    expect(feed).toContain('grid-template-columns: minmax(0, 1fr) var(--om-html-rail-w);');
    expect(feed).toContain('container: html-feed / inline-size;');
    expect(feed).toContain('width: calc(100% + var(--motion-space-24) + var(--om-html-rail-w));');
    expect(responsive).toMatch(/@container \(max-width: 960px\)\s*\{[\s\S]*?:where\(\[data-html-layout="standalone"\]\) \.om-html-rail\s*\{\s*position: static;/);
    expect(responsive).not.toMatch(/\[data-html-layout="workspace"\]\) \.om-html-rail\s*\{[^}]*position: static/);
    expect(responsive).not.toMatch(/\.om-html-hub\s*\{[^}]*--om-html-rail-w:/);
  });

  it('reserves stage clearance for a return breadcrumb or visible media bar without double-padding the gallery', () => {
    const assetsCss = readStudioCss('./assets.css');
    const outerRule = assetsCss.match(
      /\.om-app-stage-body \.om-creative-workspace:has\(> \.om-workspace-breadcrumb, > \.om-studio-bar:is\(\[data-video-bar\], \[data-image-dock-bar\]\):not\(\[data-empty\]\)\)\s*\{([^}]*)\}/,
    );
    expect(outerRule?.[1]).toContain('box-sizing: border-box;');
    expect(outerRule?.[1]).toContain('padding-block-start: var(--stage-inset, 0px);');

    expect(outerRule?.[1]).toContain('--view-switch-inset: 0px;');
    expect(assetsCss).toContain('margin-block-start: var(--view-switch-inset, var(--stage-inset, 0px));');

    const innerResetRule = assetsCss.match(
      /\.om-app-stage-body \.om-creative-workspace:has\(> \.om-workspace-breadcrumb, > \.om-studio-bar:is\(\[data-video-bar\], \[data-image-dock-bar\]\):not\(\[data-empty\]\)\) \.om-assets-page:is\(\[data-create-video-layout\], \[data-image-dock="true"\]\) \.om-assets-library\s*\{([^}]*)\}/,
    );
    expect(innerResetRule?.[1]).toContain('padding-block-start: 0;');
  });

  it('reserves global topbar clearance for /odi and keeps Odi header in-flow above the clipped stream (OPEND-9154)', () => {
    const sidebarCss = readStudioCss('./appSidebar.css');
    const stageInsetRule = sidebarCss.match(
      /\.om-app-stage-body \.om-channels-standalone-main,[\s\S]*?\{([^}]*)\}/,
    );
    expect(stageInsetRule?.[1]).toContain('box-sizing: border-box;');
    expect(stageInsetRule?.[1]).toContain('padding-block-start: var(--stage-inset, 0px);');

    const odiCss = readStudioCss('./personal-agent/personalAgentCore.css');
    const topbarRule = odiCss.match(/^\.om-pa-topbar\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(topbarRule).toContain('position: relative;');
    expect(topbarRule).toContain('flex-shrink: 0;');
    expect(topbarRule).toContain('height: var(--motion-space-44);');
    expect(topbarRule).toContain('justify-content: space-between;');
    expect(topbarRule).toContain('var(--motion-workspace)');
    expect(topbarRule).not.toContain('position: absolute;');
    expect(topbarRule).not.toContain('background: transparent;');

    const compactRule = odiCss.match(/^\.om-pa-topbar\[data-compact='true'\]\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(compactRule).toContain('justify-content: flex-end;');

    const dockRule = odiCss.match(/^\.om-pa-dock\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(dockRule).toContain('position: relative;');
    expect(dockRule).toContain('flex-shrink: 0;');

    const streamRule = odiCss.match(/^\.om-pa-stream-scroll\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(streamRule).toContain('overflow-y: auto;');
    expect(streamRule).not.toContain('padding: 112px');
    expect(streamRule).not.toContain('transparent 0');
    expect(odiCss).not.toMatch(/\.om-pa-topbar\s*\+\s*\.om-pa-error-bar\s*\{[^}]*margin-top:\s*112px/);
  });

  it('shares the Odi composer width cap with the onboarding card or the assistant bubble by thread state', () => {
    const core = readStudioCss('./personal-agent/personalAgentCore.css');
    const extras = readStudioCss('./personal-agent/personalAgentExtras.css');
    expect(core).toContain('--om-pa-onboarding-max-width: 620px;');
    expect(core).toContain('--om-pa-conversation-max-width: 700px;');
    expect(core).toMatch(/\.om-pa-composer-anchor\s*\{[^}]*max-width: var\(--om-pa-conversation-max-width\)/);
    expect(core).toMatch(/\.om-pa-composer-anchor\[data-empty='true'\]\s*\{[^}]*max-width: var\(--om-pa-onboarding-max-width\)/);
    expect(core).toMatch(/\.om-pa-column\s*\{[^}]*max-width: var\(--om-pa-conversation-max-width\)/);
    expect(core).toMatch(/\.om-pa-stream-scroll\s*\{[^}]*padding: [^;]*var\(--om-pa-conversation-inset\)/);
    expect(core).toMatch(/\.om-pa-dock\s*\{[^}]*padding: [^;]*var\(--om-pa-conversation-inset\)/);
    expect(core).toMatch(/\.om-pa-msg-bubble-wrap\s*\{[^}]*max-width: 100%/);
    expect(extras).toMatch(/\.om-pa-im-card\s*\{[^}]*var\(--om-pa-onboarding-max-width\)/);
  });

  it('aligns grouped actions with their bubbles and reserves space for reactions and touch controls', () => {
    const core = readStudioCss('./personal-agent/personalAgentCore.css');
    const grouped = core.match(
      /@media \(hover: hover\)\s*\{\s*\.om-pa-msg-row\[data-grouped-next='true'\]:not\(:has\(\.om-pa-msg-reactions\)\)\s*\{([^}]+)\}/,
    )?.[1];
    expect(grouped).toContain('grid-template-rows: auto var(--motion-space-8);');
    expect(grouped).toContain('row-gap: 0;');
    expect(core).toMatch(/\.om-pa-msg-row\[data-grouped-next='true'\] \.om-pa-msg-rail\s*\{[^}]*justify-self: start;/);
    expect(core).toMatch(/\.om-pa-msg-row\[data-grouped-next='true'\]\[data-role='user'\] \.om-pa-msg-rail\s*\{[^}]*justify-self: end;/);
    expect(core).toMatch(/@media \(hover: none\)[\s\S]*?\.om-pa-msg-rail\s*\{\s*pointer-events: auto;/);
  });

  it('keeps Motion Studio PromptInput surface, 24px radius, 16px inner padding, and expanded dock aligned with ODUI 0.4.1', () => {
    const composerCss = readStudioCss('../super-agent/composerInput.css');
    const promptRule = composerCss.match(/\.om-sa-motion-prompt\[data-slot='prompt-input'\]\s*\{([^}]*)\}/);
    expect(promptRule?.[1]).toContain('background: var(--od-bg);');
    expect(promptRule?.[1]).toContain('border-radius: var(--r6);');
    expect(promptRule?.[1]).not.toContain('background: var(--od-outline-border);');

    const tabsPromptRule = composerCss.match(
      /\.om-sa-motion-tabs \+ \.om-sa-dock-slot \.om-sa-motion-prompt\s*\{[\s\S]*?& > div\s*\{([^}]*)\}/,
    );
    expect(tabsPromptRule?.[1]).toContain('padding: var(--motion-space-16);');
    expect(tabsPromptRule?.[1]).toContain('border-radius: calc(var(--r6) - 1px);');

    const motionCss = readStudioCss('../super-agent/motionComposer.css');
    const expandedDockRule = motionCss.match(/&\[data-position='expanded'\] \.om-sa-dock-frame\s*\{([^}]*)\}/);
    expect(expandedDockRule?.[1]).toContain('background: var(--od-bg);');
    expect(expandedDockRule?.[1]).not.toContain('background: var(--od-outline-border);');
  });

  it('preserves Design Studio deck card radial glow and suppresses global button hover box', () => {
    const superAgentCss = readStudioCss('../super-agent/superAgent.css');
    expect(superAgentCss).not.toMatch(/\.om-sa-design-deck-card\[aria-pressed='true'\]::before\s*\{[^}]*background:\s*var\(--motion-gallery-surface\)/);

    const controlStatesCss = readStudioCss('../../../packages/design-system/studio/control-states.css');
    expect(controlStatesCss).toContain('.om-sa-design-deck-card');
  });

  it('reserves an opaque collapsed header above HTML Explore and profile scrollers', () => {
    const css = readStudioCss('./appSidebar.css');
    const rule = css.match(/\.om-app-stage-body:has\(([^{}]*\.om-html-scroll[^{}]*)\)\s*>\s*\.om-app-collapsed-bar\[data-variant='bar'\][^{]*\{([^}]*)\}/);
    expect(rule?.[1]).toContain('.om-profile-shell');
    expect(rule?.[1]).toContain(':not([hidden], [hidden] *)');
    expect(rule?.[2]).toContain('position: relative;');
    expect(rule?.[2]).toContain('background: var(--design-shell);');
    expect(rule?.[2]).toContain('animation: none;');
  });

  it('keeps the full-width stage top bar transparent at y=0 and restores frosted glass on scroll across studios', () => {
    const cornerCss = readStudioCss('./AppsCornerEntries.module.css');
    const barBlock = cornerCss.match(/^\.stageTopRightBar\s*\{([\s\S]*?)\}/m);
    expect(barBlock?.[1]).toContain('position: absolute;');
    expect(barBlock?.[1]).toContain('inset-inline: 0;');
    expect(barBlock?.[1]).toContain('width: 100%;');
    expect(barBlock?.[1]).toContain('background: transparent;');
    expect(barBlock?.[1]).not.toContain('width: auto;');

    const sidebarCss = readStudioCss('./appSidebar.css');
    expect(sidebarCss).toContain('.om-app-stage-body > :is(.om-stage-top-right-bar, .om-app-collapsed-bar[data-variant=\'bar\']) {');
    expect(sidebarCss).not.toContain('.om-stage-top-right-bar:has(> [data-media-tabs]:not(:empty))');
    const scrollTimelineBlock = sidebarCss.match(
      /@supports \(timeline-scope: --stage-scroll\) and \(animation-timeline: scroll\(\)\)\s*\{([\s\S]*?)animation: stage-header-glass/,
    );
    expect(scrollTimelineBlock?.[1]).toContain('.om-explore,');
    expect(scrollTimelineBlock?.[1]).not.toContain('.om-explore:not(.om-ads-framer-hub');
  });

  it('keeps symmetrical 12px/16px design-system inner padding and list markers on Odi chat bubbles', () => {
    const coreCss = readStudioCss('./personal-agent/personalAgentCore.css');
    const msgRule = coreCss.match(/^\.om-pa-msg\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(msgRule).toContain('padding: var(--motion-space-12) var(--motion-space-16);');
    expect(coreCss).not.toMatch(/\.om-pa-msg\[data-role='assistant'\]\s*\{[^}]*padding-inline-start:\s*0/);

    const userRule = coreCss.match(/^\.om-pa-msg\[data-role='user'\]\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(userRule).not.toContain('padding:');

    const sourceRule = coreCss.match(/^\.om-pa-msg-source\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(sourceRule).toContain('line-height: var(--motion-leading-tight);');

    const extrasCss = readStudioCss('./personal-agent/personalAgentExtras.css');
    const thinkingRule = extrasCss.match(/^\.om-pa-msg-thinking\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(thinkingRule).toContain('padding: var(--motion-space-12) var(--motion-space-16);');

    const listRule = extrasCss.match(/^\.om-pa-msg-body \.om-sa-md-list\s*\{([^}]*)\}/m)?.[1] ?? '';
    expect(listRule).toContain('padding-inline-start: var(--motion-space-20);');
    expect(extrasCss).toMatch(/\.om-pa-msg-body ul\.om-sa-md-list\s*\{[^}]*list-style:\s*disc;/);
    expect(extrasCss).toMatch(/\.om-pa-msg-body ol\.om-sa-md-list\s*\{[^}]*list-style:\s*decimal;/);
    expect(extrasCss).toMatch(/\.om-pa-msg-body \.om-sa-md-list\s*>\s*\.om-sa-md-task\s*\{[^}]*list-style:\s*none;/);
  });

  it('aligns Design Studio and Game Studio vertical hero, composer, and template baselines with Motion Studio', () => {
    const superAgentCss = readStudioCss('../super-agent/superAgent.css');
    expect(superAgentCss).toContain(".om-sa-stream[data-mode='design'] .om-sa-mode-showcase:has(> .om-sa-design-tools-slot:not(:empty))");
    expect(superAgentCss).toContain(".om-sa-stream[data-mode='design'] .om-sa-design-tools-slot:not(:empty) + .om-sa-mode-hero");
    expect(superAgentCss).not.toMatch(/\.om-sa-mode-showcase:has\(>\s*\.om-sa-design-tools-slot\)/);

    const motionCss = readStudioCss('../super-agent/motionComposer.css');
    const deckRule = motionCss.match(/\.om-sa-motion-tabs,\s*\.om-sa-design-module-strip\.om-sa-design-deck\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(deckRule).toContain('margin-top: 0;');

    const designComposerRule = motionCss.match(
      /\.om-sa-design-deck \+ \.om-sa-dock-slot\[data-position='inline'\] \.om-sa-composer\[data-design-integrated\]\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(designComposerRule).toContain('min-block-size: 162px;');
    expect(designComposerRule).toContain('justify-content: space-between;');

    const designGalleryCss = readStudioCss('../super-agent/designShowcaseGallery.css');
    const designPanelRule = designGalleryCss.match(
      /\.om-sa-stream\[data-mode='design'\] \.om-sa-mode-showcase\[data-design-layout='tabs'\] \.om-sa-showcase-panel\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(designPanelRule).toContain('gap: var(--motion-space-16);');
    expect(designPanelRule).toContain('margin-block-start: var(--motion-space-64);');

    const gameCss = readStudioCss('../super-agent/gameComposer.css');
    const gamePanelRule = gameCss.match(
      /\.om-sa-stream\[data-mode='game'\] \.om-sa-mode-showcase\[data-game-layout='tabs'\] \.om-sa-showcase-panel\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(gamePanelRule).toContain('margin-block-start: var(--motion-space-64);');

    const gameComposerRule = gameCss.match(
      /\.om-sa-game-deck \+ \.om-sa-dock-slot\[data-position='inline'\] \.om-sa-composer\[data-game-integrated\]\s*\{([^}]*)\}/,
    )?.[1] ?? '';
    expect(gameComposerRule).toContain('min-block-size: 162px;');
    expect(gameComposerRule).toContain('justify-content: space-between;');

    const cloudLandingCss = readStudioCss('../../../packages/opendesign-studio/src/components/cloud/CloudDesignLanding.module.css');
    const catalogPanelRule = cloudLandingCss.match(/\.landing\[data-catalog-only="true"\] \.panel\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(catalogPanelRule).toContain('display: flex;');
    expect(catalogPanelRule).toContain('flex-direction: column;');

    const appCss = readStudioCss('./application.css');
    expect(appCss).toContain(
      ':root[data-motion-ui][data-motion-studio] :is(.om-account-menu, .om-account-submenu).om-menu-panel :is([role="menuitem"], [role="menuitemradio"]):not([data-sidebar-upgrade-control], [data-account-balance-row]) {',
    );
  });
});
