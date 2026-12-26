import { query, one } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap, getUser, type User } from './directory';

export const COMPETENCY_CATEGORIES = ['technical', 'behavioral', 'leadership', 'domain'] as const;
export const JOB_FAMILIES = ['all', 'engineering', 'sales', 'people', 'finance', 'product', 'it', 'leadership'] as const;
export const COMPETENCY_STATUSES = ['active', 'archived'] as const;
export const REVIEW_TYPES = ['annual', 'mid_year', 'probation', 'ojt_review', 'quarterly'] as const;
export const ASSESSMENT_STATUSES = ['draft', 'self_submitted', 'manager_reviewed', 'finalized'] as const;
export const RATING_MIN = 1;
export const RATING_MAX = 5;

const LIKE = 'ILIKE';

function checkEnum<T extends string>(value: string, allowed: readonly T[], label: string): T {
  const match = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new AppError(`Invalid ${label} "${value}". Valid values: ${allowed.join(', ')}`, 400);
  return match;
}

function checkDate(v: string | undefined | null, label: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) badRequest(`${label} must be a date in YYYY-MM-DD format`);
  return v;
}

function checkRating(v: unknown, label: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < RATING_MIN || n > RATING_MAX) badRequest(`${label} must be an integer from ${RATING_MIN} to ${RATING_MAX}`);
  return n;
}

/** Overall rating (1–5) → human level label. */
export function levelForScore(score: number | null | undefined): string | null {
  if (score === null || score === undefined) return null;
  if (score < 2) return 'Needs Improvement';
  if (score < 3) return 'Developing';
  if (score < 3.75) return 'Proficient';
  if (score < 4.5) return 'Strong';
  return 'Outstanding';
}

/** Map a department name to the job family used to pick competencies. */
export function familyForDepartment(department?: string | null): string {
  const d = (department || '').toLowerCase();
  if (d === 'engineering' || d === 'technology' || d === 'security') return 'engineering';
  if (d === 'sales' || d === 'customer success') return 'sales';
  if (d === 'people') return 'people';
  if (d === 'finance') return 'finance';
  if (d === 'product') return 'product';
  if (d === 'it') return 'it';
  if (d === 'executive') return 'leadership';
  return 'all';
}

/* ───────────────────────────── competencies (catalog) ───────────────────────────── */

const COMP_COLS = `c.id, c.code, c.name, c.category, c.job_family AS "jobFamily", c.description, c.target_level AS "targetLevel",
  c.weight, c.course_codes AS "courseCodes", c.status, c.created_at AS "createdAt", c.updated_at AS "updatedAt"`;

function shapeCompetency(row: any) {
  return {
    ...row,
    targetLevel: Number(row.targetLevel),
    weight: Number(row.weight),
    courseCodes: Array.isArray(row.courseCodes) ? row.courseCodes : [],
  };
}

