import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { defaultActor, hasScope, runWithActor } from '../../src/lib/auth/context';
import { KEY_PREFIX, generateApiKey, hashApiKey } from '../../src/lib/auth/crypto';
import { query } from '../../src/lib/db';
import { appError, createTestDb } from './helpers/db';

let cleanup: () => Promise<void>;
let keys: typeof import('../../src/lib/services/apiKeys');
let server: typeof import('../../src/lib/auth/server');
before(async () => {
  cleanup = await createTestDb();
  keys = await import('../../src/lib/services/apiKeys');
  server = await import('../../src/lib/auth/server');
});
after(() => cleanup());

const req = (headers: Record<string, string>, method = 'GET') => new Request('http://x/api', { method, headers });

test('hasScope honours exact scopes and wildcards, and nothing else', () => {
  assert.equal(hasScope(['jira:read'], 'jira:read'), true);
  assert.equal(hasScope(['jira:read'], 'jira:write'), false);
  assert.equal(hasScope(['jira:*'], 'jira:write'), true);
  assert.equal(hasScope(['jira:*'], 'mail:read'), false);
  assert.equal(hasScope(['*'], 'admin'), true);
  assert.equal(hasScope(['admin'], 'jira:read'), false);
});

test('generated keys are unique and stored as SHA-256', () => {
  const a = generateApiKey();
  assert.match(a.raw, new RegExp(`^${KEY_PREFIX}[0-9a-f]{40}$`));
  assert.equal(a.prefix, a.raw.slice(0, 16));
  assert.equal(a.hash, hashApiKey(a.raw));
  assert.notEqual(a.raw, generateApiKey().raw);
  assert.equal(hashApiKey('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('the acting user stays isolated between concurrent requests', async () => {
  const actorAfterAwait = (who: string) => runWithActor(who, async () => { await new Promise((r) => setTimeout(r, 5)); return defaultActor(); });
  assert.deepEqual(await Promise.all([actorAfterAwait('a@x'), actorAfterAwait('b@x')]), ['a@x', 'b@x']);
});

describe('extractToken', () => {
  test('reads bearer, X-API-Key and cookie', () => {
    assert.deepEqual(server.extractToken(req({ authorization: 'bearer  k1 ' })), { token: 'k1', via: 'bearer' });
    assert.deepEqual(server.extractToken(req({ 'x-api-key': ' k2 ' })), { token: 'k2', via: 'x-api-key' });
    assert.deepEqual(server.extractToken(req({ cookie: 'a=1; acme_api_key=k%203' })), { token: 'k 3', via: 'cookie' });
  });
  test('a malformed Authorization header does not fall back to other credentials', () => {
    assert.equal(server.extractToken(req({ authorization: 'Basic abc', 'x-api-key': 'k' })), null);
  });
  test('returns null without credentials', () => assert.equal(server.extractToken(req({})), null));
});

test('scopeForRequest maps the HTTP method to read or write', () => {
  assert.equal(server.scopeForRequest('jira', 'get'), 'jira:read');
  assert.equal(server.scopeForRequest('jira', 'DELETE'), 'jira:write');
  assert.equal(server.scopeForRequest('admin', 'GET'), 'admin');
});

test('normalizeScopes validates, lowercases and de-duplicates', () => {
  assert.deepEqual(keys.normalizeScopes(undefined), ['*']);
  assert.deepEqual(keys.normalizeScopes('Jira:Read, jira:read,mail:*'), ['jira:read', 'mail:*']);
  assert.throws(() => keys.normalizeScopes(['nope:read']), appError(400, /Invalid scope/));
  assert.throws(() => keys.normalizeScopes([]), appError(400, /At least one scope/));
});

describe('guard', () => {
  const call = async (raw: string | null, method = 'GET') => {
    const res = await server.guard(req(raw ? { authorization: `Bearer ${raw}` } : {}, method), 'jira', () => Response.json({ actor: defaultActor() }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const create = (extra = {}) => keys.createApiKey({ name: 'k', ownerEmail: 'priya.sharma@acme.com', scopes: ['jira:read'], ...extra });

  test('401 without a key or with an unknown key', async () => {
    assert.equal((await call(null)).body.code, 'unauthorized');
    assert.deepEqual([(await call('acme_live_unknown')).status, (await call('acme_live_unknown')).body.code], [401, 'invalid_key']);
  });
  test('runs the handler as the key owner and enforces write scope', async () => {
    const { rawKey, key } = await create();
    assert.deepEqual(await call(rawKey), { status: 200, body: { actor: 'priya.sharma@acme.com' } });
    const denied = await call(rawKey, 'POST');
    assert.deepEqual([denied.status, denied.body.code, denied.body.requiredScope], [403, 'insufficient_scope', 'jira:write']);
    assert.equal((await keys.getApiKey(key.id)).requestCount, 2);
  });
  test('never returns the stored hash', async () => {
    const { rawKey, key } = await create();
    assert.ok(!JSON.stringify([key, await keys.listApiKeys()]).includes(hashApiKey(rawKey)));
  });
  test('revoked and expired keys stop working', async () => {
    const revoked = await create();
    await keys.revokeApiKey(revoked.key.id);
    assert.equal((await call(revoked.rawKey)).body.code, 'key_revoked');
    const expiring = await create({ expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
    await query('UPDATE api_keys SET expires_at = $1 WHERE id = $2', ['2020-01-01T00:00:00.000Z', expiring.key.id]);
    assert.equal((await call(expiring.rawKey)).body.code, 'key_expired');
  });
  test('rejects an expiry in the past', () => assert.rejects(create({ expiresAt: '2020-01-01' }), appError(400, /in the future/)));
});
