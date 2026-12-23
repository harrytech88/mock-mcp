import { NextResponse } from 'next/server';
import { handleRpc, SUPPORTED_PROTOCOL_VERSIONS } from '@/lib/mcp/server';
import { SERVER_NAME, SERVER_TITLE, SERVER_VERSION, TOOLS } from '@/lib/mcp/registry';
import { authenticate } from '@/lib/auth/server';
import { runWithActor } from '@/lib/auth/context';

export const dynamic = 'force-dynamic';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Authorization, X-API-Key',
  'Access-Control-Expose-Headers': 'MCP-Protocol-Version, WWW-Authenticate',
};

function rpcResponse(payload: unknown, status: number) {
  return NextResponse.json(payload, { status, headers: CORS_HEADERS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: Request) {
  // 1) Authenticate with the bearer API key (Authorization: Bearer, X-API-Key or browser cookie)
  let auth;
  try {
    auth = await authenticate(req);
  } catch (err) {
    console.error('[mcp] authentication error', err);
    return rpcResponse({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Authentication service unavailable' } }, 500);
  }
  if (auth instanceof NextResponse) {
    for (const [k, v] of Object.entries(CORS_HEADERS)) auth.headers.set(k, v);
    return auth;
  }

  // 2) Parse JSON-RPC body
  let body: unknown;
  try {
    const text = await req.text();
    body = JSON.parse(text);
  } catch {
    return rpcResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: request body must be valid JSON' } }, 400);
  }

  // 3) Handle inside the key owner's actor context; tools are filtered/enforced by the key's scopes
  const result = await runWithActor(auth.ownerEmail, () => handleRpc(body, auth), auth);
  if (result === null) return new NextResponse(null, { status: 202, headers: CORS_HEADERS });
  return rpcResponse(result, 200);
}

/** Streamable HTTP spec: GET is for server-initiated SSE streams, which this stateless mock does not offer. */
export async function GET() {
  return NextResponse.json(
    {
      error: 'Method Not Allowed: this MCP endpoint does not open an SSE stream. Send JSON-RPC 2.0 requests with POST /api/mcp and an "Authorization: Bearer <api-key>" header (Streamable HTTP, stateless).',
      server: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION, transport: 'streamable-http', endpoint: '/api/mcp', toolCount: TOOLS.length, protocolVersions: SUPPORTED_PROTOCOL_VERSIONS, auth: 'bearer API key' },
    },
    { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS_HEADERS } },
  );
}
