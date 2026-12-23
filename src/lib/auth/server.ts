import { NextResponse } from 'next/server';
import { runWithActor, hasScope, type AuthContext } from './context';
import * as apiKeys from '../services/apiKeys';
import { fail } from '../http';

export { hashApiKey, generateApiKey, prefixOf, KEY_PREFIX } from './crypto';

/** Extract the API key from Authorization: Bearer, X-API-Key or the browser cookie (for downloads/navigations). */
export function extractToken(req: Request): { token: string; via: AuthContext['via'] } | null {
  const authorization = req.headers.get('authorization');
  if (authorization) {
    const m = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    return m ? { token: m[1].trim(), via: 'bearer' } : null;
  }
  const xApiKey = req.headers.get('x-api-key');
  if (xApiKey && xApiKey.trim()) return { token: xApiKey.trim(), via: 'x-api-key' };
  const cookie = req.headers.get('cookie') || '';
  const cm = /(?:^|;\s*)acme_api_key=([^;]+)/.exec(cookie);
  if (cm) {
    try {
      return { token: decodeURIComponent(cm[1]), via: 'cookie' };
    } catch {
      return { token: cm[1], via: 'cookie' };
    }
  }
  return null;
}

export function unauthorized(message: string, code = 'unauthorized'): NextResponse {
  return NextResponse.json(
    { error: message, code },
    { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="acme-enterprise-mock", error="invalid_token"' } },
  );
}

/**
 * Authenticate a request by API key. Returns the AuthContext, or a ready-to-return NextResponse (401/403).
 * When `requiredScope` is given, the key must hold that scope ("*" and "<system>:*" wildcards supported).
 */
export async function authenticate(req: Request, requiredScope?: string): Promise<AuthContext | NextResponse> {
  const extracted = extractToken(req);
  if (!extracted) {
    return unauthorized('Unauthorized: missing API key. Send "Authorization: Bearer <api-key>" (or an X-API-Key header). See docs/MCP_USAGE.md for demo keys.');
  }
  const result = await apiKeys.verifyApiKey(extracted.token, extracted.via);
  if (!result.ok) return unauthorized(result.message, result.code);
  const auth = result.auth;
  if (requiredScope && !hasScope(auth.scopes, requiredScope)) {
    return NextResponse.json(
      { error: `Forbidden: API key "${auth.keyName}" (${auth.prefix}…) lacks required scope "${requiredScope}".`, code: 'insufficient_scope', requiredScope, keyScopes: auth.scopes },
      { status: 403, headers: { 'WWW-Authenticate': `Bearer realm="acme-enterprise-mock", error="insufficient_scope", scope="${requiredScope}"` } },
    );
  }
  return auth;
}

/** Required scope for a REST request: GET/HEAD → <system>:read, mutations → <system>:write; "admin" for key management. */
export function scopeForRequest(system: string, method: string): string {
  if (system === 'admin') return 'admin';
  const action = ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ? 'read' : 'write';
  return `${system}:${action}`;
}

/**
 * Route guard: authenticates the request with the scope implied by the HTTP method, then runs the handler
 * with the API-key owner bound as the default acting user.
 */
export async function guard(req: Request, system: string, handler: (auth: AuthContext) => Promise<Response> | Response): Promise<Response> {
  try {
    const auth = await authenticate(req, scopeForRequest(system, req.method));
    if (auth instanceof NextResponse) return auth;
    return await runWithActor(auth.ownerEmail, () => handler(auth), auth);
  } catch (err) {
    return fail(err);
  }
}
