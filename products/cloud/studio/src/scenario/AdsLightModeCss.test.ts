import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SCENARIO_DIR = path.resolve(import.meta.dirname);

function readCss(file: string): string {
  return readFileSync(path.join(SCENARIO_DIR, file), 'utf8');
}

function extractRuleBlock(css: string, selectorStart: string): string {
  const normalized = `\n${css}`;
  const idx = normalized.indexOf(`\n${selectorStart}`);
  expect(idx, `Expected top-level selector "${selectorStart}" to exist`).toBeGreaterThanOrEqual(0);
  const duplicateIdx = normalized.indexOf(`\n${selectorStart}`, idx + 1);
  expect(duplicateIdx, `Expected top-level selector "${selectorStart}" to be defined only once`).toBe(-1);
  const open = normalized.indexOf('{', idx);
  const close = normalized.indexOf('}', open);
  return normalized.slice(open + 1, close);
}

describe('Marketing Studio light-mode CSS regressions', () => {
  it('uses theme-adaptive --motion-strong tokens for composer/industry select menus', () => {
    const css = readCss('scenarioAdsKitStage.css');
    for (const selector of [
      '.om-sume-select-menu {',
      '.om-sume-select-item {',
      '.om-sume-select-item-copy strong {',
      '.om-sume-select-item-copy small {',
      '.om-sume-select-item[data-selected="true"] {',
      '.om-sume-select-item[data-selected="true"] .om-sume-select-item-copy strong {',
      '.om-sume-select-item:hover,\n.om-sume-select-item[data-highlighted] {',
    ]) {
      const body = extractRuleBlock(css, selector);
      expect(body).not.toContain('--motion-neutral-n0');
      expect(body).toContain('--motion-strong');
    }
  });

  it('keeps dark media gradient scrim on template hover overlays in light mode', () => {
    const css = readCss('scenarioAdsKitStage.css');
    const overlay = extractRuleBlock(css, '.om-ads-tpl-media-overlay {');
    expect(overlay).not.toContain('--motion-scrim-solid');
    expect(overlay).toContain('--motion-yearend-arcade-shadow');
  });

  it('uses theme-adaptive --motion-strong tokens for run header CTA, blueprints, hover pills, and cinema lightbox', () => {
    const css = readCss('scenarioAdsCinema.css');
    for (const selector of [
      '.om-ads-sume-ghost-cta {',
      '.om-ads-sume-ghost-cta:hover {',
      '.om-ads-ed-frame {',
      '.om-ads-ed-refine-pill {',
      '.om-ads-ed-hover-action {',
      '.om-ads-ed-blueprint {',
      '.om-ads-ed-blueprint-ratio {',
      '.om-ads-ed-blueprint-hint {',
      '.om-ads-cinema-topbar-title {',
      '.om-ads-cinema-studio-cta {',
      '.om-ads-cinema-side-nav {',
    ]) {
      const body = extractRuleBlock(css, selector);
      expect(body).not.toContain('--motion-neutral-n0');
      expect(body).not.toContain('--motion-neutral-n2');
      expect(body).toContain('--motion-strong');
    }

    const thumbPlay = extractRuleBlock(css, '.om-ads-cinema-thumb-play {');
    expect(thumbPlay).not.toContain('--motion-scrim-solid');
    expect(thumbPlay).toContain('--motion-yearend-arcade-shadow');
  });

  it('preserves dark-mode thumb button override specificity in scenarioSumeHub.css', () => {
    const css = readCss('scenarioSumeHub.css');
    const darkThumb = extractRuleBlock(
      css,
      ':root[data-motion-ui][data-theme="dark"] .om-kit-thumb-btn,\n:root[data-motion-ui][data-motion-studio]:not([data-theme="paper"]) .om-kit-thumb-btn {',
    );
    expect(darkThumb).toContain('color-mix(in srgb, var(--motion-strong) 5%, var(--motion-bg))');
    expect(css).not.toContain(
      ':where([data-motion-ui][data-theme="dark"], [data-motion-ui][data-motion-studio]:not([data-theme="paper"])) .om-kit-thumb-btn {',
    );
  });

  it('aligns Marketing Studio hero backdrop with shared studio overhead skylight in dark and light themes', () => {
    const css = readCss('scenarioSumeHub.css');
    expect(css).toContain('--studio-overhead-light:');
    expect(css).toContain('--motion-creation-home-video-glow');
    expect(css).toContain('--motion-creative-video');
    expect(css).toContain('linear-gradient(to bottom, transparent, var(--motion-bg) 61%)');
    expect(css).toContain(':root:is([data-theme="paper"], [data-theme="light"]) .om-sume-ambient-stage::before');
    expect(css).not.toContain('feTurbulence');
    expect(css).not.toContain('.om-sume-ambient-wash--');
  });

  it('keeps dark backdrop behind white overlay chips in scenario.css', () => {
    const css = readCss('scenario.css');
    for (const selector of [
      '.om-ads-pf-spec-tag {',
      '.om-ads-sz-overlay span {',
      '.om-ads-video-sample-chip {',
    ]) {
      const body = extractRuleBlock(css, selector);
      expect(body).not.toContain('--motion-scrim-solid');
      expect(body).toContain('--motion-yearend-arcade-shadow');
    }
  });
});
