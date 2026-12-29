import { readFile } from 'node:fs/promises';

const root = new URL('./hosted-demos/', import.meta.url);
let canvasGauges: Promise<string> | null = null;

async function buildCanvasGauges(): Promise<string> {
  const [page, library] = await Promise.all([
    readFile(new URL('canvas-gauges/index.html', root), 'utf8'),
    readFile(new URL('canvas-gauges/gauge.min.js', root), 'utf8'),
  ]);
  return page.replace('/* gauge.min.js */', () => library);
}

/** One self-contained HTML document per hosted demo, or null for an unknown id. */
export async function readHostedDemo(id: string): Promise<string | null> {
  if (id !== 'canvas-gauges') return null;
  canvasGauges ??= buildCanvasGauges().catch(error => { canvasGauges = null; throw error; });
  return canvasGauges;
}
