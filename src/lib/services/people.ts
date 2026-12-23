import { query, one, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, getUser, userMap } from './directory';

export const TIME_OFF_TYPES = ['PTO', 'Sick', 'Parental', 'Unpaid', 'Training'] as const;

function checkDate(v: string | undefined, label: string): string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) badRequest(`${label} must be a date in YYYY-MM-DD format`);
  return v;
}

function businessDays(start: string, end: string): number {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  let days = 0;
  for (let d = s; d <= e; d = new Date(d.getTime() + 864e5)) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) days++;
  }
  return days;
}

const EMP_COLS = `u.id, u.email, u.name, u.job_title AS "jobTitle", u.department, u.location, u.timezone,
  u.manager_email AS "managerEmail", m.name AS "managerName", u.employee_id AS "employeeId", u.phone,
  u.hire_date AS "hireDate", u.employment_type AS "employmentType", u.status, u.avatar_color AS "avatarColor",
  (SELECT count(*)::int FROM users r WHERE lower(r.manager_email) = lower(u.email)) AS "directReports",
  ${isSqlite()
    ? `round((julianday('now') - julianday(u.hire_date)) / 365.25, 1) AS "tenureYears"`
    : `round(extract(year FROM age(current_date, u.hire_date))::numeric, 1)::float8 AS "tenureYears"`}`;

export async function listEmployees(opts: { q?: string; department?: string; location?: string; status?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.job_title ILIKE $${params.length} OR u.department ILIKE $${params.length} OR u.employee_id ILIKE $${params.length})`);
  }
  if (opts.department) {
    params.push(opts.department);
    where.push(`lower(u.department) = lower($${params.length})`);
  }
  if (opts.location) {
    params.push(opts.location);
    where.push(`lower(u.location) = lower($${params.length})`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`u.status = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  return query<any>(
    `SELECT ${EMP_COLS} FROM users u LEFT JOIN users m ON lower(m.email) = lower(u.manager_email)
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.name LIMIT $${params.length}`,
    params,
  );
}

export async function getEmployee(email: string) {
  const row = await one<any>(
    `SELECT ${EMP_COLS} FROM users u LEFT JOIN users m ON lower(m.email) = lower(u.manager_email) WHERE lower(u.email) = lower($1)`,
    [email],
  );
  if (!row) notFound(`Employee "${email}"`);
  const reports = await query<any>(
    `SELECT email, name, job_title AS "jobTitle", department, avatar_color AS "avatarColor" FROM users WHERE lower(manager_email) = lower($1) ORDER BY name`,
    [email],
  );
  const timeOff = await query<any>(
    `SELECT id, type, start_date AS "startDate", end_date AS "endDate", days, status, approver_email AS "approverEmail", reason, created_at AS "createdAt"
     FROM hr_time_off WHERE lower(employee_email) = lower($1) ORDER BY start_date DESC LIMIT 10`,
    [email],
  );
  const manager = row.managerEmail ? await getUser(row.managerEmail) : null;
  return { ...row, manager: manager ? { email: manager.email, name: manager.name, jobTitle: manager.jobTitle } : null, directReportsList: reports, timeOff };
}

export async function updateEmployee(email: string, patch: {
  jobTitle?: string;
  department?: string;
  location?: string;
  managerEmail?: string | null;
  phone?: string | null;
  status?: string;
  employmentType?: string;
  timezone?: string;
}) {
  const existing = await getUser(email);
  if (!existing) notFound(`Employee "${email}"`);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.jobTitle !== undefined) set('job_title', patch.jobTitle);
  if (patch.department !== undefined) set('department', patch.department);
  if (patch.location !== undefined) set('location', patch.location);
  if (patch.phone !== undefined) set('phone', patch.phone);
  if (patch.employmentType !== undefined) set('employment_type', patch.employmentType);
  if (patch.timezone !== undefined) set('timezone', patch.timezone);
  if (patch.status !== undefined) {
    if (!['active', 'on_leave', 'suspended', 'terminated'].includes(patch.status)) badRequest('status must be active, on_leave, suspended or terminated');
    set('status', patch.status);
  }
  if (patch.managerEmail !== undefined) {
    let mgr: string | null = null;
    if (patch.managerEmail) {
      const m = await requireUser(patch.managerEmail);
      if (m.email === existing.email) badRequest('An employee cannot be their own manager');
      mgr = m.email;
    }
    set('manager_email', mgr);
  }
  if (!sets.length) return getEmployee(existing.email);
  params.push(existing.email);
  await query(`UPDATE users SET ${sets.join(', ')} WHERE email = $${params.length}`, params);
  return getEmployee(existing.email);
}

async function shapeTimeOff(rows: any[]) {
  const people = await userMap(rows.flatMap((r) => [r.employeeEmail, r.approverEmail]).filter(Boolean));
  return rows.map((r) => ({
    ...r,
    employeeName: people[r.employeeEmail]?.name || r.employeeEmail,
    employeeDepartment: people[r.employeeEmail]?.department || null,
    approverName: r.approverEmail ? people[r.approverEmail]?.name || r.approverEmail : null,
  }));
}

