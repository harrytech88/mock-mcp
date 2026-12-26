import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap, getUser } from './directory';

export const AUDIENCES = ['fresher', 'ojt', 'employee'] as const;
export const COURSE_STATUSES = ['active', 'draft', 'archived'] as const;
export const EXAM_KINDS = ['quiz', 'midterm', 'practical', 'final'] as const;
export const CLASS_STATUSES = ['planned', 'ongoing', 'completed', 'cancelled'] as const;
export const CLASS_MODES = ['onsite', 'online', 'hybrid'] as const;
export const TRAINER_ROLES = ['master_trainer', 'trainer_officer'] as const;
export const ENROLLMENT_STATUSES = ['enrolled', 'in_progress', 'completed', 'dropped'] as const;

const LIKE = isSqlite() ? 'LIKE' : 'ILIKE';

function checkEnum<T extends string>(value: string, allowed: readonly T[], label: string): T {
  const match = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new AppError(`Invalid ${label} "${value}". Valid values: ${allowed.join(', ')}`, 400);
  return match;
}

function checkDate(v: string | undefined | null, label: string): string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) badRequest(`${label} must be a date in YYYY-MM-DD format`);
  const d = new Date(`${v}T00:00:00Z`);
  if (isNaN(d.getTime())) badRequest(`${label} is not a valid date: ${v}`);
  return v;
}

function checkNumber(v: unknown, label: string, opts: { min?: number; max?: number; integer?: boolean } = {}): number {
  const n = Number(v);
  if (!Number.isFinite(n)) badRequest(`${label} must be a number`);
  if (opts.integer && !Number.isInteger(n)) badRequest(`${label} must be an integer`);
  if (opts.min !== undefined && n < opts.min) badRequest(`${label} must be >= ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) badRequest(`${label} must be <= ${opts.max}`);
  return n;
}

function cleanEmails(list: unknown, label: string): string[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) badRequest(`${label} must be an array of email addresses`);
  const out: string[] = [];
  for (const raw of list) {
    const email = String(raw).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) badRequest(`Invalid email in ${label}: "${raw}"`);
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

/* ───────────────────────────── courses ───────────────────────────── */

export async function listCourses(opts: { audience?: string; status?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.audience) {
    params.push(checkEnum(opts.audience, AUDIENCES, 'audience'));
    where.push(`c.audience = $${params.length}`);
  }
  if (opts.status) {
    params.push(checkEnum(opts.status, COURSE_STATUSES, 'course status'));
    where.push(`c.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(c.code ${LIKE} $${params.length} OR c.title ${LIKE} $${params.length} OR c.description ${LIKE} $${params.length} OR c.category ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT c.id, c.code, c.title, c.description, c.audience, c.category, c.duration_hours AS "durationHours", c.status,
       c.created_by AS "createdBy", c.created_at AS "createdAt", c.updated_at AS "updatedAt",
       (SELECT count(*)::int FROM trn_exams e WHERE e.course_id = c.id) AS "examCount",
       (SELECT count(*)::int FROM trn_exams e WHERE e.course_id = c.id AND e.kind = 'final') AS "finalExamCount",
       (SELECT coalesce(sum(e.weight), 0)::float8 FROM trn_exams e WHERE e.course_id = c.id) AS "totalWeight",
       (SELECT count(*)::int FROM trn_classes k WHERE k.course_id = c.id) AS "classCount",
       (SELECT count(*)::int FROM trn_enrollments en JOIN trn_classes k ON k.id = en.class_id WHERE k.course_id = c.id) AS "traineeCount",
       (SELECT count(*)::int FROM trn_enrollments en JOIN trn_classes k ON k.id = en.class_id WHERE k.course_id = c.id AND en.status = 'completed') AS "completedCount"
     FROM trn_courses c
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE c.audience WHEN 'fresher' THEN 0 WHEN 'ojt' THEN 1 ELSE 2 END, c.code
     LIMIT $${params.length}`,
    params,
  );
  return rows;
}

async function resolveCourse(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('course is required (course id or code)');
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT * FROM trn_courses WHERE id = $1`, [Number(s)])
    : await one<any>(`SELECT * FROM trn_courses WHERE upper(code) = upper($1)`, [s]);
  if (!row) notFound(`Course "${s}"`);
  return row;
}

const EXAM_COLS = `e.id, e.course_id AS "courseId", e.title, e.kind, e.sequence_no AS "sequenceNo", e.weight,
  e.max_score AS "maxScore", e.pass_score AS "passScore", e.duration_minutes AS "durationMinutes", e.instructions,
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;

function shapeExam(row: any) {
  return {
    ...row,
    weight: Number(row.weight),
    maxScore: Number(row.maxScore),
    passScore: Number(row.passScore),
    durationMinutes: Number(row.durationMinutes),
    isFinal: row.kind === 'final',
  };
}

export async function listExams(courseRef: string | number) {
  const course = await resolveCourse(courseRef);
  const rows = await query<any>(
    `SELECT ${EXAM_COLS},
       (SELECT count(*)::int FROM trn_exam_results r WHERE r.exam_id = e.id) AS "resultCount",
       (SELECT count(*)::int FROM trn_exam_results r WHERE r.exam_id = e.id AND r.result = 'passed') AS "passCount",
       (SELECT round(avg(r.score), 1)::float8 FROM trn_exam_results r WHERE r.exam_id = e.id AND r.score IS NOT NULL) AS "avgScore"
     FROM trn_exams e WHERE e.course_id = $1 ORDER BY e.sequence_no, e.id`,
    [course.id],
  );
  return rows.map(shapeExam);
}

async function getExamRow(examId: number) {
  const row = await one<any>(`SELECT ${EXAM_COLS} FROM trn_exams e WHERE e.id = $1`, [examId]);
  if (!row) notFound(`Exam ${examId}`);
  return shapeExam(row);
}

export async function getCourse(ref: string | number) {
  const course = await resolveCourse(ref);
  const exams = await listExams(course.id);
  const classes = await query<any>(
    `SELECT k.id, k.code, k.name, k.status, k.start_date AS "startDate", k.end_date AS "endDate", k.mode, k.max_seats AS "maxSeats",
       k.master_trainer_email AS "masterTrainerEmail", k.trainer_officer_email AS "trainerOfficerEmail",
       (SELECT count(*)::int FROM trn_enrollments en WHERE en.class_id = k.id) AS "traineeCount",
       (SELECT count(*)::int FROM trn_enrollments en WHERE en.class_id = k.id AND en.status = 'completed') AS "completedCount"
     FROM trn_classes k WHERE k.course_id = $1 ORDER BY k.start_date DESC, k.id DESC`,
    [course.id],
  );
  const people = await userMap(classes.flatMap((c) => [c.masterTrainerEmail, c.trainerOfficerEmail]));
  const creator = course.created_by ? await getUser(course.created_by) : null;
  return {
    id: course.id,
    code: course.code,
    title: course.title,
    description: course.description,
    audience: course.audience,
    category: course.category,
    durationHours: Number(course.duration_hours),
    status: course.status,
    createdBy: course.created_by,
    createdByName: creator?.name || course.created_by,
    createdAt: course.created_at,
    updatedAt: course.updated_at,
    exams,
    totalWeight: exams.reduce((s, e) => s + Number(e.weight), 0),
    classes: classes.map((c) => ({
      ...c,
      maxSeats: Number(c.maxSeats),
      masterTrainerName: people[c.masterTrainerEmail]?.name || c.masterTrainerEmail,
      trainerOfficerName: people[c.trainerOfficerEmail]?.name || c.trainerOfficerEmail,
    })),
  };
}

export async function createCourse(input: {
  code: string;
  title: string;
  description?: string;
  audience?: string;
  category?: string;
  durationHours?: number;
  status?: string;
  actor?: string;
}) {
  const code = (input.code || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9-]{1,19}$/.test(code)) badRequest('Course code must be 2-20 uppercase letters/digits/hyphens, starting with a letter (e.g. "FR-101")');
  if (!input.title || !input.title.trim()) badRequest('title is required');
  const audience = input.audience ? checkEnum(input.audience, AUDIENCES, 'audience') : 'employee';
  const status = input.status ? checkEnum(input.status, COURSE_STATUSES, 'course status') : 'active';
  const durationHours = input.durationHours !== undefined ? checkNumber(input.durationHours, 'durationHours', { min: 0, max: 2000 }) : 0;
  const actor = await requireUser(input.actor);
  const dup = await one(`SELECT 1 FROM trn_courses WHERE upper(code) = upper($1)`, [code]);
  if (dup) throw new AppError(`Course code "${code}" already exists`, 409);

  const id = await tx(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO trn_courses (code, title, description, audience, category, duration_hours, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [code, input.title.trim(), input.description || '', audience, input.category || 'General', durationHours, status, actor.email],
    );
    const courseId = ins.rows[0].id;
    // Every course must have at least one exam and at least one final exam — create a default final exam.
    await client.query(
      `INSERT INTO trn_exams (course_id, title, kind, sequence_no, weight, max_score, pass_score, duration_minutes, instructions)
       VALUES ($1,'Final Exam','final',1,100,100,70,60,'Course final exam. Passing this exam is required to complete the course.')`,
      [courseId],
    );
    return courseId;
  });
  return getCourse(id);
}

export async function updateCourse(ref: string | number, patch: {
  title?: string;
  description?: string;
  audience?: string;
  category?: string;
  durationHours?: number;
  status?: string;
  actor?: string;
}) {
  const course = await resolveCourse(ref);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.title !== undefined) {
    if (!patch.title.trim()) badRequest('title cannot be empty');
    set('title', patch.title.trim());
  }
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.audience !== undefined) {
    const audience = checkEnum(patch.audience, AUDIENCES, 'audience');
    if (audience !== course.audience) {
      const cls = await one<{ count: number }>(`SELECT count(*)::int AS count FROM trn_classes WHERE course_id = $1`, [course.id]);
      if (cls && cls.count > 0) {
        throw new AppError(`Cannot change audience of "${course.code}": ${cls.count} class(es) already exist for audience "${course.audience}". Create a new course instead.`, 409);
      }
      set('audience', audience);
    }
  }
  if (patch.category !== undefined) set('category', patch.category);
  if (patch.durationHours !== undefined) set('duration_hours', checkNumber(patch.durationHours, 'durationHours', { min: 0, max: 2000 }));
  if (patch.status !== undefined) set('status', checkEnum(patch.status, COURSE_STATUSES, 'course status'));
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(course.id);
    await query(`UPDATE trn_courses SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  return getCourse(course.id);
}

