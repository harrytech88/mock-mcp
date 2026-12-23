import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as itsm from '@/lib/services/itsm';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'groups') return json(await itsm.listGroups());
    if (path.length === 1 && path[0] === 'summary') return json(await itsm.summary());
    if (path.length === 1 && path[0] === 'tickets') {
      return json(await itsm.listTickets({
        type: q.get('type') ?? undefined, state: q.get('state') ?? undefined, priority: q.get('priority') ?? undefined,
        assignee: q.get('assignee') ?? undefined, requester: q.get('requester') ?? undefined, group: q.get('group') ?? undefined,
        q: q.get('q') ?? undefined, openOnly: q.get('openOnly') === '1' || q.get('openOnly') === 'true' || undefined,
        limit: num(q.get('limit')), offset: num(q.get('offset')),
      }));
    }
    if (path.length === 2 && path[0] === 'tickets') return json(await itsm.getTicket(path[1]));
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
    if (path.length === 1 && path[0] === 'tickets') return json(await itsm.createTicket({ ...body, requesterEmail: body.requesterEmail || actor, actor }), 201);
    if (path.length === 3 && path[0] === 'tickets' && path[2] === 'comments') return json(await itsm.addTicketComment(path[1], body.body, body.author || actor, body.isWorkNote), 201);
    if (path.length === 3 && path[0] === 'tickets' && path[2] === 'resolve') return json(await itsm.resolveTicket(path[1], body.resolutionNotes, body.actor || actor));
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
    if (path.length === 2 && path[0] === 'tickets') return json(await itsm.updateTicket(path[1], { ...body, actor: body.actor || actor }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'itsm', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'itsm', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'itsm', () => handlePATCH(req, ctx));
}
