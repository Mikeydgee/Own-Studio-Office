import { fromBufferPromise } from 'yauzl';

const maxEntries = 20;
const maxEntryBytes = 64 * 1024;
const textName = /\.(txt|md|csv|json|log|ics|vcf)$/i;

/**
 * Text files inside a zip, as short named excerpts. The reader stops at the
 * budget, skips encrypted entries, nested archives and every binary file, and
 * never writes to disk. A file that is not a zip returns no entries.
 */
export async function zipTexts(buffer: Buffer, budget: number): Promise<{ name: string; text: string }[]> {
  const out: { name: string; text: string }[] = [];
  if (budget <= 0 || buffer.subarray(0, 2).toString() !== 'PK') return out;

  const zip = await fromBufferPromise(buffer, { lazyEntries: true, validateEntrySizes: true });
  try {
    for await (const entry of zip.eachEntry()) {
      if (budget <= 0 || out.length >= maxEntries) break;
      const name = entry.fileName.split('/').pop() ?? '';
      if (entry.fileName.endsWith('/') || !textName.test(name)) continue;
      if (entry.isEncrypted() || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) continue;
      if (entry.uncompressedSize > maxEntryBytes) continue;

      const chunks: Buffer[] = [];
      let size = 0;
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        size += chunk.byteLength;
        if (size > maxEntryBytes) break;
        chunks.push(Buffer.from(chunk));
      }
      if (size > maxEntryBytes) continue;

      const raw = Buffer.concat(chunks, size);
      if (raw.includes(0)) continue;
      const text = raw.toString('utf8').trim().slice(0, budget);
      if (!text) continue;
      out.push({ name: name.slice(0, 120), text });
      budget -= text.length;
    }
  } finally {
    zip.close();
  }
  return out;
}