export async function deleteCourse(ref: string | number) {
  const course = await resolveCourse(ref);
  const cls = await one<{ count: number }>(`SELECT count(*)::int AS count FROM trn_classes WHERE course_id = $1`, [course.id]);
  if (cls && cls.count > 0) {
    throw new AppError(`Cannot delete course "${course.code}": ${cls.count} class(es) exist. Delete the classes first or archive the course (status="archived").`, 409);
  }
  await query(`DELETE FROM trn_courses WHERE id = $1`, [course.id]);
  return { deleted: true, id: course.id, code: course.code };
}

/* ───────────────────────────── exams ───────────────────────────── */

export async function createExam(courseRef: string | number, input: {
  title: string;
  kind?: string;
  weight?: number;
  maxScore?: number;
  passScore?: number;
  durationMinutes?: number;
  instructions?: string;
  actor?: string;
}) {
  const course = await resolveCourse(courseRef);
  if (!input.title || !input.title.trim()) badRequest('title is required');
  const kind = input.kind ? checkEnum(input.kind, EXAM_KINDS, 'exam kind') : 'quiz';
  const weight = input.weight !== undefined ? checkNumber(input.weight, 'weight', { min: 0, max: 100 }) : 0;
  const maxScore = input.maxScore !== undefined ? checkNumber(input.maxScore, 'maxScore', { min: 1, max: 1000 }) : 100;
  const passScore = input.passScore !== undefined ? checkNumber(input.passScore, 'passScore', { min: 0, max: 1000 }) : Math.min(70, maxScore);
  if (passScore > maxScore) badRequest(`passScore (${passScore}) cannot be greater than maxScore (${maxScore})`);
  const durationMinutes = input.durationMinutes !== undefined ? checkNumber(input.durationMinutes, 'durationMinutes', { min: 1, max: 600, integer: true }) : 60;
  const seqRow = await one<{ next: number }>(`SELECT coalesce(max(sequence_no), 0) + 1 AS next FROM trn_exams WHERE course_id = $1`, [course.id]);
  const row = await one<any>(
    `INSERT INTO trn_exams (course_id, title, kind, sequence_no, weight, max_score, pass_score, duration_minutes, instructions)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${EXAM_COLS.replace(/e\./g, '')}`,
    [course.id, input.title.trim(), kind, seqRow?.next ?? 1, weight, maxScore, passScore, durationMinutes, input.instructions || ''],
  );
  await query(`UPDATE trn_courses SET updated_at = now() WHERE id = $1`, [course.id]);
  return shapeExam(row);
}

