// @vitest-environment jsdom
import { createRef } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  artifactRendererRegistry,
  buildSrcdoc,
  buildReactComponentSrcdoc,
  parseArtifactManifest,
  renderMarkdownToSafeHtml,
  SandboxedPreviewFrame,
} from '@open-design/design-renderer';

describe('shared browser renderer', () => {
  it('routes legacy examples through the packaged registry', () => {
    for (const [name, kind, renderer] of [
      ['prototype.html', 'html', 'html'],
      ['slides.html', 'html', 'deck-html'],
      ['Card.tsx', 'code', 'react-component'],
      ['notes.md', 'text', 'markdown'],
      ['logo.svg', 'sketch', 'svg'],
      ['archive.bin', 'binary', undefined],
    ] as const) {
      expect(artifactRendererRegistry.resolve({ file: { name, kind }, isDeckHint: false })?.renderer.id)
        .toBe(renderer);
    }
  });

  it('accepts a manifest parsed by the public package entry', () => {
    const manifest = parseArtifactManifest(JSON.stringify({
      version: 1, kind: 'deck', title: 'Deck', entry: 'report.html',
      renderer: 'deck-html', exports: ['html'], metadata: { source: 'legacy' },
    }));
    expect(manifest).not.toBeNull();
    expect(artifactRendererRegistry.resolve({
      file: { name: 'report.html', kind: 'html', artifactManifest: manifest! },
      isDeckHint: false,
    })?.renderer.id).toBe('deck-html');
  });

  it('mounts ordinary documents without same-origin privileges', () => {
    const ref = createRef<HTMLIFrameElement>();
    const source = buildSrcdoc('<main>hello</main>');
    const overrides = { sandbox: 'allow-same-origin', allow: 'camera' };
    const { rerender } = render(<SandboxedPreviewFrame {...overrides} ref={ref} srcDoc={source} title="HTML" />);
    expect(ref.current?.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-downloads');
    expect(ref.current?.getAttribute('allow')).toBeNull();
    expect(ref.current?.getAttribute('srcdoc')).toBe(source);
    rerender(<SandboxedPreviewFrame ref={ref} srcDoc={buildReactComponentSrcdoc('function App(){return <div/>}', { title: 'JSX' })} />);
    expect(ref.current?.getAttribute('srcdoc')).toContain('react@18/umd');
    expect(renderMarkdownToSafeHtml('<script>bad</script>')).not.toContain('<script>');
  });
});
