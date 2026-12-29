import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { importScriptsLocally, parseScriptFileLocally } from './workflowAppsClient';

function buildMinimalZip(entries: readonly { name: string; data: Uint8Array; method?: 0 | 8 }[]) {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const method = entry.method ?? 8;
    const compressed = method === 8 ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;

    const local = new Uint8Array(30 + nameBytes.length + compressed.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(compressed, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const cdSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function wordArchive(data: string, method: 0 | 8 = 8) {
  return buildMinimalZip([{ name: 'word/document.xml', data: new TextEncoder().encode(data), method }]);
}

describe('local script import', () => {
  it('parses large deflated DOCX files without stream backpressure deadlock and handles line breaks, entities, and error cases', async () => {
    // >250 KB uncompressed XML with distinct content triggers >64 KB deflate output chunks.
    const bodyParagraphs: string[] = [
      '<w:p><w:r><w:t>Host: Line 1</w:t><w:br/><w:t>Guest: &#x4e2d;&#x6587; &amp; Ready</w:t></w:r></w:p>',
    ];
    for (let i = 0; i < 2500; i += 1) {
      bodyParagraphs.push(
        `<w:p><w:r><w:t>Turn ${i}: Dialogue payload ${i.toString(36)} value ${(i * 7919) % 10000}</w:t></w:r></w:p>`,
      );
    }
    const largeXml = `<?xml version="1.0" encoding="UTF-8"?><w:document><w:body>${bodyParagraphs.join('')}</w:body></w:document>`;
    const zipBytes = buildMinimalZip([
      { name: 'word/Document.xml', data: new TextEncoder().encode(largeXml), method: 8 },
    ]);
    const docxFile = new File([zipBytes], 'campaign-batch.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });

    const parsed = await parseScriptFileLocally(docxFile);
    expect(parsed.title).toBe('campaign-batch');
    expect(parsed.script).toContain('Host: Line 1\nGuest: \u4e2d\u6587 & Ready');
    expect(parsed.script).toContain('Turn 2499:');

    const oleDoc = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])], 'legacy.doc');
    await expect(parseScriptFileLocally(oleDoc)).rejects.toThrow(/Legacy \.doc file/);

    const emptyDocxBytes = buildMinimalZip([
      { name: 'word/document.xml', data: new TextEncoder().encode('<w:document><w:body><w:p/></w:body></w:document>'), method: 0 },
    ]);
    const emptyDocx = new File([emptyDocxBytes], 'blank.docx');
    await expect(parseScriptFileLocally(emptyDocx)).rejects.toThrow(/No readable script text/);

    // UTF-16LE BOM plain text support
    const utf16Text = 'Hero: Hello';
    const utf16Bytes = new Uint8Array(2 + utf16Text.length * 2);
    utf16Bytes[0] = 0xff;
    utf16Bytes[1] = 0xfe;
    for (let i = 0; i < utf16Text.length; i += 1) {
      utf16Bytes[2 + i * 2] = utf16Text.charCodeAt(i);
    }
    const utf16File = new File([utf16Bytes], 'utf16-script.txt', { type: 'text/plain' });
    const parsedUtf16 = await parseScriptFileLocally(utf16File);
    expect(parsedUtf16).toEqual({ title: 'utf16-script', script: 'Hero: Hello' });
  });

  it('splits numbered Word titles across runs but keeps timed sections and dialogue together', async () => {
    const data = [
      '<w:p><w:r><w:t>冬季电商样片</w:t></w:r><w:r><w:t>1</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>甲：今天吃什么？</w:t></w:r></w:p>',
      '<w:p/><w:p><w:r><w:t>乙：面包。</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>冬季电商样片2</w:t><w:br/><w:t>店员：刚出炉！</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>冬季电商样片3</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>（1）12S</w:t><w:br/><w:t>女孩：我想试试。</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>（2）15S</w:t><w:br/><w:t>男孩：我也要。</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>（3）6S</w:t><w:br/><w:t>两人离开。</w:t></w:r></w:p>',
    ].join('');
    const bytes = wordArchive(data);
    await expect(importScriptsLocally(new File([bytes], 'Winter.docx'))).resolves.toEqual([
      { title: '冬季电商样片1', script: '甲：今天吃什么？\n乙：面包。' },
      { title: '冬季电商样片2', script: '店员：刚出炉！' },
      { title: '冬季电商样片3', script: '（1）12S\n女孩：我想试试。\n（2）15S\n男孩：我也要。\n（3）6S\n两人离开。' },
    ]);
  });

  it('accepts explicit script headings and standalone separators without empty drafts', async () => {
    const numbered = new File(['第一篇：开场\r\nA: Hello\r\n第二篇：收尾\r\nB: Bye'], 'Batch.txt');
    expect(await importScriptsLocally(numbered)).toEqual([
      { title: '开场', script: 'A: Hello' },
      { title: '收尾', script: 'B: Bye' },
    ]);
    const divided = new File(['---\nA: A---B\n---\n---\nB: Yes\n---'], 'Batch.md');
    expect(await importScriptsLocally(divided)).toEqual([
      { title: 'Batch 1', script: 'A: A---B' },
      { title: 'Batch 2', script: 'B: Yes' },
    ]);
  });

  it.each([
    '镜头1\n甲：车来了。\n\n镜头2\n乙：等我！',
    '旁白：倒计时3\n旁白：倒计时2\n旁白：倒计时1',
    '促销广告1\n甲：这就是促销广告2\n\n（2）15S\n乙：好！',
  ])('preserves single-script content with numbers and breaks', async script => {
    expect(await importScriptsLocally(new File([script], 'One.txt'))).toEqual([{ title: 'One', script }]);
  });

  it('extracts only text runs from uncompressed Word tables', async () => {
    const data = '<w:tbl><w:tr><w:tc><w:p><w:r><w:tab/><w:t xml:space="preserve">A: Tea &amp; milk</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
    const bytes = wordArchive(data, 0);
    await expect(importScriptsLocally(new File([bytes], 'Menu.DOCX'))).resolves.toEqual([{
      title: 'Menu', script: 'A: Tea & milk',
    }]);
  });

  it('names damaged or empty documents instead of importing blank drafts', async () => {
    const empty = wordArchive('<w:document><w:body><w:p/></w:body></w:document>', 0);
    for (const file of [new File(['broken'], 'Broken.docx'), new File([empty], 'Blank.docx')]) {
      await expect(importScriptsLocally(file)).rejects.toThrow(file.name);
    }
  });

  it.each(['txt', 'md'])('keeps plain text dialogue intact in .%s files', async extension => {
    const file = new File(['  A: Hello!\nB: Hi!\n'], `Greeting.${extension}`);
    await expect(importScriptsLocally(file)).resolves.toEqual([{ title: 'Greeting', script: 'A: Hello!\nB: Hi!' }]);
  });
});
