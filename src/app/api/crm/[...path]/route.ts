import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as crm from '@/lib/services/crm';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await crm.pipelineSummary());
    if (path.length === 1 && path[0] === 'accounts') return json(await crm.listAccounts({ q: q.get('q') ?? undefined, industry: q.get('industry') ?? undefined, limit: num(q.get('limit')) }));
    if (path.length === 2 && path[0] === 'accounts') return json(await crm.getAccount(Number(path[1])));
    if (path.length === 1 && path[0] === 'contacts') return json(await crm.listContacts({ accountId: num(q.get('accountId')), q: q.get('q') ?? undefined, limit: num(q.get('limit')) }));
    if (path.length === 1 && path[0] === 'leads') return json(await crm.listLeads({ status: q.get('status') ?? undefined, q: q.get('q') ?? undefined, owner: q.get('owner') ?? undefined, limit: num(q.get('limit')) }));
    if (path.length === 1 && path[0] === 'opportunities') {
      return json(await crm.listOpportunities({ stage: q.get('stage') ?? undefined, accountId: num(q.get('accountId')), owner: q.get('owner') ?? undefined, q: q.get('q') ?? undefined, openOnly: q.get('openOnly') === '1' || q.get('openOnly') === 'true' || undefined, limit: num(q.get('limit')) }));
    }
    if (path.length === 1 && path[0] === 'activities') {
      return json(await crm.listActivities({ status: q.get('status') ?? undefined, owner: q.get('owner') ?? undefined, relatedToType: q.get('relatedToType') ?? undefined, relatedToId: num(q.get('relatedToId')), limit: num(q.get('limit')) }));
    }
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
    if (path.length === 1 && path[0] === 'accounts') return json(await crm.createAccount({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'contacts') return json(await crm.createContact({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'leads') return json(await crm.createLead({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'opportunities') return json(await crm.createOpportunity({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'activities') return json(await crm.createActivity({ ...body, ownerEmail: body.ownerEmail || actor }), 201);
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePATCH(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    if (path.length === 2 && path[0] === 'leads') return json(await crm.updateLead(Number(path[1]), body));
    if (path.length === 2 && path[0] === 'opportunities') return json(await crm.updateOpportunity(Number(path[1]), body));
    if (path.length === 2 && path[0] === 'activities') return json(await crm.updateActivity(Number(path[1]), body));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'crm', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'crm', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'crm', () => handlePATCH(req, ctx));
}
