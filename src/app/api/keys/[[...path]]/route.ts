import { fail, json, qp, readBody } from '@/lib/http';
import { guard } from '@/lib/auth/server';
import * as apiKeys from '@/lib/services/apiKeys';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

/** API key management — requires the "admin" scope. */
export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'admin', async () => {
    try {
      const { path = [] } = await ctx.params;
      if (!path.length) return json({ keys: await apiKeys.listApiKeys(), scopeCatalog: apiKeys.SCOPE_META, allScopes: apiKeys.ALL_SCOPES, readScopes: apiKeys.READ_SCOPES });
      if (path.length === 1) return json(await apiKeys.getApiKey(Number(path[0])));
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return fail(e);
    }
  });
}

export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'admin', async () => {
    try {
      const { path = [] } = await ctx.params;
      const body = await readBody(req);
      if (!path.length) return json(await apiKeys.createApiKey({ name: body.name, description: body.description, ownerEmail: body.ownerEmail, scopes: body.scopes, expiresAt: body.expiresAt }), 201);
      if (path.length === 2 && path[1] === 'revoke') return json(await apiKeys.revokeApiKey(Number(path[0])));
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      return fail(e);
    }
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'admin', async () => {
    try {
      const { path = [] } = await ctx.params;
      const q = qp(req);
      const id = path.length ? Number(path[0]) : Number(q.get('id'));
      if (!id) return json({ error: 'API key id is required' }, 400);
      return json(await apiKeys.revokeApiKey(id));
    } catch (e) {
      return fail(e);
    }
  });
}
