import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as sp from '@/lib/services/sharepoint';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'sites') return json(await sp.listSites());
    if (path.length === 1 && path[0] === 'items') {
      return json(await sp.listItems({ siteId: num(q.get('siteId')), site: q.get('site') ?? undefined, folderId: num(q.get('folderId')), path: q.get('path') ?? undefined }));
    }
    if (path.length === 1 && path[0] === 'search') {
      return json(await sp.searchFiles({ q: q.get('q') ?? '', site: q.get('site') ?? undefined, siteId: num(q.get('siteId')), limit: num(q.get('limit')) }));
    }
    if (path.length === 2 && path[0] === 'items') return json(await sp.getItem(Number(path[1])));
    if (path.length === 3 && path[0] === 'items' && path[1] && path[2] === 'content') {
      const id = Number(path[1]);
      const file = await sp.readFile({ itemId: id });
      if (q.get('format') === 'json') return json(file);
      const bytes = file.encoding === 'base64' ? Buffer.from(file.content, 'base64') : Buffer.from(file.content, 'utf8');
      const headers: Record<string, string> = {
        'Content-Type': file.mimeType || 'application/octet-stream',
        'Content-Length': String(bytes.length),
        'Content-Disposition': `${q.get('download') === '1' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(file.name)}"`,
        'Cache-Control': 'no-store',
      };
      return new Response(new Uint8Array(bytes), { status: 200, headers });
    }
    if (path.length === 3 && path[0] === 'items' && path[2] === 'versions') return json(await sp.listVersions(Number(path[1])));
    if (path.length === 4 && path[0] === 'items' && path[2] === 'versions') {
      const v = await sp.getVersion(Number(path[1]), Number(path[3]));
      if (q.get('format') === 'json') return json(v);
      return json(v);
    }
    if (path.length === 3 && path[0] === 'items' && path[2] === 'shares') return json(await sp.listShares(Number(path[1])));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePOST(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 1 && path[0] === 'sites') return json(await sp.createSite({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'files') return json(await sp.uploadFile({ ...body, actor: body.actor || actor }), 201);
    if (path.length === 1 && path[0] === 'folders') return json(await sp.createFolder({ ...body, actor: body.actor || actor }), 201);
    if (path.length === 3 && path[0] === 'items' && path[2] === 'shares') return json(await sp.shareItem({ itemId: Number(path[1]), email: body.email, role: body.role, actor: body.actor || actor }), 201);
    if (path.length === 3 && path[0] === 'items' && path[2] === 'restore') return json(await sp.restoreItem(Number(path[1])));
    if (path.length === 5 && path[0] === 'items' && path[2] === 'versions' && path[4] === 'restore') return json(await sp.restoreVersion(Number(path[1]), Number(path[3]), body.actor || actor));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePUT(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 3 && path[0] === 'items' && path[2] === 'content') {
      return json(await sp.updateFile({ id: Number(path[1]), content: body.content ?? '', encoding: body.encoding, comment: body.comment, actor: body.actor || actor, mimeType: body.mimeType, description: body.description, tags: body.tags }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    const actor = actorFrom(req);
    if (path.length === 2 && path[0] === 'items') {
      return json(await sp.deleteItem(Number(path[1]), q.get('permanent') === '1' || q.get('permanent') === 'true', q.get('actor') || actor));
    }
    if (path.length === 4 && path[0] === 'items' && path[2] === 'shares') {
      return json(await sp.removeShare(Number(path[1]), decodeURIComponent(path[3])));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'sharepoint', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'sharepoint', () => handlePOST(req, ctx));
}
export async function PUT(req: Request, ctx: Ctx) {
  return guard(req, 'sharepoint', () => handlePUT(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'sharepoint', () => handleDELETE(req, ctx));
}