const TO_COLS = `t.id, t.employee_email AS "employeeEmail", t.type, t.start_date AS "startDate", t.end_date AS "endDate",
  t.days, t.status, t.approver_email AS "approverEmail", t.reason, t.created_at AS "createdAt", t.decided_at AS "decidedAt", t.decision_note AS "decisionNote"`;

export async function listTimeOff(opts: { employee?: string; status?: string; approver?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.employee) {
    params.push(opts.employee);
    where.push(`lower(t.employee_email) = lower($${params.length})`);
  }
  if (opts.status) {
    if (!['pending', 'approved', 'rejected', 'cancelled'].includes(opts.status)) badRequest('status must be pending, approved, rejected or cancelled');
    params.push(opts.status);
    where.push(`t.status = $${params.length}`);
  }
  if (opts.approver) {
    params.push(opts.approver);
    where.push(`lower(t.approver_email) = lower($${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT ${TO_COLS} FROM hr_time_off t ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY (t.status = 'pending') DESC, t.start_date DESC LIMIT $${params.length}`,
    params,
  );
  return shapeTimeOff(rows);
}

export async function submitTimeOff(input: {
  employeeEmail?: string;
  type?: string;
  startDate: string;
  endDate: string;
  days?: number;
  reason?: string;
  approverEmail?: string;
  actor?: string;
}) {
  const employee = await requireUser(input.employeeEmail || input.actor);
  const type = input.type || 'PTO';
  if (!TIME_OFF_TYPES.includes(type as any)) badRequest(`type must be one of: ${TIME_OFF_TYPES.join(', ')}`);
  const startDate = checkDate(input.startDate, 'startDate');
  const endDate = checkDate(input.endDate, 'endDate');
  if (endDate < startDate) badRequest('endDate must be on or after startDate');
  const computed = businessDays(startDate, endDate);
  if (computed <= 0) badRequest('The selected range contains no business days (Mon-Fri)');
  const days = input.days != null ? Number(input.days) : computed;
  if (!(days > 0)) badRequest('days must be greater than 0');
  let approverEmail = employee.managerEmail;
  if (input.approverEmail) approverEmail = (await requireUser(input.approverEmail)).email;
  if (approverEmail && approverEmail.toLowerCase() === employee.email.toLowerCase()) badRequest('Approver cannot be the employee themselves');
  const overlap = await one(
    `SELECT id, start_date, end_date, status FROM hr_time_off
     WHERE lower(employee_email) = lower($1) AND status IN ('pending','approved') AND start_date <= $3 AND end_date >= $2 LIMIT 1`,
    [employee.email, startDate, endDate],
  );
  if (overlap) throw new AppError(`Overlapping time-off request already exists (id ${overlap.id}, ${overlap.start_date} → ${overlap.end_date}, ${overlap.status})`, 409);
  const row = await one<any>(
    `INSERT INTO hr_time_off (employee_email, type, start_date, end_date, days, approver_email, reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${TO_COLS.replace(/t\./g, '')}`,
    [employee.email, type, startDate, endDate, days, approverEmail, input.reason || ''],
  );
  const [shaped] = await shapeTimeOff([row]);
  return shaped;
}

export async function decideTimeOff(id: number, decision: string, actor?: string, note?: string) {
  const status = String(decision || '').toLowerCase();
  const approved = ['approve', 'approved'].includes(status);
  const rejected = ['reject', 'rejected'].includes(status);
  if (!approved && !rejected) badRequest('decision must be "approve" or "reject"');
  const user = await requireUser(actor);
  const existing = await one<any>(`SELECT ${TO_COLS}, t.status AS "rawStatus" FROM hr_time_off t WHERE t.id = $1`, [id]);
  if (!existing) notFound(`Time-off request ${id}`);
  const isApprover = existing.approverEmail && existing.approverEmail.toLowerCase() === user.email.toLowerCase();
  const isHr = user.department === 'People';
  if (!isApprover && !isHr) throw new AppError(`Only the approver (${existing.approverEmail || 'none'}) or an HR partner can decide this request`, 403);
  if (existing.status !== 'pending') throw new AppError(`Request ${id} is already ${existing.status}`, 409);
  const newStatus = approved ? 'approved' : 'rejected';
  await query(`UPDATE hr_time_off SET status = $2, decided_at = now(), decision_note = $3, approver_email = coalesce(approver_email, $4) WHERE id = $1`, [id, newStatus, note || null, user.email]);
  const row = await one<any>(`SELECT ${TO_COLS} FROM hr_time_off t WHERE t.id = $1`, [id]);
  const [shaped] = await shapeTimeOff([row]);
  return shaped;
}

export async function whoIsOut(opts: { start?: string; end?: string } = {}) {
  const start = opts.start ? checkDate(opts.start, 'start') : new Date().toISOString().slice(0, 10);
  const end = opts.end ? checkDate(opts.end, 'end') : new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  if (end < start) badRequest('end must be on or after start');
  const rows = await query<any>(
    `SELECT ${TO_COLS} FROM hr_time_off t WHERE t.status = 'approved' AND t.start_date <= $2 AND t.end_date >= $1 ORDER BY t.start_date`,
    [start, end],
  );
  return { start, end, people: await shapeTimeOff(rows) };
}

export { AppError };
