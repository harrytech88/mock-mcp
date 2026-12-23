import { createHash, randomBytes } from 'node:crypto';

export const KEY_PREFIX = 'acme_live_';

export function hashApiKey(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** Generate a new opaque API key. Only the hash is stored; `raw` is shown to the user once. */
export function generateApiKey(): { raw: string; prefix: string; hash: string } {
  const raw = `${KEY_PREFIX}${randomBytes(20).toString('hex')}`;
  return { raw, prefix: raw.slice(0, 16), hash: hashApiKey(raw) };
}

/** Display prefix for a raw key (first 16 chars). */
export function prefixOf(raw: string): string {
  return raw.slice(0, 16);
}