export async function updateExam(examId: number, patch: {
  title?: string;
  kind?: string;
  weight?: number;
  maxScore?: number;
  passScore?: number;
  durationMinutes?: number;
  instructions?: string;
}) {
  const exam = await getExamRow(examId);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.title !== undefined) {
    if (!patch.title.trim()) badRequest('title cannot be empty');
    set('title', patch.title.trim());
  }
  if (patch.kind !== undefined) {
    const kind = checkEnum(patch.kind, EXAM_KINDS, 'exam kind');
    if (exam.kind === 'final' && kind !== 'final') {
      const finals = await one<{ count: number }>(`SELECT count(*)::int AS count FROM trn_exams WHERE course_id = $1 AND kind = 'final'`, [exam.courseId]);
      if ((finals?.count ?? 0) <= 1) {
        throw new AppError(`"${exam.title}" is the only final exam of this course. A course must always have at least one final exam — add another final exam first or change its kind after that.`, 409);
      }
    }
    set('kind', kind);
  }
  const maxScore = patch.maxScore !== undefined ? checkNumber(patch.maxScore, 'maxScore', { min: 1, max: 1000 }) : exam.maxScore;
  const passScore = patch.passScore !== undefined ? checkNumber(patch.passScore, 'passScore', { min: 0, max: 1000 }) : exam.passScore;
  if (passScore > maxScore) badRequest(`passScore (${passScore}) cannot be greater than maxScore (${maxScore})`);
  if (patch.maxScore !== undefined) set('max_score', maxScore);
  if (patch.passScore !== undefined) set('pass_score', passScore);
  if (patch.weight !== undefined) set('weight', checkNumber(patch.weight, 'weight', { min: 0, max: 100 }));
  if (patch.durationMinutes !== undefined) set('duration_minutes', checkNumber(patch.durationMinutes, 'durationMinutes', { min: 1, max: 600, integer: true }));
  if (patch.instructions !== undefined) set('instructions', patch.instructions);
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(exam.id);
    await query(`UPDATE trn_exams SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    await query(`UPDATE trn_courses SET updated_at = now() WHERE id = $1`, [exam.courseId]);
  }
  return getExamRow(exam.id);
}

export async function deleteExam(examId: number) {
  const exam = await getExamRow(examId);
  const counts = await one<{ total: number; finals: number }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE kind = 'final')::int AS finals FROM trn_exams WHERE course_id = $1`,
    [exam.courseId],
  );
  if ((counts?.total ?? 0) <= 1) throw new AppError('Cannot delete this exam: a course must have at least one exam.', 409);
  if (exam.kind === 'final' && (counts?.finals ?? 0) <= 1) {
    throw new AppError(`Cannot delete "${exam.title}": every course must have at least one final exam. Create another final exam first.`, 409);
  }
  await query(`DELETE FROM trn_exams WHERE id = $1`, [exam.id]);
  return { deleted: true, id: exam.id, title: exam.title, courseId: exam.courseId };
}

/* ───────────────────────────── trainers ───────────────────────────── */

