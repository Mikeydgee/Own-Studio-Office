export const drawingFileLimit = 25 * 1024 * 1024;

export type DrawingMediaType = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

export const drawingExtensions: Record<DrawingMediaType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

/** Detect a drawing type from its bytes, never from its name or declared type. */
export function drawingFileType(content: Uint8Array | Buffer): DrawingMediaType | null {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export function isDrawingMediaType(value: unknown): value is DrawingMediaType {
  return typeof value === 'string' && Object.hasOwn(drawingExtensions, value);
}

/** Plain display name with path and control characters removed. */
export function cleanDrawingName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\p{Cf}/\\]/gu, '_')
    .replace(/[\t\r\n]/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '_')
    .replace(/\s+/g, ' ').trim().slice(0, 180);
}
