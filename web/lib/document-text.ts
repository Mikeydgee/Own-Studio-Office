import { SaxesParser } from 'saxes';
import { extractText, getDocumentProxy } from 'unpdf';
import { fromBufferPromise } from 'yauzl';
import { wordDocument } from './attachment-input.ts';

const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const strictWordNamespace = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const xmlLimit = 512 * 1024;
const excerptLimit = 3200;

async function readWord(content: Buffer): Promise<string> {
  const zip = await fromBufferPromise(content, { lazyEntries: true, validateEntrySizes: true });
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'word/document.xml') continue;
      if (entry.uncompressedSize > xmlLimit) return '';
      const chunks: Buffer[] = [];
      let size = 0;
      const stream = await zip.openReadStreamPromise(entry);
      for await (const chunk of stream) {
        size += chunk.byteLength;
        if (size > xmlLimit) throw new Error('Word content is too large');
        chunks.push(chunk);
      }
      const parser = new SaxesParser({ xmlns: true });
      let text = '';
      let withinText = false;
      const isWord = (namespace: string) => namespace === wordNamespace || namespace === strictWordNamespace;
      parser.on('doctype', () => { throw new Error('Document types are unsupported'); });
      parser.on('opentag', (tag) => { if (isWord(tag.uri) && tag.local === 't') withinText = true; });
      parser.on('text', (part) => { if (withinText && text.length < excerptLimit) text += part.slice(0, excerptLimit - text.length); });
      parser.on('closetag', (tag) => {
        if (isWord(tag.uri) && tag.local === 't') withinText = false;
        if (isWord(tag.uri) && tag.local === 'p' && text.length < excerptLimit) text += '\n';
      });
      parser.write(Buffer.concat(chunks).toString('utf8')).close();
      return text.trim();
    }
    return '';
  } finally {
    zip.close();
  }
}

export async function documentExcerpt(mediaType: string, content: Buffer): Promise<string> {
  if (mediaType === wordDocument) return readWord(content);
  if (mediaType !== 'application/pdf') return '';
  const pdf = await getDocumentProxy(new Uint8Array(content), { disableFontFace: true, enableXfa: false, stopAtErrors: true });
  try {
    const { text } = await extractText(pdf, { mergePages: true, pages: [1, 2, 3, 4, 5, 6, 7, 8] });
    return text.trim().slice(0, excerptLimit);
  } finally {
    await pdf.loadingTask.destroy();
  }
}
