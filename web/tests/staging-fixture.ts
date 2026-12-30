/** A fixture session may be sent only to the isolated studio host. */
export function parseStagingFixture(cookie: string | undefined, url: string | undefined) {
  const match = cookie?.match(/^([a-zA-Z0-9_@.+-]+)=([^;\s]+)$/);
  if (url !== 'https://studio-desk-staging.vercel.app' || !match) return null;
  return { name: match[1], value: match[2], origin: url };
}
