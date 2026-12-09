export function asCsv(records: Record<string, unknown>[]): string {
  if (!records.length) return '';
  const columns = Object.keys(records[0]);
  const cell = (value: unknown) => {
    const text = typeof value === 'string' ? value : value === null || value === undefined ? '' : JSON.stringify(value);
    const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return [columns.map(cell).join(','), ...records.map((record) => columns.map((name) => cell(record[name])).join(','))].join('\r\n');
}
