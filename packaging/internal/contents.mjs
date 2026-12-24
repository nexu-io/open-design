import { isUtf8 } from 'node:buffer';

// No nested archive is needed by the unpacked app. Reject the container
// itself, including ASAR pickles, instead of trusting names or extracting it.
export function rejectArchive(bytes, name = '') {
  const magic = bytes.subarray(0, 8).toString('hex');
  if (/\.(zip|asar|tgz|gz|tar|7z|rar|xz|bz2|br|zst|jar)$/i.test(name) ||
      /^(504b(?:0304|0506|0708)|1f8b|377abcaf271c|52617221|fd377a585a00|425a68|28b52ffd)/.test(magic) ||
      (magic.startsWith('04000000') && bytes.length >= 16 && bytes.readUInt32LE(12) <= bytes.length - 16 &&
       bytes[16] === 123) ||
      bytes.subarray(257, 262).toString() === 'ustar') throw Error('Unsupported nested archive');
}

export function checkText(bytes, scan, depth = 0) {
  rejectArchive(bytes);
  if (!isUtf8(bytes) || bytes.includes(0)) throw Error('Unexpected binary addition');
  const text = bytes.toString();
  scan(text);
  const decoded = text.replace(/%([0-9a-f]{2})|\\x([0-9a-f]{2})|\\u([0-9a-f]{4})/gi,
    (_, percent, hex, unicode) => String.fromCharCode(parseInt(percent ?? hex ?? unicode, 16)));
  if (decoded !== text) scan(decoded);
  for (const [token] of decoded.matchAll(/[A-Za-z0-9+/_-]{12,}={0,2}/g)) {
    const data = Buffer.from(token, /^(?:[a-f0-9]{2})+$/i.test(token) ? 'hex' : 'base64');
    rejectArchive(data);
    if (/^(4d5a|7f454c46|feedfac[ef]|c[ef]faedfe)/.test(data.subarray(0, 4).toString('hex'))) {
      throw Error('Encoded native binary');
    }
    if (!isUtf8(data) || data.includes(0)) continue;
    if (depth === 3) throw Error('Encoding nesting limit');
    checkText(data, scan, depth + 1);
  }
}
