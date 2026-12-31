/** Form-encoded Postgres integer revision. Do not silently assume revision 1. */
export function formRevision(value: FormDataEntryValue | null): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const revision = Number(value);
  return revision <= 2_147_483_647 ? revision : null;
}
