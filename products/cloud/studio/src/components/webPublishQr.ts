import qrcode from 'qrcode-generator';

export function buildShareQrDataUrl(url: string): string | null {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createDataURL(4, 2);
  } catch {
    // fail-open: QR preview is optional and simply omitted if encoding fails.
    return null;
  }
}
