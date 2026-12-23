import { guard } from '@/lib/auth/server';
import { fail, json, qp } from '@/lib/http';
import * as directory from '@/lib/services/directory';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (!path.length) {
      const q = qp(req);
      return json(await directory.listUsers({ q: q.get('q') ?? undefined, department: q.get('department') ?? undefined, status: q.get('status') ?? undefined }));
    }
    const email = decodeURIComponent(path.join('/'));
    const user = await directory.getUser(email);
    if (!user) return json({ error: `User "${email}" not found` }, 404);
    return json(user);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'directory', () => handleGET(req, ctx));
}
