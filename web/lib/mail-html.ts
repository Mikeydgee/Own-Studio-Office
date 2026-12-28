const namedEntities: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', zwnj: '', zwj: '', shy: '',
  mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  pound: '£', euro: '€', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•'
};

/** Decode the HTML character references found in email bodies. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, code: string) => {
    if (code[0] === '#') {
      const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)
        ? String.fromCodePoint(point) : '';
    }
    return namedEntities[code.toLowerCase()] ?? match;
  });
}

/**
 * Readable text from an HTML-only email. Some mail apps send a reply with
 * HTML and no plain-text part, so the Desk still needs the words to review it.
 */
export function htmlToText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|table|ul|ol)\s*>/gi, '\n')
    .replace(/<(?:p|div|blockquote|tr|h[1-6]|section|article|table|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(text)
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .split('\n').map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
    .replace(/\n{2,}/g, '\n').trim();
}
