import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as docs from '@/lib/services/docs';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'spaces') return json(await docs.listSpaces());
    if (path.length === 3 && path[0] === 'spaces' && path[2] === 'pages') return json(await docs.listPages({ space: decodeURIComponent(path[1]), limit: num(q.get('limit')) }));
    if (path.length === 1 && path[0] === 'pages') {
      return json(await docs.listPages({ space: q.get('space') ?? undefined, q: q.get('q') ?? undefined, status: q.get('status') ?? undefined, parentId: num(q.get('parentId')), limit: num(q.get('limit')) }));
    }
    if (path.length === 2 && path[0] === 'pages') return json(await docs.getPage(Number(path[1])));
    if (path.length === 3 && path[0] === 'pages' && path[2] === 'versions') return json(await docs.listPageVersions(Number(path[1])));
    if (path.length === 4 && path[0] === 'pages' && path[2] === 'versions') return json(await docs.getPageVersion(Number(path[1]), Number(path[3])));
    if (path.length === 1 && path[0] === 'search') return json(await docs.searchPages({ q: q.get('q') ?? '', limit: num(q.get('limit')) }));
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
    if (path.length === 1 && path[0] === 'spaces') return json(await docs.createSpace(body), 201);
    if (path.length === 1 && path[0] === 'pages') return json(await docs.createPage({ ...body, author: body.author || actor }), 201);
    if (path.length === 3 && path[0] === 'pages' && path[2] === 'comments') return json(await docs.addPageComment(Number(path[1]), body.body, body.author || actor), 201);
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePATCH(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 2 && path[0] === 'pages') return json(await docs.updatePage(Number(path[1]), { ...body, actor: body.actor || actor }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (path.length === 2 && path[0] === 'pages') return json(await docs.deletePage(Number(path[1])));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'docs', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'docs', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'docs', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'docs', () => handleDELETE(req, ctx));
}
