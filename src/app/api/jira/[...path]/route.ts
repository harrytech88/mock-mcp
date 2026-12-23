import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as jira from '@/lib/services/jira';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'projects') return json(await jira.listProjects());
    if (path.length === 2 && path[0] === 'projects') return json(await jira.getProject(path[1]));
    if (path.length === 1 && path[0] === 'sprints') return json(await jira.listSprints(q.get('project') ?? undefined));
    if (path.length === 1 && path[0] === 'issues') {
      return json(await jira.searchIssues({
        project: q.get('project') ?? undefined,
        status: q.get('status') ?? undefined,
        assignee: q.get('assignee') ?? undefined,
        reporter: q.get('reporter') ?? undefined,
        type: q.get('type') ?? undefined,
        priority: q.get('priority') ?? undefined,
        label: q.get('label') ?? undefined,
        sprintId: num(q.get('sprintId')),
        q: q.get('q') ?? undefined,
        orderBy: q.get('orderBy') ?? undefined,
        limit: num(q.get('limit')), offset: num(q.get('offset')),
      }));
    }
    if (path.length === 2 && path[0] === 'issues') return json(await jira.getIssue(path[1]));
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
    if (path.length === 1 && path[0] === 'projects') return json(await jira.createProject({ ...body, leadEmail: body.leadEmail || actor }), 201);
    if (path.length === 1 && path[0] === 'issues') return json(await jira.createIssue({ ...body, reporterEmail: body.reporterEmail || actor, actor }), 201);
    if (path.length === 3 && path[0] === 'issues' && path[2] === 'comments') return json(await jira.addComment(path[1], body.body, body.author || actor), 201);
    if (path.length === 3 && path[0] === 'issues' && path[2] === 'transitions') return json(await jira.transitionIssue(path[1], body.status, body.actor || actor, body.resolution));
    if (path.length === 3 && path[0] === 'issues' && path[2] === 'assign') return json(await jira.assignIssue(path[1], body.assigneeEmail ?? null, body.actor || actor));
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
    if (path.length === 2 && path[0] === 'issues') {
      return json(await jira.updateIssue(path[1], { ...body, actor: body.actor || actor }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (path.length === 2 && path[0] === 'issues') return json(await jira.deleteIssue(path[1]));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'jira', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'jira', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'jira', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'jira', () => handleDELETE(req, ctx));
}
