import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as cal from '@/lib/services/calendar';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    const email = q.get('email') ?? undefined;
    if (path.length === 1 && path[0] === 'events') {
      return json(await cal.listEvents({
        email, start: q.get('start') ?? undefined, end: q.get('end') ?? undefined,
        includeCancelled: q.get('includeCancelled') === '1' || q.get('includeCancelled') === 'true',
        limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'events') return json(await cal.getEvent(Number(path[1])));
    if (path.length === 3 && path[0] === 'events' && path[2] === 'chat') return json(await cal.listMeetingChat(Number(path[1])));
    if (path.length === 1 && path[0] === 'invitations') {
      return json(await cal.listInvitations({ email, pendingOnly: q.get('pending') === '1' || q.get('pendingOnly') === 'true', limit: num(q.get('limit')) }));
    }
    if (path.length === 1 && path[0] === 'availability') {
      return json(await cal.checkAvailability({ emails: (q.get('emails') || '').split(',').filter(Boolean), start: q.get('start') || '', end: q.get('end') || '' }));
    }
    if (path.length === 2 && path[0] === 'meetings') return json(await cal.getMeetingByCode(path[1]));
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
    if (path.length === 1 && path[0] === 'events') return json(await cal.createEvent({ ...body, organizer: body.organizer || actor }), 201);
    if (path.length === 3 && path[0] === 'events' && path[2] === 'respond') {
      return json(await cal.respondInvite({ eventId: Number(path[1]), email: body.email || actor, response: body.response }));
    }
    if (path.length === 3 && path[0] === 'events' && path[2] === 'chat') {
      return json(await cal.sendMeetingChat(Number(path[1]), body.author || actor, body.body), 201);
    }
    if (path.length === 3 && path[0] === 'meetings' && path[2] === 'chat') {
      return json(await cal.sendMeetingChatByCode(path[1], body.author || actor, body.body), 201);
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
    if (path.length === 2 && path[0] === 'events') {
      return json(await cal.updateEvent(Number(path[1]), { ...body, actor: body.actor || actor }));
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
    if (path.length === 2 && path[0] === 'events') return json(await cal.cancelEvent(Number(path[1]), q.get('actor') || actor));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'calendar', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'calendar', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'calendar', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'calendar', () => handleDELETE(req, ctx));
}
