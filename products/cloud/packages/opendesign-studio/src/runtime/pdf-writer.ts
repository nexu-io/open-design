/**
 * Minimal, zero-dependency ISO 32000 (PDF 1.4) writer for embedding one or more
 * baseline JPEG images into a multi-page PDF document.
 *
 * Each page is sized proportionally in PDF points (1/72 in) to match its image
 * aspect ratio so slides and document slices are never distorted or letterboxed.
 */

export interface PdfImagePage {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export interface PdfBuildOptions {
  title?: string;
  producer?: string;
  /** Longest side of each page in PDF points (default 960 pt ≈ 13.333 in for 16:9 decks). */
  maxSidePt?: number;
}

const ASCII = new TextEncoder();

function escapePdfString(value: string): string {
  // Keep PDF Info metadata strictly printable ASCII with standard escapes.
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x5c) out += '\\\\';
    else if (code === 0x28) out += '\\(';
    else if (code === 0x29) out += '\\)';
    else if (code >= 0x20 && code <= 0x7e) out += value[i]!;
  }
  return out;
}

function formatPt(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export function normalizePdfPageSizePt(
  widthPx: number,
  heightPx: number,
  maxSidePt = 960,
): { widthPt: number; heightPt: number } {
  const safeW = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : 1280;
  const safeH = Number.isFinite(heightPx) && heightPx > 0 ? heightPx : 720;
  const limit = Number.isFinite(maxSidePt) && maxSidePt > 0 ? maxSidePt : 960;
  const longest = Math.max(safeW, safeH);
  const ratio = limit / longest;
  return {
    widthPt: Math.max(1, Number((safeW * ratio).toFixed(2))),
    heightPt: Math.max(1, Number((safeH * ratio).toFixed(2))),
  };
}

/** Decode a `data:image/...;base64,...` URL into raw bytes. */
export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Invalid data URL');
  const b64 = dataUrl.slice(comma + 1);
  if (typeof atob === 'function') {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}

export function buildImagePdfBytes(
  pages: readonly PdfImagePage[],
  options: PdfBuildOptions = {},
): Uint8Array {
  if (pages.length === 0) {
    throw new Error('Cannot build PDF with zero pages');
  }

  const maxSidePt = options.maxSidePt ?? 960;
  const title = escapePdfString(options.title?.trim() || 'OpenDesign Export');
  const producer = escapePdfString(options.producer?.trim() || 'OpenDesign Cloud');

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };
  const pushAscii = (text: string) => {
    pushBytes(ASCII.encode(text));
  };

  // Header + 4 high-bit comment bytes marking binary PDF content.
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalObjects = 3 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  const beginObject = (id: number) => {
    offsets[id] = offset;
    pushAscii(`${id} 0 obj\n`);
  };
  const endObject = () => {
    pushAscii('\nendobj\n');
  };

  const pageIds: number[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    pageIds.push(6 + i * 3);
  }

  // 1: Catalog
  beginObject(1);
  pushAscii('<< /Type /Catalog /Pages 2 0 R >>');
  endObject();

  // 2: Pages
  beginObject(2);
  pushAscii(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  endObject();

  // 3: Info
  beginObject(3);
  pushAscii(`<< /Title (${title}) /Producer (${producer}) >>`);
  endObject();

  // Per-page objects: Image XObject, Content stream, Page dict.
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    if (!page.jpegBytes || page.jpegBytes.byteLength === 0) {
      throw new Error(`Page ${i + 1} has empty JPEG data`);
    }
    const widthPx = Math.max(1, Math.round(page.widthPx));
    const heightPx = Math.max(1, Math.round(page.heightPx));
    const { widthPt, heightPt } = normalizePdfPageSizePt(widthPx, heightPx, maxSidePt);
    const imgObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const pageObjId = 6 + i * 3;

    // Image XObject
    beginObject(imgObjId);
    pushAscii(
      `<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx}` +
      ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.byteLength} >>\nstream\n`,
    );
    pushBytes(page.jpegBytes);
    pushAscii('\nendstream');
    endObject();

    // Content stream drawing the image full-bleed across MediaBox.
    const drawCmd = `q ${formatPt(widthPt)} 0 0 ${formatPt(heightPt)} 0 0 cm /Im0 Do Q\n`;
    const drawBytes = ASCII.encode(drawCmd);
    beginObject(contentObjId);
    pushAscii(`<< /Length ${drawBytes.byteLength} >>\nstream\n`);
    pushBytes(drawBytes);
    pushAscii('endstream');
    endObject();

    // Page object
    beginObject(pageObjId);
    pushAscii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatPt(widthPt)} ${formatPt(heightPt)}]` +
      ` /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`,
    );
    endObject();
  }

  const xrefOffset = offset;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id += 1) {
    pushAscii(`${String(offsets[id]!).padStart(10, '0')} 00000 n \n`);
  }
  pushAscii(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const output = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return output;
}

export function buildImagePdfBlob(
  pages: readonly PdfImagePage[],
  options: PdfBuildOptions = {},
): Blob {
  const bytes = buildImagePdfBytes(pages, options);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}