const TRAINER_COLS = `t.email, t.trainer_role AS "trainerRole", t.specialization, t.years_experience AS "yearsExperience", t.bio,
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

async function shapeTrainers(rows: any[]) {
  const people = await userMap(rows.map((r) => r.email));
  return rows.map((r) => ({
    ...r,
    yearsExperience: Number(r.yearsExperience),
    name: people[r.email]?.name || r.email,
    jobTitle: people[r.email]?.jobTitle || null,
    department: people[r.email]?.department || null,
    avatarColor: people[r.email]?.avatarColor || null,
  }));
}

export async function listTrainers(opts: { role?: string; q?: string } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.role) {
    params.push(checkEnum(opts.role, TRAINER_ROLES, 'trainerRole'));
    where.push(`t.trainer_role = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(t.email ${LIKE} $${params.length} OR t.specialization ${LIKE} $${params.length})`);
  }
  const rows = await query<any>(
    `SELECT ${TRAINER_COLS},
       (SELECT count(*)::int FROM trn_classes k WHERE k.master_trainer_email = t.email) AS "classesAsMaster",
       (SELECT count(*)::int FROM trn_classes k WHERE k.trainer_officer_email = t.email) AS "classesAsOfficer"
     FROM trn_trainers t ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE t.trainer_role WHEN 'master_trainer' THEN 0 ELSE 1 END, t.email`,
    params,
  );
  return shapeTrainers(rows);
}

async function getTrainerRow(email: string) {
  const row = await one<any>(`SELECT ${TRAINER_COLS} FROM trn_trainers t WHERE lower(t.email) = lower($1)`, [email]);
  return row;
}

export async function upsertTrainer(input: { email: string; trainerRole: string; specialization?: string; yearsExperience?: number; bio?: string; actor?: string }) {
  if (!input.email) badRequest('email is required');
  const user = await requireUser(input.email);
  const role = checkEnum(input.trainerRole, TRAINER_ROLES, 'trainerRole');
  const years = input.yearsExperience !== undefined ? checkNumber(input.yearsExperience, 'yearsExperience', { min: 0, max: 60, integer: true }) : 0;
  const existing = await getTrainerRow(user.email);
  if (existing && existing.trainerRole !== role) {
    const wrong = await one<{ count: number }>(
      `SELECT count(*)::int AS count FROM trn_classes WHERE ${existing.trainerRole === 'master_trainer' ? 'master_trainer_email' : 'trainer_officer_email'} = $1 AND ${role === 'master_trainer' ? 'master_trainer_email' : 'trainer_officer_email'} <> $1`,
      [user.email],
    );
    if (existing.trainerRole === 'master_trainer' && role === 'trainer_officer' && (wrong?.count ?? 0) > 0) {
      throw new AppError(`${user.email} is assigned as Master Trainer in ${wrong!.count} class(es). Reassign those classes before changing the role to trainer_officer.`, 409);
    }
    if (existing.trainerRole === 'trainer_officer' && role === 'master_trainer' && (wrong?.count ?? 0) > 0) {
      throw new AppError(`${user.email} is assigned as Trainer Officer in ${wrong!.count} class(es). Reassign those classes before changing the role to master_trainer.`, 409);
    }
  }
  if (input.actor) await requireUser(input.actor);
  await query(
    `INSERT INTO trn_trainers (email, trainer_role, specialization, years_experience, bio)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (email) DO UPDATE SET trainer_role = EXCLUDED.trainer_role, specialization = EXCLUDED.specialization,
       years_experience = EXCLUDED.years_experience, bio = EXCLUDED.bio, updated_at = now()`,
    [user.email, role, input.specialization ?? existing?.specialization ?? '', years, input.bio ?? existing?.bio ?? ''],
  );
  const row = await getTrainerRow(user.email);
  const [shaped] = await shapeTrainers([row]);
  return shaped;
}

export async function deleteTrainer(email: string) {
  const existing = await getTrainerRow(email);
  if (!existing) notFound(`Trainer "${email}"`);
  const used = await one<{ count: number }>(`SELECT count(*)::int AS count FROM trn_classes WHERE master_trainer_email = $1 OR trainer_officer_email = $1`, [existing.email]);
  if ((used?.count ?? 0) > 0) throw new AppError(`Cannot remove trainer ${existing.email}: assigned to ${used!.count} class(es). Reassign those classes first.`, 409);
  await query(`DELETE FROM trn_trainers WHERE email = $1`, [existing.email]);
  return { deleted: true, email: existing.email };
}

async function resolveTrainerForRole(email: string, role: 'master_trainer' | 'trainer_officer', label: string) {
  if (!email) badRequest(`${label} is required`);
  const user = await requireUser(email);
  const trainer = await getTrainerRow(user.email);
  if (!trainer) {
    throw new AppError(`${user.email} is not registered as a trainer. Register them first with trainerRole "${role}".`, 400);
  }
  if (trainer.trainerRole !== role) {
    throw new AppError(`${user.email} is registered as "${trainer.trainerRole}", but this class needs a "${role}" for ${label}.`, 400);
  }
  return { email: user.email, name: user.name, specialization: trainer.specialization };
}

/* ───────────────────────────── classes ───────────────────────────── */

const CLASS_COLS = `k.id, k.code, k.name, k.course_id AS "courseId", k.status, k.start_date AS "startDate", k.end_date AS "endDate",
  k.mode, k.location, k.max_seats AS "maxSeats", k.master_trainer_email AS "masterTrainerEmail",
  k.trainer_officer_email AS "trainerOfficerEmail", k.created_by AS "createdBy", k.created_at AS "createdAt", k.updated_at AS "updatedAt"`;

export async function listClasses(opts: { course?: string | number; status?: string; trainer?: string; trainee?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.course) {
    const course = await resolveCourse(opts.course);
    params.push(course.id);
    where.push(`k.course_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(checkEnum(opts.status, CLASS_STATUSES, 'class status'));
    where.push(`k.status = $${params.length}`);
  }
  if (opts.trainer) {
    params.push(opts.trainer);
    where.push(`(lower(k.master_trainer_email) = lower($${params.length}) OR lower(k.trainer_officer_email) = lower($${params.length}))`);
  }
  if (opts.trainee) {
    params.push(opts.trainee);
    where.push(`EXISTS (SELECT 1 FROM trn_enrollments en WHERE en.class_id = k.id AND lower(en.trainee_email) = lower($${params.length}))`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(k.code ${LIKE} $${params.length} OR k.name ${LIKE} $${params.length} OR c.title ${LIKE} $${params.length} OR c.code ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT ${CLASS_COLS}, c.code AS "courseCode", c.title AS "courseTitle", c.audience AS "courseAudience", c.category AS "courseCategory",
       (SELECT count(*)::int FROM trn_enrollments en WHERE en.class_id = k.id) AS "traineeCount",
       (SELECT count(*)::int FROM trn_enrollments en WHERE en.class_id = k.id AND en.status = 'completed') AS "completedCount",
       (SELECT count(*)::int FROM trn_exams e WHERE e.course_id = k.course_id) AS "examCount"
     FROM trn_classes k JOIN trn_courses c ON c.id = k.course_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY k.start_date DESC, k.id DESC LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.flatMap((r) => [r.masterTrainerEmail, r.trainerOfficerEmail]));
  return rows.map((r) => ({
    ...r,
    maxSeats: Number(r.maxSeats),
    masterTrainerName: people[r.masterTrainerEmail]?.name || r.masterTrainerEmail,
    trainerOfficerName: people[r.trainerOfficerEmail]?.name || r.trainerOfficerEmail,
  }));
}

async function getClassRow(classId: number) {
  const row = await one<any>(
    `SELECT ${CLASS_COLS}, c.code AS "courseCode", c.title AS "courseTitle", c.audience AS "courseAudience", c.category AS "courseCategory", c.duration_hours AS "courseDurationHours"
     FROM trn_classes k JOIN trn_courses c ON c.id = k.course_id WHERE k.id = $1`,
    [classId],
  );
  if (!row) notFound(`Class ${classId}`);
  return row;
}

interface ProgressExam {
  examId: number;
  title: string;
  kind: string;
  weight: number;
  maxScore: number;
  passScore: number;
  bestScore: number | null;
  attempts: number;
  passed: boolean;
  lastResult: string | null;
}

function buildProgress(exams: any[], results: any[]) {
  const perExam: ProgressExam[] = exams.map((e) => {
    const mine = results.filter((r) => r.examId === e.id);
    const scored = mine.filter((r) => r.score !== null && r.score !== undefined);
    const bestScore = scored.length ? Math.max(...scored.map((r) => Number(r.score))) : null;
    const passed = mine.some((r) => r.result === 'passed');
    return {
      examId: e.id,
      title: e.title,
      kind: e.kind,
      weight: Number(e.weight),
      maxScore: Number(e.maxScore),
      passScore: Number(e.passScore),
      bestScore,
      attempts: mine.length,
      passed,
      lastResult: mine.length ? mine[mine.length - 1].result : null,
    };
  });
  const totalExams = perExam.length;
  const passedExams = perExam.filter((e) => e.passed).length;
  const weightedScore = perExam.reduce((sum, e) => sum + (e.bestScore !== null ? (e.bestScore / e.maxScore) * Number(e.weight) : 0), 0);
  return {
    exams: perExam,
    passedExams,
    totalExams,
    weightedScore: Math.round(weightedScore * 10) / 10,
    completionStatus: totalExams > 0 && passedExams === totalExams ? 'completed' : 'in_progress',
  };
}

async function computeClassDetail(classId: number) {
  const cls = await getClassRow(classId);
  const exams = await listExams(cls.courseId);
  const resultRows = await query<any>(
    `SELECT r.id, r.exam_id AS "examId", r.class_id AS "classId", r.trainee_email AS "traineeEmail", r.attempt_no AS "attemptNo",
       r.score, r.result, r.graded_by AS "gradedBy", r.note, r.recorded_at AS "recordedAt"
     FROM trn_exam_results r WHERE r.class_id = $1 ORDER BY r.recorded_at ASC, r.id ASC`,
    [classId],
  );
  const shapedResults = resultRows.map((r) => ({ ...r, score: r.score === null || r.score === undefined ? null : Number(r.score), attemptNo: Number(r.attemptNo) }));
  const enrollRows = await query<any>(
    `SELECT en.id, en.class_id AS "classId", en.trainee_email AS "traineeEmail", en.trainee_type AS "traineeType", en.status,
       en.enrolled_at AS "enrolledAt", en.completed_at AS "completedAt", en.certificate_no AS "certificateNo"
     FROM trn_enrollments en WHERE en.class_id = $1 ORDER BY en.enrolled_at ASC, en.id ASC`,
    [classId],
  );
  const people = await userMap([...enrollRows.map((e) => e.traineeEmail), cls.masterTrainerEmail, cls.trainerOfficerEmail]);
  const trainees = enrollRows.map((en) => {
    const results = shapedResults.filter((r) => r.traineeEmail.toLowerCase() === en.traineeEmail.toLowerCase());
    return {
      enrollmentId: en.id,
      email: en.traineeEmail,
      name: people[en.traineeEmail]?.name || en.traineeEmail,
      jobTitle: people[en.traineeEmail]?.jobTitle || null,
      department: people[en.traineeEmail]?.department || null,
      avatarColor: people[en.traineeEmail]?.avatarColor || null,
      traineeType: en.traineeType,
      status: en.status,
      enrolledAt: en.enrolledAt,
      completedAt: en.completedAt,
      certificateNo: en.certificateNo,
      progress: buildProgress(exams, results),
      results,
    };
  });
  const completed = trainees.filter((t) => t.status === 'completed').length;
  const scored = shapedResults.filter((r) => r.score !== null);
  return {
    id: cls.id,
    code: cls.code,
    name: cls.name,
    status: cls.status,
    startDate: cls.startDate,
    endDate: cls.endDate,
    mode: cls.mode,
    location: cls.location,
    maxSeats: Number(cls.maxSeats),
    createdBy: cls.createdBy,
    createdAt: cls.createdAt,
    updatedAt: cls.updatedAt,
    course: { id: cls.courseId, code: cls.courseCode, title: cls.courseTitle, audience: cls.courseAudience, category: cls.courseCategory, durationHours: Number(cls.courseDurationHours) },
    masterTrainer: {
      email: cls.masterTrainerEmail,
      name: people[cls.masterTrainerEmail]?.name || cls.masterTrainerEmail,
      jobTitle: people[cls.masterTrainerEmail]?.jobTitle || null,
      role: 'master_trainer',
    },
    trainerOfficer: {
      email: cls.trainerOfficerEmail,
      name: people[cls.trainerOfficerEmail]?.name || cls.trainerOfficerEmail,
      jobTitle: people[cls.trainerOfficerEmail]?.jobTitle || null,
      role: 'trainer_officer',
    },
    exams,
    trainees,
    stats: {
      traineeCount: trainees.length,
      completedCount: completed,
      completionRate: trainees.length ? Math.round((completed / trainees.length) * 1000) / 10 : 0,
      seatsLeft: Math.max(0, Number(cls.maxSeats) - trainees.length),
      resultsCount: shapedResults.length,
      avgScore: scored.length ? Math.round((scored.reduce((s, r) => s + Number(r.score), 0) / scored.length) * 10) / 10 : null,
    },
  };
}

export async function getClass(classId: number) {
  return computeClassDetail(classId);
}

export async function createClass(input: {
  course: string | number;
  code: string;
  name?: string;
  status?: string;
  startDate: string;
  endDate: string;
  mode?: string;
  location?: string;
  maxSeats?: number;
  masterTrainer: string;
  trainerOfficer: string;
  actor?: string;
}) {
  const course = await resolveCourse(input.course);
  const code = (input.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(code)) badRequest('Class code must be 3-40 uppercase letters/digits/hyphens, e.g. "FR-101-2027-01"');
  const startDate = checkDate(input.startDate, 'startDate');
  const endDate = checkDate(input.endDate, 'endDate');
  if (endDate < startDate) badRequest('endDate must be on or after startDate');
  const status = input.status ? checkEnum(input.status, CLASS_STATUSES, 'class status') : 'planned';
  const mode = input.mode ? checkEnum(input.mode, CLASS_MODES, 'mode') : 'onsite';
  const maxSeats = input.maxSeats !== undefined ? checkNumber(input.maxSeats, 'maxSeats', { min: 1, max: 500, integer: true }) : 20;
  const master = await resolveTrainerForRole(input.masterTrainer, 'master_trainer', 'masterTrainer');
  const officer = await resolveTrainerForRole(input.trainerOfficer, 'trainer_officer', 'trainerOfficer');
  if (master.email.toLowerCase() === officer.email.toLowerCase()) badRequest('masterTrainer and trainerOfficer must be two different people');
  const actor = await requireUser(input.actor);
  const dup = await one(`SELECT 1 FROM trn_classes WHERE upper(code) = upper($1)`, [code]);
  if (dup) throw new AppError(`Class code "${code}" already exists`, 409);
  const row = await one<{ id: number }>(
    `INSERT INTO trn_classes (code, name, course_id, status, start_date, end_date, mode, location, max_seats, master_trainer_email, trainer_officer_email, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [code, (input.name || `${course.title} — ${code}`).trim(), course.id, status, startDate, endDate, mode, input.location || '', maxSeats, master.email, officer.email, actor.email],
  );
  return getClass(row!.id);
}

export async function updateClass(classId: number, patch: {
  name?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  mode?: string;
  location?: string;
  maxSeats?: number;
  masterTrainer?: string;
  trainerOfficer?: string;
  actor?: string;
}) {
  const cls = await getClassRow(classId);
  const detail = await computeClassDetail(classId);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.name !== undefined) {
    if (!patch.name.trim()) badRequest('name cannot be empty');
    set('name', patch.name.trim());
  }
  if (patch.status !== undefined) set('status', checkEnum(patch.status, CLASS_STATUSES, 'class status'));
  const startDate = patch.startDate !== undefined ? checkDate(patch.startDate, 'startDate') : cls.startDate;
  const endDate = patch.endDate !== undefined ? checkDate(patch.endDate, 'endDate') : cls.endDate;
  if (endDate < startDate) badRequest('endDate must be on or after startDate');
  if (patch.startDate !== undefined) set('start_date', startDate);
  if (patch.endDate !== undefined) set('end_date', endDate);
  if (patch.mode !== undefined) set('mode', checkEnum(patch.mode, CLASS_MODES, 'mode'));
  if (patch.location !== undefined) set('location', patch.location);
  if (patch.maxSeats !== undefined) {
    const maxSeats = checkNumber(patch.maxSeats, 'maxSeats', { min: 1, max: 500, integer: true });
    if (maxSeats < detail.stats.traineeCount) throw new AppError(`maxSeats (${maxSeats}) is smaller than the current number of trainees (${detail.stats.traineeCount})`, 400);
    set('max_seats', maxSeats);
  }
  const masterEmail = patch.masterTrainer !== undefined ? (await resolveTrainerForRole(patch.masterTrainer, 'master_trainer', 'masterTrainer')).email : cls.masterTrainerEmail;
  const officerEmail = patch.trainerOfficer !== undefined ? (await resolveTrainerForRole(patch.trainerOfficer, 'trainer_officer', 'trainerOfficer')).email : cls.trainerOfficerEmail;
  if (masterEmail.toLowerCase() === officerEmail.toLowerCase()) badRequest('masterTrainer and trainerOfficer must be two different people');
  if (patch.masterTrainer !== undefined) set('master_trainer_email', masterEmail);
  if (patch.trainerOfficer !== undefined) set('trainer_officer_email', officerEmail);
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(classId);
    await query(`UPDATE trn_classes SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  return getClass(classId);
}

export async function deleteClass(classId: number) {
  const cls = await getClassRow(classId);
  await query(`DELETE FROM trn_classes WHERE id = $1`, [classId]);
  return { deleted: true, id: cls.id, code: cls.code };
}

/* ───────────────────────────── enrollments & results ───────────────────────────── */

/** Infer the trainee type from the shared employee profile (job title): "Fresher …" → fresher, "OJT …" → ojt, otherwise employee. */
export function inferTraineeType(user: { jobTitle?: string | null }): (typeof AUDIENCES)[number] {
  const t = (user.jobTitle || '').toLowerCase();
  if (t.startsWith('fresher')) return 'fresher';
  if (t.includes('ojt')) return 'ojt';
  return 'employee';
}

export async function addTrainee(classId: number, input: { email: string; traineeType?: string; actor?: string }) {
  const cls = await getClassRow(classId);
  const user = await requireUser(input.email);
  const inferred = inferTraineeType(user);
  const traineeType = input.traineeType ? checkEnum(input.traineeType, AUDIENCES, 'traineeType') : inferred;
  if (traineeType !== cls.courseAudience) {
    throw new AppError(
      `Course ${cls.courseCode} is for audience "${cls.courseAudience}", but ${user.email} (${user.jobTitle || 'employee'}) is "${traineeType}". Enroll them in a "${inferred}" course or pass traineeType explicitly if this is intentional.`,
      400,
    );
  }
  const dup = await one(`SELECT 1 FROM trn_enrollments WHERE class_id = $1 AND lower(trainee_email) = lower($2)`, [classId, user.email]);
  if (dup) throw new AppError(`${user.email} is already enrolled in class ${cls.code}`, 409);
  const count = await one<{ count: number }>(`SELECT count(*)::int AS count FROM trn_enrollments WHERE class_id = $1`, [classId]);
  if ((count?.count ?? 0) >= Number(cls.maxSeats)) {
    throw new AppError(`Class ${cls.code} is full (${cls.maxSeats} seats). Increase maxSeats or free a seat first.`, 409);
  }
  if (input.actor) await requireUser(input.actor);
  await query(`INSERT INTO trn_enrollments (class_id, trainee_email, trainee_type) VALUES ($1,$2,$3)`, [classId, user.email, traineeType]);
  return getClass(classId);
}

export async function removeTrainee(classId: number, email: string) {
  const cls = await getClassRow(classId);
  const user = await requireUser(email);
  const row = await one<{ id: number }>(`DELETE FROM trn_enrollments WHERE class_id = $1 AND lower(trainee_email) = lower($2) RETURNING id`, [classId, user.email]);
  if (!row) notFound(`Enrollment of ${user.email} in class ${cls.code}`);
  return { removed: true, classId, email: user.email };
}

function certificateNumber(courseCode: string, enrollmentId: number): string {
  const year = new Date().getFullYear();
  return `ACME-${year}-${courseCode.replace(/[^A-Z0-9]/g, '')}-${String(enrollmentId).padStart(4, '0')}`;
}

export async function recordExamResult(input: {
  examId: number;
  classId: number;
  traineeEmail: string;
  score?: number | null;
  absent?: boolean;
  attemptNo?: number;
  gradedBy?: string;
  note?: string;
  actor?: string;
}) {
  const exam = await getExamRow(input.examId);
  const cls = await getClassRow(input.classId);
  if (exam.courseId !== cls.courseId) {
    throw new AppError(`Exam "${exam.title}" (id ${exam.id}) does not belong to the course of class ${cls.code}.`, 400);
  }
  const user = await requireUser(input.traineeEmail);
  const enrollment = await one<any>(`SELECT id, trainee_email AS "traineeEmail", status, certificate_no AS "certificateNo" FROM trn_enrollments WHERE class_id = $1 AND lower(trainee_email) = lower($2)`, [cls.id, user.email]);
  if (!enrollment) throw new AppError(`${user.email} is not enrolled in class ${cls.code}. Add them as a trainee first.`, 400);
  const absent = Boolean(input.absent);
  let score: number | null = null;
  let result: 'passed' | 'failed' | 'absent';
  if (absent) {
    result = 'absent';
    if (input.score !== undefined && input.score !== null) badRequest('score cannot be provided when absent=true');
  } else {
    if (input.score === undefined || input.score === null) badRequest('score is required unless absent=true');
    score = checkNumber(input.score, 'score', { min: 0, max: exam.maxScore });
    result = score >= exam.passScore ? 'passed' : 'failed';
  }
  let attemptNo: number;
  if (input.attemptNo !== undefined && input.attemptNo !== null) {
    attemptNo = checkNumber(input.attemptNo, 'attemptNo', { min: 1, max: 20, integer: true });
    const dupAttempt = await one(`SELECT 1 FROM trn_exam_results WHERE exam_id = $1 AND class_id = $2 AND lower(trainee_email) = lower($3) AND attempt_no = $4`, [exam.id, cls.id, user.email, attemptNo]);
    if (dupAttempt) throw new AppError(`Attempt ${attemptNo} for ${user.email} on "${exam.title}" already exists in class ${cls.code}.`, 409);
  } else {
    const last = await one<{ next: number }>(`SELECT coalesce(max(attempt_no), 0) + 1 AS next FROM trn_exam_results WHERE exam_id = $1 AND class_id = $2 AND lower(trainee_email) = lower($3)`, [exam.id, cls.id, user.email]);
    attemptNo = last?.next ?? 1;
  }
  const grader = await requireUser(input.gradedBy || input.actor);
  const inserted = await one<any>(
    `INSERT INTO trn_exam_results (exam_id, class_id, trainee_email, attempt_no, score, result, graded_by, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING id, exam_id AS "examId", class_id AS "classId", trainee_email AS "traineeEmail", attempt_no AS "attemptNo", score, result, graded_by AS "gradedBy", note, recorded_at AS "recordedAt"`,
    [exam.id, cls.id, user.email, attemptNo, score, result, grader.email, input.note || ''],
  );
  // Recompute progress → mark completed + issue certificate when every exam has been passed.
  const detail = await computeClassDetail(cls.id);
  const t = detail.trainees.find((x) => x.email.toLowerCase() === user.email.toLowerCase())!;
  const nowCompleted = t.progress.completionStatus === 'completed';
  let updatedStatus = enrollment.status;
  let completedAt: string | null = t.completedAt;
  let cert: string | null = t.certificateNo;
  if (nowCompleted && enrollment.status !== 'completed') {
    cert = t.certificateNo || certificateNumber(detail.course.code, enrollment.id);
    await query(`UPDATE trn_enrollments SET status = 'completed', completed_at = now(), certificate_no = $2 WHERE id = $1`, [enrollment.id, cert]);
    updatedStatus = 'completed';
    completedAt = new Date().toISOString();
  } else if (!nowCompleted && enrollment.status === 'enrolled') {
    await query(`UPDATE trn_enrollments SET status = 'in_progress' WHERE id = $1`, [enrollment.id]);
    updatedStatus = 'in_progress';
  }
  return {
    result: { ...inserted, score: inserted.score === null || inserted.score === undefined ? null : Number(inserted.score), attemptNo: Number(inserted.attemptNo), examTitle: exam.title, courseCode: detail.course.code, classCode: detail.code },
    enrollment: { id: enrollment.id, traineeEmail: user.email, status: updatedStatus, completedAt, certificateNo: cert },
    progress: t.progress,
  };
}

export async function listExamResults(opts: { examId?: number; classId?: number; trainee?: string; course?: string | number; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.examId != null) {
    params.push(opts.examId);
    where.push(`r.exam_id = $${params.length}`);
  }
  if (opts.classId != null) {
    params.push(opts.classId);
    where.push(`r.class_id = $${params.length}`);
  }
  if (opts.trainee) {
    params.push(opts.trainee);
    where.push(`lower(r.trainee_email) = lower($${params.length})`);
  }
  if (opts.course) {
    const course = await resolveCourse(opts.course);
    params.push(course.id);
    where.push(`e.course_id = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 200, 500));
  const rows = await query<any>(
    `SELECT r.id, r.exam_id AS "examId", e.title AS "examTitle", e.kind AS "examKind", e.max_score AS "maxScore", e.pass_score AS "passScore",
       r.class_id AS "classId", k.code AS "classCode", c.code AS "courseCode", r.trainee_email AS "traineeEmail", r.attempt_no AS "attemptNo",
       r.score, r.result, r.graded_by AS "gradedBy", r.note, r.recorded_at AS "recordedAt"
     FROM trn_exam_results r JOIN trn_exams e ON e.id = r.exam_id JOIN trn_classes k ON k.id = r.class_id JOIN trn_courses c ON c.id = k.course_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY r.recorded_at DESC, r.id DESC LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.flatMap((r) => [r.traineeEmail, r.gradedBy]).filter(Boolean));
  return rows.map((r) => ({
    ...r,
    score: r.score === null || r.score === undefined ? null : Number(r.score),
    maxScore: Number(r.maxScore),
    passScore: Number(r.passScore),
    attemptNo: Number(r.attemptNo),
    traineeName: people[r.traineeEmail]?.name || r.traineeEmail,
    gradedByName: r.gradedBy ? people[r.gradedBy]?.name || r.gradedBy : null,
  }));
}

export async function getClassProgress(classId: number) {
  const detail = await computeClassDetail(classId);
  return {
    classId: detail.id,
    code: detail.code,
    name: detail.name,
    course: detail.course,
    exams: detail.exams.map((e) => ({ id: e.id, title: e.title, kind: e.kind, weight: e.weight, maxScore: e.maxScore, passScore: e.passScore, isFinal: e.isFinal })),
    stats: detail.stats,
    trainees: detail.trainees.map((t) => ({
      email: t.email,
      name: t.name,
      traineeType: t.traineeType,
      status: t.status,
      certificateNo: t.certificateNo,
      completedAt: t.completedAt,
      ...t.progress,
    })),
  };
}

export async function getTranscript(email: string) {
  const user = await requireUser(email);
  const rows = await query<any>(
    `SELECT en.id AS "enrollmentId", en.class_id AS "classId", en.trainee_type AS "traineeType", en.status, en.enrolled_at AS "enrolledAt",
       en.completed_at AS "completedAt", en.certificate_no AS "certificateNo",
       k.code AS "classCode", k.name AS "className", k.start_date AS "startDate", k.end_date AS "endDate", k.status AS "classStatus",
       c.id AS "courseId", c.code AS "courseCode", c.title AS "courseTitle", c.audience, c.category
     FROM trn_enrollments en JOIN trn_classes k ON k.id = en.class_id JOIN trn_courses c ON c.id = k.course_id
     WHERE lower(en.trainee_email) = lower($1) ORDER BY en.enrolled_at DESC, en.id DESC`,
    [user.email],
  );
  const enrollments = [];
  for (const r of rows) {
    const exams = await listExams(r.courseId);
    const resRows = await query<any>(
      `SELECT r2.id, r2.exam_id AS "examId", r2.attempt_no AS "attemptNo", r2.score, r2.result, r2.graded_by AS "gradedBy", r2.note, r2.recorded_at AS "recordedAt"
       FROM trn_exam_results r2 WHERE r2.class_id = $1 AND lower(r2.trainee_email) = lower($2) ORDER BY r2.recorded_at ASC, r2.id ASC`,
      [r.classId, user.email],
    );
    const results = resRows.map((x) => ({ ...x, attemptNo: Number(x.attemptNo), score: x.score === null || x.score === undefined ? null : Number(x.score) }));
    const progress = buildProgress(exams, results);
    enrollments.push({
      enrollmentId: r.enrollmentId,
      classId: r.classId,
      classCode: r.classCode,
      className: r.className,
      classStatus: r.classStatus,
      startDate: r.startDate,
      endDate: r.endDate,
      course: { id: r.courseId, code: r.courseCode, title: r.courseTitle, audience: r.audience, category: r.category },
      traineeType: r.traineeType,
      status: r.status,
      enrolledAt: r.enrolledAt,
      completedAt: r.completedAt,
      certificateNo: r.certificateNo,
      ...progress,
      results,
    });
  }
  const completed = enrollments.filter((e) => e.status === 'completed').length;
  return {
    user: { email: user.email, name: user.name, jobTitle: user.jobTitle, department: user.department, avatarColor: user.avatarColor },
    summary: {
      enrollments: enrollments.length,
      completed,
      inProgress: enrollments.filter((e) => e.status !== 'completed' && e.status !== 'dropped').length,
      certificates: enrollments.filter((e) => e.certificateNo).map((e) => ({ courseCode: e.course.code, courseTitle: e.course.title, certificateNo: e.certificateNo, completedAt: e.completedAt })),
    },
    enrollments,
  };
}

export async function searchCourses(opts: { q: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return [];
  return query<any>(
    `SELECT id, code, title, audience, category, status, duration_hours AS "durationHours"
     FROM trn_courses WHERE code ${LIKE} $1 OR title ${LIKE} $1 OR description ${LIKE} $1 OR category ${LIKE} $1
     ORDER BY code LIMIT $2`,
    [`%${q}%`, Math.min(opts.limit ?? 5, 25)],
  );
}

export async function summary() {
  const courses = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE audience = 'fresher')::int AS fresher,
       count(*) FILTER (WHERE audience = 'ojt')::int AS ojt,
       count(*) FILTER (WHERE audience = 'employee')::int AS employee,
       count(*) FILTER (WHERE status = 'active')::int AS active,
       count(*) FILTER (WHERE status = 'draft')::int AS draft
     FROM trn_courses`,
  );
  const exams = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE kind = 'final')::int AS finals FROM trn_exams`);
  const classes = await query<{ status: string; count: number }>(`SELECT status, count(*)::int AS count FROM trn_classes GROUP BY status`);
  const enroll = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE status = 'completed')::int AS completed,
       count(*) FILTER (WHERE status = 'in_progress')::int AS "inProgress",
       count(*) FILTER (WHERE certificate_no IS NOT NULL)::int AS certificates
     FROM trn_enrollments`,
  );
  const trainers = await query<{ role: string; count: number }>(`SELECT trainer_role AS role, count(*)::int AS count FROM trn_trainers GROUP BY trainer_role`);
  const results = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE result = 'passed')::int AS passed,
       count(*) FILTER (WHERE result = 'failed')::int AS failed,
       count(*) FILTER (WHERE result = 'absent')::int AS absent
     FROM trn_exam_results`,
  );
  const upcoming = await listClasses({ limit: 5 });
  const enrollTotal = enroll?.total ?? 0;
  const graded = (results?.passed ?? 0) + (results?.failed ?? 0);
  return {
    courses: courses || { total: 0, fresher: 0, ojt: 0, employee: 0, active: 0, draft: 0 },
    exams: exams || { total: 0, finals: 0 },
    classes: { total: classes.reduce((s, c) => s + c.count, 0), byStatus: Object.fromEntries(classes.map((c) => [c.status, c.count])) },
    enrollments: {
      total: enrollTotal,
      completed: enroll?.completed ?? 0,
      inProgress: enroll?.inProgress ?? 0,
      certificates: enroll?.certificates ?? 0,
      completionRate: enrollTotal ? Math.round(((enroll?.completed ?? 0) / enrollTotal) * 1000) / 10 : 0,
    },
    trainers: {
      total: trainers.reduce((s, t) => s + t.count, 0),
      masterTrainers: trainers.find((t) => t.role === 'master_trainer')?.count ?? 0,
      trainerOfficers: trainers.find((t) => t.role === 'trainer_officer')?.count ?? 0,
    },
    examResults: {
      total: results?.total ?? 0,
      passed: results?.passed ?? 0,
      failed: results?.failed ?? 0,
      absent: results?.absent ?? 0,
      passRate: graded ? Math.round(((results?.passed ?? 0) / graded) * 1000) / 10 : 0,
    },
    upcomingClasses: upcoming,
  };
}
