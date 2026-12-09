const validId = /^<[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/;

export function messageId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500 || /[\r\n]/.test(value)) return null;
  const token = value.trim();
  const bracketed = token.startsWith('<') ? token : `<${token}>`;
  return validId.test(bracketed) ? bracketed : null;
}

export function threadReferences(references: unknown, parent: string): string {
  const parts = typeof references === 'string' ? references.slice(0, 8000).match(/<[^<>]*>/g) ?? [] : [];
  return [...parts.map(messageId).filter((id) => id && id !== parent).slice(-10), parent].join(' ');
}
