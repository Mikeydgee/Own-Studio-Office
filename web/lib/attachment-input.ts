export const attachmentLimit = 3 * 1024 * 1024;
export const attachmentCount = 5;
export const wordDocument = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const allowedMedia = new Set(['application/pdf', wordDocument, 'image/png', 'image/jpeg', 'image/webp']);

export interface IntakeFile { name: string; mediaType: string; content: Buffer }

export function inputFile(name: unknown, media: unknown, content: Buffer): IntakeFile | null {
  if (typeof name !== 'string' || typeof media !== 'string' || !allowedMedia.has(media) ||
      !content.length || content.length > attachmentLimit) return null;
  const signatures: Record<string, boolean> = {
    'application/pdf': content.subarray(0, 5).toString() === '%PDF-',
    [wordDocument]: content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])),
    'image/png': content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    'image/jpeg': content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
    'image/webp': content.subarray(0, 4).toString() === 'RIFF' && content.subarray(8, 12).toString() === 'WEBP'
  };
  const clean = name.replace(/[\p{Cc}\p{Cf}/\\]/gu, '_').trim().slice(0, 180);
  return clean && signatures[media] ? { name: clean, mediaType: media, content } : null;
}

export async function limitedBody(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}
