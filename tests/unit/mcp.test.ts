import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { AuthContext } from '../../src/lib/auth/context';
import { createTestDb } from './helpers/db';
import pkg from '../../package.json';

let cleanup: () => Promise<void>;
let mcp: typeof import('../../src/lib/mcp/server');
let registry: typeof import('../../src/lib/mcp/registry');
before(async () => {
  cleanup = await createTestDb();
  mcp = await import('../../src/lib/mcp/server');
  registry = await import('../../src/lib/mcp/registry');
});
after(() => cleanup());

const auth = (...scopes: string[]): AuthContext => ({ keyId: 1, keyName: 'test', prefix: 'acme_live_test', ownerEmail: 'alex.chen@acme.com', scopes, via: 'bearer' });
const rpc = async (method: string, params?: unknown, a = auth('*')) => (await mcp.handleRpc({ jsonrpc: '2.0', id: 1, method, params }, a)) as any;

describe('tool registry', () => {
  test('tool names are unique and every group maps to a scope system', () => {
    assert.equal(registry.TOOL_MAP.size, registry.TOOLS.length);
    for (const t of registry.TOOLS) assert.ok(registry.SYSTEM_BY_GROUP[t.group], `${t.name}: unmapped group ${t.group}`);
  });
  test('no tool is both read-only and destructive, and every schema is an object', () => {
    for (const t of registry.mcpToolList()) {
      assert.ok(!(t.annotations.readOnlyHint && t.annotations.destructiveHint), t.name);
      assert.equal(t.inputSchema.type, 'object', t.name);
    }
  });
  test('server version matches package.json', () => assert.equal(registry.SERVER_VERSION, pkg.version));
});

describe('protocol', () => {
  test('initialize echoes a supported version and falls back to the latest', async () => {
    assert.equal((await rpc('initialize', { protocolVersion: '2024-11-05' })).result.protocolVersion, '2024-11-05');
    assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, mcp.SUPPORTED_PROTOCOL_VERSIONS[0]);
  });
  test('reports JSON-RPC errors', async () => {
    assert.equal((await rpc('nope')).error.code, -32601);
    assert.equal((await rpc('tools/call', {})).error.code, -32602);
    assert.equal((await rpc('tools/call', { name: 'nope' })).error.code, -32602);
    assert.equal(((await mcp.handleRpc({ id: 1, method: 'ping' })) as any).error.code, -32600);
    assert.equal(((await mcp.handleRpc([])) as any).error.code, -32600);
  });
  test('notifications get no response, also inside a batch', async () => {
    const note = { jsonrpc: '2.0', method: 'notifications/initialized' };
    assert.equal(await mcp.handleRpc(note), null);
    assert.equal(await mcp.handleRpc([note]), null);
    assert.deepEqual(await mcp.handleRpc([note, { jsonrpc: '2.0', id: 7, method: 'ping' }]), [{ jsonrpc: '2.0', id: 7, result: {} }]);
  });
});

describe('scopes', () => {
  test('tools/list only shows permitted tools', async () => {
    const { tools } = (await rpc('tools/list', {}, auth('rooms:read'))).result;
    assert.ok(tools.length > 0);
    for (const t of tools) assert.ok(t.name.startsWith('rooms_') && t.annotations.readOnlyHint, t.name);
  });
  test('tools/call refuses a hidden tool without running it', async () => {
    const args = { name: 'rooms_create', arguments: { name: 'Hidden', capacity: 4, openTime: '09:00', closeTime: '17:00' } };
    const denied = (await rpc('tools/call', args, auth('rooms:read'))).result;
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /lacks required scope "rooms:write"/);
    assert.equal((await rpc('tools/call', args)).result.isError, false); // would be a 409 had the first call run
  });
  test('invalid arguments come back as a tool error naming the field', async () => {
    const res = (await rpc('tools/call', { name: 'rooms_create', arguments: { name: 'X' } })).result;
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /capacity/);
  });
});
