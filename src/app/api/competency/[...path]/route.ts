import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as competency from '@/lib/services/competency';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };
const seg = (s: string) => decodeURIComponent(s);

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await competency.summary());
    if (path.length === 1 && path[0] === 'competencies') {
      return json(await competency.listCompetencies({ category: q.get('category') ?? undefined, jobFamily: q.get('jobFamily') ?? undefined, status: q.get('status') ?? undefined, q: q.get('q') ?? undefined }));
    }
    if (path.length === 1 && path[0] === 'assessments') {
      return json(await competency.listAssessments({
        employee: q.get('employee') ?? undefined, reviewer: q.get('reviewer') ?? undefined, period: q.get('period') ?? undefined,
        status: q.get('status') ?? undefined, department: q.get('department') ?? undefined, q: q.get('q') ?? undefined, limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'assessments') return json(await competency.getAssessment(Number(path[1])));
    if (path.length === 3 && path[0] === 'employees' && path[2] === 'profile') return json(await competency.employeeProfile(seg(path[1])));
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
    if (path.length === 1 && path[0] === 'competencies') return json(await competency.createCompetency(body), 201);
    if (path.length === 1 && path[0] === 'assessments') return json(await competency.createAssessment({ ...body, actor }), 201);
    if (path.length === 3 && path[0] === 'assessments' && path[2] === 'self') return json(await competency.submitSelfAssessment(Number(path[1]), { ratings: body.ratings, comment: body.comment, actor }));
    if (path.length === 3 && path[0] === 'assessments' && path[2] === 'manager-review') return json(await competency.submitManagerReview(Number(path[1]), { ratings: body.ratings, strengths: body.strengths, gaps: body.gaps, developmentPlan: body.developmentPlan, comment: body.comment, actor }));
    if (path.length === 3 && path[0] === 'assessments' && path[2] === 'finalize') return json(await competency.finalizeAssessment(Number(path[1]), { calibration: body.calibration, strengths: body.strengths, gaps: body.gaps, developmentPlan: body.developmentPlan, comment: body.comment, actor }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePATCH(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    if (path.length === 2 && path[0] === 'competencies') return json(await competency.updateCompetency(seg(path[1]), body));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (path.length === 2 && path[0] === 'assessments') return json(await competency.deleteAssessment(Number(path[1])));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'competency', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'competency', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'competency', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'competency', () => handleDELETE(req, ctx));
}
