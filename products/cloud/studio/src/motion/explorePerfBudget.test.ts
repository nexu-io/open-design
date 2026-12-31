import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readRepoFile = (relPath: string) => readFileSync(path.join(repoRoot, relPath), 'utf8');
const statRepoFile = (relPath: string) => statSync(path.join(repoRoot, relPath));

const EXPLORE_IMAGE_BUDGETS_BYTES: ReadonlyArray<{ path: string; maxBytes: number }> = [
  { path: 'studio/src/motion/scene-art/yearend-arcade-pov-violet.webp', maxBytes: 150 * 1024 },
  { path: 'studio/src/motion/scene-art/yearend-arcade-clean-plate.webp', maxBytes: 150 * 1024 },
  { path: 'studio/src/motion/scene-art/yearend-arcade-left-rig.webp', maxBytes: 100 * 1024 },
  { path: 'studio/src/motion/scene-art/yearend-arcade-right-hand.webp', maxBytes: 100 * 1024 },
  { path: 'studio/src/motion/game/art/fable-left-racer.webp', maxBytes: 120 * 1024 },
  { path: 'studio/src/super-agent/art/game-reference.webp', maxBytes: 120 * 1024 },
];

describe('Explore performance and media delivery budgets', () => {
  it('keeps above-the-fold hero and Explore banner artwork within WebP byte budgets', () => {
    for (const entry of EXPLORE_IMAGE_BUDGETS_BYTES) {
      const size = statRepoFile(entry.path).size;
      expect(size, `${entry.path} is ${size} bytes (budget ${entry.maxBytes} bytes)`).toBeLessThanOrEqual(entry.maxBytes);
    }
  });

  it('keeps HomeGameShelf decoupled from the ~880 KB gameCommunityFeedData bundle', () => {
    const source = readRepoFile('studio/src/motion/HomeGameShelf.tsx');
    expect(source).not.toMatch(/from\s+['"][^'"]*gameCommunityFeedData['"]/);
    expect(source).toMatch(/from\s+['"]\.\/game\/gameCommunityNavigation['"]/);
  });

  it('defers the bottom NewsColumn chunk on Explore behind IntersectionObserver', () => {
    const source = readRepoFile('studio/src/motion/ExploreStudios.tsx');
    expect(source).toContain('function DeferredNewsColumn');
    expect(source).toContain('IntersectionObserver');
    expect(source).toContain('<DeferredNewsColumn');
  });

  it('marks the Year-End Arcade Hero plate with eager high fetchPriority for LCP', () => {
    const source = readRepoFile('studio/src/motion/ExploreYearEndArcadeHero.tsx');
    expect(source).toContain('fetchPriority="high"');
    expect(source).toContain('loading="eager"');
    expect(source).toContain('yearend-arcade-clean-plate.webp');
  });

  it('injects modulepreload hints for the deferred main bundle in studio/vite.config.ts', () => {
    const config = readRepoFile('studio/vite.config.ts');
    expect(config).toContain('openmotionPreloadMainPlugin');
    expect(config).toContain('rel="modulepreload"');
    expect(config).toContain('rel="preload" as="style"');
    expect(config).toContain("fileName: 'route-preloads.json'");
  });

  it('keeps ModeResourceShowcase decoupled from the ~880 KB gameCommunityFeedData bundle', () => {
    const source = readRepoFile('studio/src/super-agent/ModeResourceShowcase.tsx');
    expect(source).not.toMatch(/from\s+['"][^'"]*gameCommunityFeedData['"]/);
    expect(source).not.toMatch(/import\s+\{[^}]*GameCommunityFeed[^}]*\}\s+from\s+['"][^'"]*GameCommunityFeed['"]/);
    expect(source).toContain('LazyGameCommunityFeed');
    expect(source).toMatch(/from\s+['"]\.\.\/motion\/game\/gameCommunityNavigation['"]/);
  });

  it('reserves layout heights eagerly to prevent CLS on Explore, Design Studio, and top navigation', () => {
    const explore = readRepoFile('studio/src/motion/ExploreStudios.tsx');
    expect(explore).not.toContain('<Suspense fallback={null}><HomeLanding');
    expect(explore).toContain('minHeight:');

    const designPage = readRepoFile('studio/src/design/scenes/DesignScenePage.tsx');
    expect(designPage).toContain('om-design-template-grid-loading');
    expect(designPage).toContain('fetchPriority="high"');

    const designCss = readRepoFile('studio/src/design/design.css');
    expect(designCss).toContain('.om-design-template-grid-loading');

    const sidebarCss = readRepoFile('studio/src/motion/appSidebar.css');
    expect(sidebarCss).toContain('.om-home-topnav-placeholder');
  });

  it('defers HomeLanding ambient model-card preview videos until after window load and idle', () => {
    const source = readRepoFile('studio/src/motion/HomeLanding.tsx');
    expect(source).toContain('requestIdleCallback');
    expect(source).toContain("document.readyState === 'complete'");
  });

  it('keeps Skeleton shimmer GPU-composited and avoids layout-thrashing CLS patterns on /studio/agent (OPEND-10044)', () => {
    const skeletonCss = readRepoFile('studio/src/components/ui/Skeleton.module.css');
    expect(skeletonCss).not.toMatch(/background-position\s*:/);
    expect(skeletonCss).toContain('translate3d');
    expect(skeletonCss).toContain('contain: strict');

    const galleryCss = readRepoFile('studio/src/super-agent/homeTemplateGallery.css');
    expect(galleryCss).toContain('content-visibility: auto');

    const bannerCss = readRepoFile('studio/src/motion/BlackFridayTopBanner.module.css');
    expect(bannerCss).not.toMatch(/@keyframes\s+bfBannerColdReveal[\s\S]*max-height/);
  });

  it('keeps /studio/agent landing decoupled from ModeComposerControls, MentionMenu, MotionMediaPicker, and route-only Odi/Channel CSS (OPEND-10044)', () => {
    const stream = readRepoFile('studio/src/super-agent/ConversationStream.tsx');
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/ModeComposerControls['"]/m);
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/ComposerMentionMenu['"]/m);
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/MotionMediaPicker['"]/m);
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/ExternalMcpHandoffPanel['"]/m);
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/HostAppHandoff['"]/m);
    expect(stream).not.toMatch(/^import\s+[\s\S]*?from\s+['"]\.\/GameRemixChatNote['"]/m);
    expect(stream).toContain('LazyModeComposerControls');
    expect(stream).toContain('LazyComposerMentionMenu');
    expect(stream).toContain('LazyMotionMediaPicker');

    const studioCss = readRepoFile('studio/src/styles/studio.css');
    expect(studioCss).not.toContain('personalAgent.css');
    expect(studioCss).not.toContain('personalAgentAvatar.css');
    expect(studioCss).not.toContain('channelSettings.css');
  });

  it('ships SoundSceneTabs CSS synchronously, preloads SoundStudioWorkspace on /sound, and compacts Odi empty state on short viewports (OPEND-10330, OPEND-10333)', () => {
    const soundTabs = readRepoFile('studio/src/motion/SoundSceneTabs.tsx');
    expect(soundTabs).toContain("import './soundSceneTabs.css';");

    const assetsPage = readRepoFile('studio/src/motion/AssetsPage.tsx');
    expect(assetsPage).not.toContain('<Suspense fallback={null}><SoundStudioWorkspaceView');
    expect(assetsPage).toContain('fallback={<div className="om-sound-studio" aria-busy="true" />}');

    const viteConfig = readRepoFile('studio/vite.config.ts');
    expect(viteConfig).toMatch(/sound:\s*buildRouteSpec\([\s\S]*SoundStudioWorkspace/);
    expect(viteConfig).toMatch(/ads:\s*buildRouteSpec\([\s\S]*StudioLauncherModelPicker/);

    const odiCss = readRepoFile('studio/src/motion/personal-agent/personalAgentCore.css');
    const shortViewportIdx = odiCss.lastIndexOf('@media (max-height: 480px)');
    expect(shortViewportIdx).toBeGreaterThan(odiCss.indexOf(".om-pa-stream-scroll[data-empty='true']"));
    expect(shortViewportIdx).toBeGreaterThan(odiCss.indexOf('.om-pa-empty {'));
    const shortViewportCss = odiCss.slice(shortViewportIdx);
    expect(shortViewportCss).toMatch(/\.om-pa-empty-identity[\s\S]*margin-bottom:\s*0/);
    expect(shortViewportCss).toMatch(/-webkit-mask-image:\s*none/);
  });
});
