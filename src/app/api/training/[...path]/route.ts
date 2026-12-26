import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as training from '@/lib/services/training';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };
const seg = (s: string) => decodeURIComponent(s);

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await training.summary());
    if (path.length === 1 && path[0] === 'courses') {
      return json(await training.listCourses({ audience: q.get('audience') ?? undefined, status: q.get('status') ?? undefined, q: q.get('q') ?? undefined, limit: num(q.get('limit')) }));
    }
    if (path.length === 2 && path[0] === 'courses') return json(await training.getCourse(seg(path[1])));
    if (path.length === 3 && path[0] === 'courses' && path[2] === 'exams') return json(await training.listExams(seg(path[1])));
    if (path.length === 1 && path[0] === 'classes') {
      return json(await training.listClasses({
        course: q.get('course') ?? undefined, status: q.get('status') ?? undefined, trainer: q.get('trainer') ?? undefined,
        trainee: q.get('trainee') ?? undefined, q: q.get('q') ?? undefined, limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'classes') return json(await training.getClass(Number(path[1])));
    if (path.length === 3 && path[0] === 'classes' && path[2] === 'progress') return json(await training.getClassProgress(Number(path[1])));
    if (path.length === 1 && path[0] === 'results') {
      return json(await training.listExamResults({
        examId: num(q.get('examId')), classId: num(q.get('classId')), trainee: q.get('trainee') ?? undefined,
        course: q.get('course') ?? undefined, limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'transcripts') return json(await training.getTranscript(seg(path[1])));
    if (path.length === 1 && path[0] === 'trainers') return json(await training.listTrainers({ role: q.get('role') ?? undefined, q: q.get('q') ?? undefined }));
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
    if (path.length === 1 && path[0] === 'courses') return json(await training.createCourse({ ...body, actor }), 201);
    if (path.length === 3 && path[0] === 'courses' && path[2] === 'exams') {
      const { course: _ignored, ...rest } = body;
      return json(await training.createExam(seg(path[1]), { ...rest, actor }), 201);
    }
    if (path.length === 1 && path[0] === 'classes') return json(await training.createClass({ ...body, actor }), 201);
    if (path.length === 3 && path[0] === 'classes' && path[2] === 'trainees') return json(await training.addTrainee(Number(path[1]), { email: body.email, traineeType: body.traineeType, actor }), 201);
    if (path.length === 1 && path[0] === 'results') return json(await training.recordExamResult({ ...body, actor }), 201);
    if (path.length === 1 && path[0] === 'trainers') return json(await training.upsertTrainer({ ...body, actor }), 201);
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
    if (path.length === 2 && path[0] === 'courses') return json(await training.updateCourse(seg(path[1]), { ...body, actor }));
    if (path.length === 2 && path[0] === 'exams') return json(await training.updateExam(Number(path[1]), body));
    if (path.length === 2 && path[0] === 'classes') return json(await training.updateClass(Number(path[1]), { ...body, actor }));
    if (path.length === 2 && path[0] === 'trainers') return json(await training.upsertTrainer({ ...body, email: seg(path[1]), actor }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (path.length === 2 && path[0] === 'courses') return json(await training.deleteCourse(seg(path[1])));
    if (path.length === 2 && path[0] === 'exams') return json(await training.deleteExam(Number(path[1])));
    if (path.length === 2 && path[0] === 'classes') return json(await training.deleteClass(Number(path[1])));
    if (path.length === 4 && path[0] === 'classes' && path[2] === 'trainees') return json(await training.removeTrainee(Number(path[1]), seg(path[3])));
    if (path.length === 2 && path[0] === 'trainers') return json(await training.deleteTrainer(seg(path[1])));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'training', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'training', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'training', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'training', () => handleDELETE(req, ctx));
}