async function resolveCompetency(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('competency is required (competency id or code)');
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT ${COMP_COLS} FROM cp_competencies c WHERE c.id = $1`, [Number(s)])
    : await one<any>(`SELECT ${COMP_COLS} FROM cp_competencies c WHERE upper(c.code) = upper($1)`, [s]);
  if (!row) notFound(`Competency "${s}"`);
  return shapeCompetency(row);
}

async function validateCourseCodes(codes: unknown): Promise<string[]> {
  if (codes === undefined || codes === null) return [];
  if (!Array.isArray(codes)) badRequest('courseCodes must be an array of training course codes (e.g. ["EMP-302"])');
  const out: string[] = [];
  for (const raw of codes) {
    const code = String(raw).trim().toUpperCase();
    if (!code) continue;
    const course = await one<{ code: string }>(`SELECT code FROM trn_courses WHERE upper(code) = upper($1)`, [code]);
    if (!course) badRequest(`Unknown training course code "${code}" in courseCodes. See training_list_courses.`);
    if (!out.includes(course.code)) out.push(course.code);
  }
  return out;
}

export async function listCompetencies(opts: { category?: string; jobFamily?: string; status?: string; q?: string } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.category) {
    params.push(checkEnum(opts.category, COMPETENCY_CATEGORIES, 'category'));
    where.push(`c.category = $${params.length}`);
  }
  if (opts.jobFamily) {
    params.push(checkEnum(opts.jobFamily, JOB_FAMILIES, 'jobFamily'));
    where.push(`c.job_family = $${params.length}`);
  }
  if (opts.status) {
    params.push(checkEnum(opts.status, COMPETENCY_STATUSES, 'status'));
    where.push(`c.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(c.code ${LIKE} $${params.length} OR c.name ${LIKE} $${params.length} OR c.description ${LIKE} $${params.length})`);
  }
  const rows = await query<any>(
    `SELECT ${COMP_COLS}, (SELECT count(*)::int FROM cp_assessment_items i WHERE i.competency_id = c.id) AS "assessmentsCount"
     FROM cp_competencies c ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE c.category WHEN 'technical' THEN 0 WHEN 'domain' THEN 1 WHEN 'behavioral' THEN 2 ELSE 3 END, c.code`,
    params,
  );
  return rows.map(shapeCompetency);
}

export async function createCompetency(input: {
  code: string;
  name: string;
  category?: string;
  jobFamily?: string;
  description?: string;
  targetLevel?: number;
  weight?: number;
  courseCodes?: unknown;
}) {
  const code = (input.code || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_-]{1,29}$/.test(code)) badRequest('Competency code must be 2-30 uppercase letters/digits/underscore/hyphen, e.g. "TECH-CLOUD"');
  if (!input.name || !input.name.trim()) badRequest('name is required');
  const category = input.category ? checkEnum(input.category, COMPETENCY_CATEGORIES, 'category') : 'technical';
  const jobFamily = input.jobFamily ? checkEnum(input.jobFamily, JOB_FAMILIES, 'jobFamily') : 'all';
  const targetLevel = input.targetLevel !== undefined ? checkRating(input.targetLevel, 'targetLevel') : 3;
  const weightNum = input.weight !== undefined ? Number(input.weight) : 1;
  if (!Number.isFinite(weightNum) || weightNum <= 0 || weightNum > 10) badRequest('weight must be a number between 0.1 and 10');
  const courseCodes = await validateCourseCodes(input.courseCodes);
  const dup = await one(`SELECT 1 FROM cp_competencies WHERE upper(code) = upper($1)`, [code]);
  if (dup) throw new AppError(`Competency code "${code}" already exists`, 409);
  const row = await one<any>(
    `INSERT INTO cp_competencies (code, name, category, job_family, description, target_level, weight, course_codes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING ${COMP_COLS.replace(/c\./g, '')}`,
    [code, input.name.trim(), category, jobFamily, input.description || '', targetLevel, weightNum, JSON.stringify(courseCodes)],
  );
  return shapeCompetency({ ...row, courseCodes });
}

export async function updateCompetency(ref: string | number, patch: {
  name?: string;
  category?: string;
  jobFamily?: string;
  description?: string;
  targetLevel?: number;
  weight?: number;
  courseCodes?: unknown;
  status?: string;
}) {
  const comp = await resolveCompetency(ref);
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
  if (patch.category !== undefined) set('category', checkEnum(patch.category, COMPETENCY_CATEGORIES, 'category'));
  if (patch.jobFamily !== undefined) set('job_family', checkEnum(patch.jobFamily, JOB_FAMILIES, 'jobFamily'));
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.targetLevel !== undefined) set('target_level', checkRating(patch.targetLevel, 'targetLevel'));
  if (patch.weight !== undefined) {
    const w = Number(patch.weight);
    if (!Number.isFinite(w) || w <= 0 || w > 10) badRequest('weight must be a number between 0.1 and 10');
    set('weight', w);
  }
  if (patch.courseCodes !== undefined) set('course_codes', JSON.stringify(await validateCourseCodes(patch.courseCodes)));
  if (patch.status !== undefined) set('status', checkEnum(patch.status, COMPETENCY_STATUSES, 'status'));
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(comp.id);
    await query(`UPDATE cp_competencies SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  return resolveCompetency(comp.id);
}

/* ───────────────────────────── assessments ───────────────────────────── */

const ASSESSMENT_COLS = `a.id, a.employee_email AS "employeeEmail", a.reviewer_email AS "reviewerEmail", a.period,
  a.review_type AS "reviewType", a.status, a.due_date AS "dueDate", a.overall_score AS "overallScore", a.overall_level AS "overallLevel",
  a.strengths, a.gaps, a.development_plan AS "developmentPlan", a.self_comment AS "selfComment", a.reviewer_comment AS "reviewerComment",
  a.self_submitted_at AS "selfSubmittedAt", a.manager_reviewed_at AS "managerReviewedAt", a.finalized_at AS "finalizedAt",
  a.finalized_by AS "finalizedBy", a.created_by AS "createdBy", a.created_at AS "createdAt", a.updated_at AS "updatedAt"`;

async function resolveAssessment(id: number) {
  const row = await one<any>(`SELECT ${ASSESSMENT_COLS} FROM cp_assessments a WHERE a.id = $1`, [id]);
  if (!row) notFound(`Assessment ${id}`);
  return row;
}

function shapeAssessmentRow(row: any) {
  return {
    ...row,
    overallScore: row.overallScore === null || row.overallScore === undefined ? null : Number(row.overallScore),
  };
}

export async function listAssessments(opts: { employee?: string; reviewer?: string; period?: string; status?: string; department?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.employee) {
    params.push(opts.employee);
    where.push(`lower(a.employee_email) = lower($${params.length})`);
  }
  if (opts.reviewer) {
    params.push(opts.reviewer);
    where.push(`lower(a.reviewer_email) = lower($${params.length})`);
  }
  if (opts.period) {
    params.push(opts.period);
    where.push(`lower(a.period) = lower($${params.length})`);
  }
  if (opts.status) {
    params.push(checkEnum(opts.status, ASSESSMENT_STATUSES, 'status'));
    where.push(`a.status = $${params.length}`);
  }
  if (opts.department) {
    params.push(opts.department);
    where.push(`lower(u.department) = lower($${params.length})`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(a.employee_email ${LIKE} $${params.length} OR u.name ${LIKE} $${params.length} OR a.period ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT ${ASSESSMENT_COLS}, u.name AS "employeeName", u.job_title AS "employeeJobTitle", u.department AS "employeeDepartment", u.avatar_color AS "employeeAvatarColor",
       (SELECT count(*)::int FROM cp_assessment_items i WHERE i.assessment_id = a.id) AS "itemCount",
       (SELECT count(*)::int FROM cp_assessment_items i WHERE i.assessment_id = a.id AND i.self_rating IS NOT NULL) AS "selfRated",
       (SELECT count(*)::int FROM cp_assessment_items i WHERE i.assessment_id = a.id AND i.manager_rating IS NOT NULL) AS "managerRated"
     FROM cp_assessments a LEFT JOIN users u ON lower(u.email) = lower(a.employee_email)
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY a.period DESC, CASE a.status WHEN 'finalized' THEN 1 ELSE 0 END, a.updated_at DESC LIMIT $${params.length}`,
    params,
  );
  const people = await userMap([...rows.map((r) => r.reviewerEmail), ...rows.flatMap((r) => [r.finalizedBy, r.createdBy])].filter(Boolean));
  return rows.map((r) => ({
    ...shapeAssessmentRow(r),
    reviewerName: people[r.reviewerEmail]?.name || r.reviewerEmail,
  }));
}

interface ItemRow {
  id: number;
  assessmentId: number;
  competencyId: number;
  code: string;
  name: string;
  category: string;
  jobFamily: string;
  description: string;
  targetLevel: number;
  weight: number;
  selfRating: number | null;
  managerRating: number | null;
  finalRating: number | null;
  selfComment: string;
  managerComment: string;
  courseCodes: string[];
}

async function loadItems(assessmentId: number): Promise<ItemRow[]> {
  const rows = await query<any>(
    `SELECT i.id, i.assessment_id AS "assessmentId", i.competency_id AS "competencyId", c.code, c.name, c.category,
       c.job_family AS "jobFamily", c.description, i.target_level AS "targetLevel", i.weight,
       i.self_rating AS "selfRating", i.manager_rating AS "managerRating", i.final_rating AS "finalRating",
       i.self_comment AS "selfComment", i.manager_comment AS "managerComment", c.course_codes AS "courseCodes"
     FROM cp_assessment_items i JOIN cp_competencies c ON c.id = i.competency_id
     WHERE i.assessment_id = $1 ORDER BY c.category, c.code`,
    [assessmentId],
  );
  return rows.map((r) => ({
    ...r,
    targetLevel: Number(r.targetLevel),
    weight: Number(r.weight),
    selfRating: r.selfRating === null || r.selfRating === undefined ? null : Number(r.selfRating),
    managerRating: r.managerRating === null || r.managerRating === undefined ? null : Number(r.managerRating),
    finalRating: r.finalRating === null || r.finalRating === undefined ? null : Number(r.finalRating),
    courseCodes: Array.isArray(r.courseCodes) ? r.courseCodes : [],
  }));
}

async function recommendedCoursesFor(items: ItemRow[]) {
  const reasons: { competencyCode: string; competencyName: string; finalRating: number | null; targetLevel: number; gap: number | null; courseCodes: string[] }[] = [];
  const codes = new Set<string>();
  for (const it of items) {
    if (it.finalRating !== null && it.finalRating < it.targetLevel && it.courseCodes.length) {
      reasons.push({ competencyCode: it.code, competencyName: it.name, finalRating: it.finalRating, targetLevel: it.targetLevel, gap: it.finalRating - it.targetLevel, courseCodes: it.courseCodes });
      for (const c of it.courseCodes) codes.add(c);
    }
  }
  let courses: any[] = [];
  if (codes.size) {
    const rows = await query<any>(
      `SELECT id, code, title, audience, category, duration_hours AS "durationHours", status FROM trn_courses WHERE code = ANY($1) ORDER BY code`,
      [[...codes]],
    );
    courses = rows;
  }
  return { reasons, courses };
}

export async function getAssessment(id: number) {
  const row = shapeAssessmentRow(await resolveAssessment(id));
  const employee = await getUser(row.employeeEmail);
  const reviewer = await getUser(row.reviewerEmail);
  const itemsRaw = await loadItems(id);
  const items = itemsRaw.map((it) => ({
    ...it,
    selfGap: it.selfRating !== null ? it.selfRating - it.targetLevel : null,
    managerGap: it.managerRating !== null ? it.managerRating - it.targetLevel : null,
    gap: it.finalRating !== null ? it.finalRating - it.targetLevel : null,
    meetsTarget: it.finalRating !== null ? it.finalRating >= it.targetLevel : null,
  }));
  const rec = await recommendedCoursesFor(itemsRaw);
  const finalizer = row.finalizedBy ? await getUser(row.finalizedBy) : null;
  return {
    ...row,
    employee: employee
      ? { email: employee.email, name: employee.name, jobTitle: employee.jobTitle, department: employee.department, managerEmail: employee.managerEmail, avatarColor: employee.avatarColor }
      : { email: row.employeeEmail, name: row.employeeEmail },
    reviewer: reviewer ? { email: reviewer.email, name: reviewer.name, jobTitle: reviewer.jobTitle } : { email: row.reviewerEmail, name: row.reviewerEmail },
    finalizedByName: finalizer?.name || row.finalizedBy,
    items,
    progress: {
      itemCount: items.length,
      selfRated: items.filter((i) => i.selfRating !== null).length,
      managerRated: items.filter((i) => i.managerRating !== null).length,
      finalized: items.filter((i) => i.finalRating !== null).length,
    },
    recommendedCourses: rec.courses,
    recommendationReasons: rec.reasons,
  };
}

export async function createAssessment(input: {
  employeeEmail: string;
  period: string;
  reviewType?: string;
  reviewerEmail?: string;
  dueDate?: string;
  jobFamily?: string;
  competencyIds?: (string | number)[];
  actor?: string;
}) {
  const employee = await requireUser(input.employeeEmail);
  const period = (input.period || '').trim();
  if (!period) badRequest('period is required (e.g. "2026-H2")');
  if (period.length > 40) badRequest('period is too long (max 40 chars)');
  const reviewType = input.reviewType ? checkEnum(input.reviewType, REVIEW_TYPES, 'reviewType') : 'annual';
  let reviewer: User;
  if (input.reviewerEmail) reviewer = await requireUser(input.reviewerEmail);
  else if (employee.managerEmail) reviewer = await requireUser(employee.managerEmail);
  else badRequest('reviewerEmail is required (the employee has no manager in the directory)');
  if (reviewer.email.toLowerCase() === employee.email.toLowerCase()) badRequest('The reviewer must be different from the employee');
  const dueDate = checkDate(input.dueDate, 'dueDate');
  const actor = await requireUser(input.actor);
  const dup = await one<{ id: number }>(`SELECT id FROM cp_assessments WHERE lower(employee_email) = lower($1) AND lower(period) = lower($2)`, [employee.email, period]);
  if (dup) throw new AppError(`An assessment for ${employee.email} in period "${period}" already exists (id ${dup.id}).`, 409);

  const family = input.jobFamily ? checkEnum(input.jobFamily, JOB_FAMILIES, 'jobFamily') : familyForDepartment(employee.department);
  let comps: any[] = [];
  if (input.competencyIds && input.competencyIds.length) {
    for (const ref of input.competencyIds) comps.push(await resolveCompetency(ref));
  } else {
    const families = family === 'all' || family === 'leadership' ? ['all', family] : ['all', family];
    comps = await query<any>(
      `SELECT ${COMP_COLS} FROM cp_competencies c WHERE c.status = 'active' AND c.job_family = ANY($1) ORDER BY c.category, c.code`,
      [families],
    );
    comps = comps.map(shapeCompetency);
  }
  if (!comps.length) badRequest(`No active competencies found for job family "${family}". Create competencies first (competency_create_competency).`);

  const assessmentId = await one<{ id: number }>(
    `INSERT INTO cp_assessments (employee_email, reviewer_email, period, review_type, status, due_date, created_by)
     VALUES ($1,$2,$3,$4,'draft',$5,$6) RETURNING id`,
    [employee.email, reviewer.email, period, reviewType, dueDate, actor.email],
  );
  for (const comp of comps) {
    await query(
      `INSERT INTO cp_assessment_items (assessment_id, competency_id, target_level, weight) VALUES ($1,$2,$3,$4)`,
      [assessmentId!.id, comp.id, comp.targetLevel, comp.weight],
    );
  }
  return getAssessment(assessmentId!.id);
}

interface RatingInput { competencyId?: string | number; competencyCode?: string; code?: string; rating: number; comment?: string }

function resolveRatingTargets(items: ItemRow[], ratings: RatingInput[]) {
  const out: { item: ItemRow; rating: number; comment?: string }[] = [];
  for (const r of ratings) {
    const ref = r.competencyId ?? r.competencyCode ?? r.code;
    if (ref === undefined || ref === null) badRequest('Each rating needs competencyId or competencyCode');
    const s = String(ref).trim();
    const item = /^\d+$/.test(s) ? items.find((i) => i.competencyId === Number(s)) : items.find((i) => i.code.toUpperCase() === s.toUpperCase());
    if (!item) throw new AppError(`Competency "${s}" is not part of this assessment.`, 400);
    out.push({ item, rating: checkRating(r.rating, `rating for ${item.code}`), comment: r.comment });
  }
  return out;
}

export async function submitSelfAssessment(assessmentId: number, input: { ratings: RatingInput[]; comment?: string; actor?: string }) {
  const a = await resolveAssessment(assessmentId);
  if (a.status === 'finalized') throw new AppError('Assessment is finalized and can no longer be changed.', 409);
  if (a.status !== 'draft') throw new AppError(`Self-assessment was already submitted for this assessment (status: ${a.status}).`, 409);
  if (!Array.isArray(input.ratings) || !input.ratings.length) badRequest('ratings is required: [{ competencyId | competencyCode, rating (1-5), comment? }]');
  const items = await loadItems(assessmentId);
  const targets = resolveRatingTargets(items, input.ratings);
  const actor = await requireUser(input.actor);
  for (const t of targets) {
    await query(
      `UPDATE cp_assessment_items SET self_rating = $2, self_comment = coalesce($3, self_comment) WHERE id = $1`,
      [t.item.id, t.rating, t.comment ?? null],
    );
  }
  const after = await loadItems(assessmentId);
  const missing = after.filter((i) => i.selfRating === null).map((i) => i.code);
  if (missing.length) throw new AppError(`Self-assessment must rate every competency. Missing: ${missing.join(', ')}`, 400);
  await query(
    `UPDATE cp_assessments SET status = 'self_submitted', self_submitted_at = now(), self_comment = coalesce($2, self_comment), updated_at = now() WHERE id = $1`,
    [assessmentId, input.comment ?? null],
  );
  void actor;
  return getAssessment(assessmentId);
}

export async function submitManagerReview(assessmentId: number, input: {
  ratings: RatingInput[];
  strengths?: string;
  gaps?: string;
  developmentPlan?: string;
  comment?: string;
  actor?: string;
}) {
  const a = await resolveAssessment(assessmentId);
  if (a.status === 'finalized') throw new AppError('Assessment is finalized and can no longer be changed.', 409);
  if (a.status === 'draft') throw new AppError('The employee must submit their self-assessment first (status is still draft).', 409);
  if (!Array.isArray(input.ratings) || !input.ratings.length) badRequest('ratings is required: [{ competencyId | competencyCode, rating (1-5), comment? }]');
  const items = await loadItems(assessmentId);
  const targets = resolveRatingTargets(items, input.ratings);
  await requireUser(input.actor);
  for (const t of targets) {
    await query(
      `UPDATE cp_assessment_items SET manager_rating = $2, manager_comment = coalesce($3, manager_comment) WHERE id = $1`,
      [t.item.id, t.rating, t.comment ?? null],
    );
  }
  const after = await loadItems(assessmentId);
  const missing = after.filter((i) => i.managerRating === null).map((i) => i.code);
  if (missing.length) throw new AppError(`Manager review must rate every competency. Missing: ${missing.join(', ')}`, 400);
  await query(
    `UPDATE cp_assessments SET status = 'manager_reviewed', manager_reviewed_at = now(),
       strengths = coalesce($2, strengths), gaps = coalesce($3, gaps), development_plan = coalesce($4, development_plan),
       reviewer_comment = coalesce($5, reviewer_comment), updated_at = now() WHERE id = $1`,
    [assessmentId, input.strengths ?? null, input.gaps ?? null, input.developmentPlan ?? null, input.comment ?? null],
  );
  return getAssessment(assessmentId);
}

export async function finalizeAssessment(assessmentId: number, input: {
  calibration?: RatingInput[];
  strengths?: string;
  gaps?: string;
  developmentPlan?: string;
  comment?: string;
  actor?: string;
} = {}) {
  const a = await resolveAssessment(assessmentId);
  if (a.status === 'finalized') throw new AppError('Assessment is already finalized.', 409);
  if (a.status !== 'manager_reviewed') throw new AppError('The manager review must be submitted before finalizing (status: ' + a.status + ').', 409);
  const items = await loadItems(assessmentId);
  let calibration: { item: ItemRow; rating: number; comment?: string }[] = [];
  if (input.calibration && input.calibration.length) calibration = resolveRatingTargets(items, input.calibration);
  const actor = await requireUser(input.actor);
  for (const it of items) {
    const cal = calibration.find((c) => c.item.id === it.id);
    const final = cal ? cal.rating : (it.managerRating ?? it.selfRating);
    if (final === null) throw new AppError(`Competency ${it.code} has no manager rating; cannot finalize.`, 400);
    await query(
      `UPDATE cp_assessment_items SET final_rating = $2, manager_comment = coalesce($3, manager_comment) WHERE id = $1`,
      [it.id, final, cal?.comment ?? null],
    );
  }
  const after = await loadItems(assessmentId);
  const totalWeight = after.reduce((s, i) => s + i.weight, 0) || 1;
  const score = Math.round((after.reduce((s, i) => s + (i.finalRating ?? 0) * i.weight, 0) / totalWeight) * 100) / 100;
  const level = levelForScore(score);
  const below = after.filter((i) => (i.finalRating ?? 0) < i.targetLevel);
  const above = after.filter((i) => (i.finalRating ?? 0) >= i.targetLevel + 1);
  const autoGaps = below.map((i) => `${i.code} (${i.finalRating}/${i.targetLevel})`).join(', ');
  const autoStrengths = above.map((i) => `${i.code} (+${(i.finalRating ?? 0) - i.targetLevel})`).join(', ');
  await query(
    `UPDATE cp_assessments SET status = 'finalized', overall_score = $2, overall_level = $3,
       strengths = CASE WHEN strengths = '' THEN $4 ELSE strengths END,
       gaps = CASE WHEN gaps = '' THEN $5 ELSE gaps END,
       development_plan = coalesce($6, development_plan), reviewer_comment = coalesce($7, reviewer_comment),
       finalized_at = now(), finalized_by = $8, updated_at = now() WHERE id = $1`,
    [assessmentId, score, level, autoStrengths, autoGaps, input.developmentPlan ?? null, input.comment ?? null, actor.email],
  );
  return getAssessment(assessmentId);
}

export async function deleteAssessment(assessmentId: number) {
  const a = await resolveAssessment(assessmentId);
  if (a.status !== 'draft') throw new AppError(`Only draft assessments can be deleted (status: ${a.status}).`, 409);
  await query(`DELETE FROM cp_assessments WHERE id = $1`, [assessmentId]);
  return { deleted: true, id: assessmentId, employeeEmail: a.employeeEmail, period: a.period };
}

export async function employeeProfile(email: string) {
  const user = await requireUser(email);
  const list = await listAssessments({ employee: user.email, limit: 50 });
  const finalized = list.filter((a) => a.status === 'finalized');
  let latest = null as any;
  if (finalized.length) {
    const finalizedTime = (x: any) => { const t = x.finalizedAt ? new Date(x.finalizedAt).getTime() : NaN; return Number.isFinite(t) ? t : 0; };
    const sorted = [...finalized].sort((x, y) => finalizedTime(y) - finalizedTime(x) || String(y.period).localeCompare(String(x.period)));
    latest = await getAssessment(sorted[0].id);
  }
  const skillProfile = latest
    ? latest.items.map((i: any) => ({ competencyId: i.competencyId, code: i.code, name: i.name, category: i.category, targetLevel: i.targetLevel, selfRating: i.selfRating, managerRating: i.managerRating, finalRating: i.finalRating, gap: i.gap, meetsTarget: i.meetsTarget }))
    : [];
  return {
    user: { email: user.email, name: user.name, jobTitle: user.jobTitle, department: user.department, managerEmail: user.managerEmail, avatarColor: user.avatarColor },
    latestAssessment: latest ? { id: latest.id, period: latest.period, reviewType: latest.reviewType, overallScore: latest.overallScore, overallLevel: latest.overallLevel, finalizedAt: latest.finalizedAt, strengths: latest.strengths, gaps: latest.gaps, developmentPlan: latest.developmentPlan } : null,
    assessments: list.map((a) => ({ id: a.id, period: a.period, reviewType: a.reviewType, status: a.status, overallScore: a.overallScore, overallLevel: a.overallLevel, reviewerName: a.reviewerName, dueDate: a.dueDate, finalizedAt: a.finalizedAt, updatedAt: a.updatedAt })),
    skillProfile,
    recommendedCourses: latest ? latest.recommendedCourses : [],
    recommendationReasons: latest ? latest.recommendationReasons : [],
  };
}

export async function searchCompetencies(opts: { q: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return [];
  return query<any>(
    `SELECT c.id, c.code, c.name, c.category, c.job_family AS "jobFamily", c.target_level AS "targetLevel", c.status
     FROM cp_competencies c WHERE c.code ${LIKE} $1 OR c.name ${LIKE} $1 OR c.description ${LIKE} $1 ORDER BY c.code LIMIT $2`,
    [`%${q}%`, Math.min(opts.limit ?? 5, 25)],
  );
}

export async function summary() {
  const comps = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active FROM cp_competencies`);
  const byStatus = await query<{ status: string; count: number }>(`SELECT status, count(*)::int AS count FROM cp_assessments GROUP BY status`);
  const stats = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE status = 'finalized')::int AS finalized,
       round(avg(overall_score) FILTER (WHERE status = 'finalized'), 2)::float8 AS "avgOverallScore",
       count(*) FILTER (WHERE status = 'finalized' AND overall_score >= 3.75)::int AS "meetsOrExceeds"
     FROM cp_assessments`,
  );
  const byDepartment = await query<any>(
    `SELECT u.department, count(*)::int AS "assessments", round(avg(a.overall_score), 2)::float8 AS "avgScore"
     FROM cp_assessments a JOIN users u ON lower(u.email) = lower(a.employee_email)
     WHERE a.status = 'finalized' AND u.department IS NOT NULL
     GROUP BY u.department ORDER BY "avgScore" DESC LIMIT 8`,
  );
  const topGaps = await query<any>(
    `SELECT c.id AS "competencyId", c.code, c.name, count(*)::int AS "gapCount", round(avg(i.final_rating - i.target_level), 2)::float8 AS "avgGap"
     FROM cp_assessment_items i JOIN cp_competencies c ON c.id = i.competency_id JOIN cp_assessments a ON a.id = i.assessment_id
     WHERE a.status = 'finalized' AND i.final_rating IS NOT NULL AND i.final_rating < i.target_level
     GROUP BY c.id, c.code, c.name ORDER BY "gapCount" DESC, "avgGap" ASC LIMIT 6`,
  );
  const recent = await query<any>(
    `SELECT a.id, a.employee_email AS "employeeEmail", u.name AS "employeeName", u.department, a.period, a.review_type AS "reviewType",
       a.overall_score AS "overallScore", a.overall_level AS "overallLevel", a.finalized_at AS "finalizedAt"
     FROM cp_assessments a LEFT JOIN users u ON lower(u.email) = lower(a.employee_email)
     WHERE a.status = 'finalized' ORDER BY a.finalized_at DESC LIMIT 5`,
  );
  const statusMap = Object.fromEntries(byStatus.map((r) => [r.status, r.count]));
  return {
    competencies: comps || { total: 0, active: 0 },
    assessments: {
      total: stats?.total ?? 0,
      draft: statusMap.draft ?? 0,
      selfSubmitted: statusMap.self_submitted ?? 0,
      managerReviewed: statusMap.manager_reviewed ?? 0,
      finalized: statusMap.finalized ?? 0,
      avgOverallScore: stats?.avgOverallScore ?? null,
      meetsOrExceeds: stats?.meetsOrExceeds ?? 0,
    },
    byDepartment,
    topGaps,
    recentFinalized: recent,
  };
}
