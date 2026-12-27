import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as devices from '@/lib/services/devices';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };
const seg = (s: string) => decodeURIComponent(s);

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await devices.summary());
    if (path.length === 0 || (path.length === 1 && path[0] === 'assets')) {
      return json(await devices.listAssets({
        deviceType: q.get('deviceType') ?? q.get('type') ?? undefined,
        status: q.get('status') ?? undefined,
        holder: q.get('holder') ?? undefined,
        q: q.get('q') ?? undefined,
        limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'assets') return json(await devices.getAsset(seg(path[1])));
    if (path.length === 1 && path[0] === 'tickets') {
      return json(await devices.listTickets({
        status: q.get('status') ?? undefined,
        employee: q.get('employee') ?? undefined,
        q: q.get('q') ?? undefined,
        limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'tickets') return json(await devices.getTicket(seg(path[1])));
    if (path.length === 3 && path[0] === 'employees' && path[2] === 'profile') return json(await devices.employeeProfile(seg(path[1])));
    if (path.length === 2 && path[0] === 'employees') return json(await devices.employeeProfile(seg(path[1])));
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
    if (path.length === 1 && path[0] === 'assets') return json(await devices.registerAsset(body), 201);
    if (path.length === 3 && path[0] === 'assets' && path[2] === 'retire') return json(await devices.retireAsset(seg(path[1]), { note: body.note, actor }));
    if (path.length === 1 && path[0] === 'tickets') return json(await devices.createTicket({ ...body, actor }), 201);
    if (path.length === 3 && path[0] === 'tickets') {
      const ref = seg(path[1]);
      const action = seg(path[2]).toLowerCase();
      if (action === 'check') return json(await devices.checkTicket(ref, { actor }));
      if (action === 'approve') return json(await devices.approveTicket(ref, { note: body.note, actor }));
      if (action === 'assign') return json(await devices.assignAssets(ref, { assetCodes: body.assetCodes, actor }));
      if (action === 'provision') return json(await devices.provisionTicket(ref, { actor }));
      if (action === 'close') return json(await devices.closeTicket(ref, { note: body.note, actor }));
      if (action === 'cancel') return json(await devices.cancelTicket(ref, { reason: body.reason, actor }));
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
    if (path.length === 2 && path[0] === 'assets') {
      const { actor: _actor, ...patch } = body;
      return json(await devices.updateAsset(seg(path[1]), patch));
    }
    if (path.length === 2 && path[0] === 'tickets') {
      return json(await devices.getTicket(seg(path[1])));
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
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 2 && path[0] === 'assets') return json(await devices.deleteAsset(seg(path[1])));
    if (path.length === 2 && path[0] === 'tickets') {
      return json(await devices.cancelTicket(seg(path[1]), { reason: q.get('reason') ?? body.reason, actor }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'devices', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'devices', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'devices', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'devices', () => handleDELETE(req, ctx));
}
