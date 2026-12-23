import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as identity from '@/lib/services/identity';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'users') return json(await identity.listIdentityUsers({ q: q.get('q') ?? undefined, status: q.get('status') ?? undefined, limit: num(q.get('limit')) }));
    if (path.length === 2 && path[0] === 'users') return json(await identity.getIdentityUser(decodeURIComponent(path[1])));
    if (path.length === 1 && path[0] === 'groups') return json(await identity.listGroups());
    if (path.length === 2 && path[0] === 'groups') return json(await identity.getGroup(decodeURIComponent(path[1])));
    if (path.length === 1 && path[0] === 'apps') return json(await identity.listApps());
    if (path.length === 3 && path[0] === 'apps' && path[2] === 'assignments') return json(await identity.listAppAssignments(decodeURIComponent(path[1])));
    if (path.length === 1 && path[0] === 'events') return json(await identity.listEvents({ limit: num(q.get('limit')), eventType: q.get('eventType') ?? undefined, actorEmail: q.get('actorEmail') ?? undefined }));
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
    if (path.length === 1 && path[0] === 'groups') return json(await identity.createGroup({ ...body, actor: body.actor || actor }), 201);
    if (path.length === 3 && path[0] === 'groups' && path[2] === 'members') return json(await identity.addGroupMember(decodeURIComponent(path[1]), body.email, body.actor || actor));
    if (path.length === 3 && path[0] === 'apps' && path[2] === 'assignments') {
      return json(await identity.assignApp({ appId: decodeURIComponent(path[1]), targetType: body.targetType, targetId: body.targetId, actor: body.actor || actor }));
    }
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
    if (path.length === 2 && path[0] === 'users') return json(await identity.setUserStatus(decodeURIComponent(path[1]), body.status, body.actor || actor));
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
    if (path.length === 2 && path[0] === 'groups') return json(await identity.deleteGroup(decodeURIComponent(path[1]), q.get('actor') || actor));
    if (path.length === 4 && path[0] === 'groups' && path[2] === 'members') return json(await identity.removeGroupMember(decodeURIComponent(path[1]), decodeURIComponent(path[3]), q.get('actor') || actor));
    if (path.length === 3 && path[0] === 'apps' && path[2] === 'assignments') {
      return json(await identity.unassignApp(decodeURIComponent(path[1]), q.get('targetType') || 'user', q.get('targetId') || '', q.get('actor') || actor));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'identity', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'identity', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'identity', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'identity', () => handleDELETE(req, ctx));
}
