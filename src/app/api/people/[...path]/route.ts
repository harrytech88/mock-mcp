import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as people from '@/lib/services/people';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'employees') {
      return json(await people.listEmployees({ q: q.get('q') ?? undefined, department: q.get('department') ?? undefined, location: q.get('location') ?? undefined, status: q.get('status') ?? undefined, limit: num(q.get('limit')) }));
    }
    if (path.length === 2 && path[0] === 'employees') return json(await people.getEmployee(decodeURIComponent(path[1])));
    if (path.length === 1 && path[0] === 'time-off') {
      return json(await people.listTimeOff({ employee: q.get('employee') ?? undefined, status: q.get('status') ?? undefined, approver: q.get('approver') ?? undefined, limit: num(q.get('limit')) }));
    }
    if (path.length === 1 && path[0] === 'who-is-out') return json(await people.whoIsOut({ start: q.get('start') ?? undefined, end: q.get('end') ?? undefined }));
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
    if (path.length === 1 && path[0] === 'time-off') return json(await people.submitTimeOff({ ...body, employeeEmail: body.employeeEmail || actor }), 201);
    if (path.length === 3 && path[0] === 'time-off' && path[2] === 'decision') return json(await people.decideTimeOff(Number(path[1]), body.decision, body.actor || actor, body.note));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePATCH(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    if (path.length === 2 && path[0] === 'employees') return json(await people.updateEmployee(decodeURIComponent(path[1]), body));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'people', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'people', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'people', () => handlePATCH(req, ctx));
}
