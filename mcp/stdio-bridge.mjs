#!/usr/bin/env node
/**
 * Acme Enterprise Mock Suite — MCP stdio bridge
 *
 * Proxies newline-delimited JSON-RPC 2.0 messages from stdin (the transport used by
 * Claude Desktop, Cursor and other stdio-only MCP clients) to the HTTP MCP endpoint
 * (Streamable HTTP, stateless) and writes the responses back to stdout.
 *
 * Usage:
 *   MCP_URL=http://localhost:3050/api/mcp MCP_API_KEY=acme_live_... node mcp/stdio-bridge.mjs
 *
 * MCP_API_KEY is forwarded as "Authorization: Bearer <key>". Without it the server
 * answers HTTP 401 and the bridge returns a JSON-RPC error (-32001) to the client.
 * Zero dependencies. Logs go to stderr only; stdout is reserved for JSON-RPC.
 */
import readline from 'node:readline';

const URL = process.env.MCP_URL || 'http://localhost:3050/api/mcp';
const API_KEY = process.env.MCP_API_KEY || '';

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function errorCodeFor(status) {
  if (status === 401) return -32001;
  if (status === 403) return -32003;
  return -32000;
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } });
    return;
  }
  const ids = Array.isArray(message) ? message.map((m) => m && m.id).filter((id) => id !== undefined) : [message.id];
  try {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (API_KEY) headers.Authorization = `Bearer ${API_KEY}`;
    const res = await fetch(URL, { method: 'POST', headers, body: JSON.stringify(message) });
    if (res.status === 202 || res.status === 204) return; // notification accepted
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text.replace(/\r?\n/g, ' ')) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const detail = (parsed && (parsed.error || parsed.message)) || `HTTP ${res.status} ${res.statusText}`;
      console.error('[mcp-stdio-bridge] HTTP', res.status, detail);
      for (const id of ids) {
        if (id !== undefined) {
          send({ jsonrpc: '2.0', id, error: { code: errorCodeFor(res.status), message: `MCP bridge error: ${detail}${res.status === 401 && !API_KEY ? ' (set MCP_API_KEY for the bridge)' : ''}` } });
        }
      }
      return;
    }
    if (!parsed) return;
    send(parsed);
  } catch (err) {
    console.error('[mcp-stdio-bridge]', err && err.message ? err.message : err);
    for (const id of ids) {
      if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32000, message: `MCP bridge error: ${err && err.message ? err.message : 'request failed'} (is the mock server running at ${URL}?)` } });
    }
  }
});

rl.on('close', () => {
  // Give in-flight requests a brief moment to flush before exiting.
  setTimeout(() => process.exit(0), 150);
});
