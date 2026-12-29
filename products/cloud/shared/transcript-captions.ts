import type * as HtmlParser from '@hyperframes/parsers/html-attribute-spans';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCaptionSourceOperations as createOperations } from '../packages/edit-core/captions.ts';
export type { CaptionPlacement, CaptionTrack } from '../packages/edit-core/captions.ts';
import { exportCaptionSource } from './caption-export.ts';

function captionDom(parserManifest: string) {
  const nativeRequire = createRequire(parserManifest);
  const { parseHTML } = nativeRequire('linkedom') as typeof import('linkedom');
  const domRequire = createRequire(nativeRequire.resolve('linkedom'));
  const { parseDocument } = domRequire('htmlparser2') as typeof import('htmlparser2');
  return { parseHTML, parseDocument };
}

export function createCaptionSourceOperations(parser: typeof HtmlParser, parseDocument = captionDom(createRequire(import.meta.url).resolve('@hyperframes/parsers/package.json')).parseDocument) {
  return createOperations(parser, parseDocument);
}

/** Resolve native parsing from the installed runtime, never from the read-only ZIP. */
export async function loadCaptionSourceOperations(runtimeRoot: string) {
  const require = createRequire(path.join(runtimeRoot, 'package.json'));
  const manifest = require.resolve('@hyperframes/parsers/package.json');
  const pkg = JSON.parse(await readFile(manifest, 'utf8'));
  const parser = await import(pathToFileURL(path.join(path.dirname(manifest), pkg.exports['./html-attribute-spans'].import)).href) as typeof HtmlParser;
  const { parseHTML, parseDocument } = captionDom(manifest);
  return { parseHTML, ...createCaptionSourceOperations(parser, parseDocument), exportCaptionSource: (html: string, format: 'srt' | 'vtt', trackId?: string) => exportCaptionSource(html, format, parseHTML, trackId) };
}
