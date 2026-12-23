import { query, one } from '../db';
import { AppError, notFound } from '../errors';
import { defaultActor } from '../auth/context';

export interface User {
  id: number;
  email: string;
  name: string;
  jobTitle: string;
  department: string;
  location: string;
  timezone: string;
  managerEmail: string | null;
  employeeId: string | null;
  phone: string | null;
  hireDate: string | null;
  employmentType: string;
  status: string;
  avatarColor: string;
  createdAt: string;
}

const USER_COLS = `id, email, name, job_title AS "jobTitle", department, location, timezone,
  manager_email AS "managerEmail", employee_id AS "employeeId", phone, hire_date AS "hireDate",
  employment_type AS "employmentType", status, avatar_color AS "avatarColor", created_at AS "createdAt"`;

export async function listUsers(opts: { q?: string; department?: string; status?: string; limit?: number } = {}): Promise<User[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(name ILIKE $${params.length} OR email ILIKE $${params.length} OR job_title ILIKE $${params.length} OR department ILIKE $${params.length})`);
  }
  if (opts.department) {
    params.push(opts.department);
    where.push(`department = $${params.length}`);
  }
  if (opts.status) {
    params.push(opts.status);
    where.push(`status = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 100, 500));
  return query<User>(
    `SELECT ${USER_COLS} FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name LIMIT $${params.length}`,
    params,
  );
}

export async function getUser(email: string): Promise<User | null> {
  if (!email) return null;
  return one<User>(`SELECT ${USER_COLS} FROM users WHERE lower(email) = lower($1)`, [email.trim()]);
}

/** Resolve the acting user (email). Falls back to the authenticated key owner / MCP_DEFAULT_ACTOR when omitted. Throws 400 for unknown users. */
export async function requireUser(email?: string | null): Promise<User> {
  const target = (email || defaultActor()).trim();
  const user = await getUser(target);
  if (!user) throw new AppError(`Unknown user "${target}". Use directory_find_user / GET /api/users to see valid users.`, 400);
  return user;
}

export type UserMatch = User & { alternatives?: { email: string; name: string }[] };

/** Look up a user by email or fuzzy name; returns best match or throws 404. */
export async function findUser(q: string): Promise<UserMatch> {
  const direct = await getUser(q);
  if (direct) return direct;
  const rows = await query<User>(
    `SELECT ${USER_COLS} FROM users
     WHERE name ILIKE $1 OR email ILIKE $1 OR job_title ILIKE $1 OR department ILIKE $1
     ORDER BY (lower(name) = lower($2)) DESC, (lower(email) = lower($2)) DESC, name
     LIMIT 5`,
    [`%${q}%`, q],
  );
  if (!rows.length) notFound(`User "${q}"`);
  if (rows.length > 1) {
    return { ...rows[0], alternatives: rows.slice(1).map((u) => ({ email: u.email, name: u.name })) };
  }
  return rows[0];
}

/** Map of email -> basic user info, for enriching other services. */
export async function userMap(emails: string[]): Promise<Record<string, { name: string; jobTitle: string; department: string; avatarColor: string; status: string }>> {
  const unique = [...new Set(emails.filter(Boolean))];
  if (!unique.length) return {};
  const rows = await query<{ email: string; name: string; jobTitle: string; department: string; avatarColor: string; status: string }>(
    `SELECT email, name, job_title AS "jobTitle", department, avatar_color AS "avatarColor", status
     FROM users WHERE email = ANY($1)`,
    [unique],
  );
  const map: Record<string, { name: string; jobTitle: string; department: string; avatarColor: string; status: string }> = {};
  for (const r of rows) map[r.email] = { name: r.name, jobTitle: r.jobTitle, department: r.department, avatarColor: r.avatarColor, status: r.status };
  return map;
}
