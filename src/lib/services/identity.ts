import { query, one } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap, getUser } from './directory';

export const IDENTITY_USER_STATUSES = ['active', 'suspended', 'deprovisioned'] as const;

async function logEvent(eventType: string, actorEmail: string | null, target: string | null, outcome = 'SUCCESS') {
  const ip = `10.${Math.floor(Math.random() * 200) + 10}.${Math.floor(Math.random() * 200) + 10}.${Math.floor(Math.random() * 200) + 10}`;
  await query(`INSERT INTO idn_events (event_type, actor_email, target, outcome, ip) VALUES ($1,$2,$3,$4,$5)`, [eventType, actorEmail, target, outcome, ip]);
}

export async function listIdentityUsers(opts: { q?: string; status?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.department ILIKE $${params.length})`);
  }
  if (opts.status) {
    if (!IDENTITY_USER_STATUSES.includes(opts.status as any)) badRequest(`status must be one of: ${IDENTITY_USER_STATUSES.join(', ')}`);
    params.push(opts.status);
    where.push(`u.status = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  return query<any>(
    `SELECT u.id, u.email, u.name, u.job_title AS "jobTitle", u.department, u.status, u.avatar_color AS "avatarColor",
       (SELECT count(*)::int FROM idn_group_members gm WHERE lower(gm.email) = lower(u.email)) AS "groupCount",
       (SELECT count(DISTINCT a.app_id)::int FROM idn_app_assignments a WHERE a.target_type = 'user' AND lower(a.target_id) = lower(u.email)) AS "directAppCount"
     FROM users u ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.name LIMIT $${params.length}`,
    params,
  );
}

export async function listUserApps(email: string) {
  const user = await getUser(email);
  if (!user) notFound(`User "${email}"`);
  const rows = await query<any>(
    `SELECT DISTINCT a.id, a.name, a.label, a.category, a.sso_type AS "ssoType", a.status, a.sign_on_url AS "signOnUrl"
     FROM idn_apps a JOIN idn_app_assignments asg ON asg.app_id = a.id
     WHERE (asg.target_type = 'user' AND lower(asg.target_id) = lower($1))
        OR (asg.target_type = 'group' AND asg.target_id IN (SELECT g.name FROM idn_group_members gm JOIN idn_groups g ON g.id = gm.group_id WHERE lower(gm.email) = lower($1)))
     ORDER BY a.name`,
    [user.email],
  );
  return rows;
}

export async function getIdentityUser(email: string) {
  const user = await getUser(email);
  if (!user) notFound(`User "${email}"`);
  const groups = await query<any>(
    `SELECT g.id, g.name, g.description FROM idn_groups g JOIN idn_group_members gm ON gm.group_id = g.id WHERE lower(gm.email) = lower($1) ORDER BY g.name`,
    [user.email],
  );
  const apps = await listUserApps(user.email);
  const events = await query<any>(
    `SELECT id, event_type AS "eventType", actor_email AS "actorEmail", target, outcome, ip, created_at AS "createdAt"
     FROM idn_events WHERE lower(target) = lower($1) OR lower(actor_email) = lower($1) ORDER BY created_at DESC LIMIT 10`,
    [user.email],
  );
  return { ...user, groups, apps, events };
}

export async function setUserStatus(email: string, status: string, actor?: string) {
  if (!IDENTITY_USER_STATUSES.includes(status as any)) badRequest(`status must be one of: ${IDENTITY_USER_STATUSES.join(', ')}`);
  const user = await getUser(email);
  if (!user) notFound(`User "${email}"`);
  const actorUser = actor ? await requireUser(actor) : null;
  await query(`UPDATE users SET status = $2 WHERE email = $1`, [user.email, status]);
  await logEvent(status === 'active' ? 'user.lifecycle.activate' : status === 'suspended' ? 'user.lifecycle.suspend' : 'user.lifecycle.deprovision', actorUser?.email || null, user.email);
  return { email: user.email, status, updated: true };
}

export async function listGroups() {
  return query<any>(
    `SELECT g.id, g.name, g.description, g.created_at AS "createdAt",
       (SELECT count(*)::int FROM idn_group_members gm WHERE gm.group_id = g.id) AS "memberCount",
       (SELECT count(*)::int FROM idn_app_assignments a WHERE a.target_type = 'group' AND a.target_id = g.name) AS "appCount"
     FROM idn_groups g ORDER BY g.name`,
  );
}

async function resolveGroup(idOrName: string | number) {
  const s = String(idOrName ?? '').trim();
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT id, name, description, created_at AS "createdAt" FROM idn_groups WHERE id = $1`, [Number(s)])
    : await one<any>(`SELECT id, name, description, created_at AS "createdAt" FROM idn_groups WHERE lower(name) = lower($1)`, [s]);
  if (!row) notFound(`Group "${s}"`);
  return row;
}

export async function getGroup(idOrName: string | number) {
  const group = await resolveGroup(idOrName);
  const members = await query<{ email: string }>(`SELECT email FROM idn_group_members WHERE group_id = $1 ORDER BY email`, [group.id]);
  const people = await userMap(members.map((m) => m.email));
  const apps = await query<any>(
    `SELECT a.id, a.name, a.label FROM idn_apps a JOIN idn_app_assignments asg ON asg.app_id = a.id WHERE asg.target_type = 'group' AND asg.target_id = $1 ORDER BY a.name`,
    [group.name],
  );
  return {
    ...group,
    members: members.map((m) => ({ email: m.email, name: people[m.email]?.name || m.email, jobTitle: people[m.email]?.jobTitle || '', department: people[m.email]?.department || '' })),
    apps,
  };
}

export async function createGroup(input: { name: string; description?: string; actor?: string }) {
  const name = (input.name || '').trim();
  if (!name) badRequest('Group name is required');
  const existing = await one(`SELECT 1 FROM idn_groups WHERE lower(name) = lower($1)`, [name]);
  if (existing) throw new AppError(`Group "${name}" already exists`, 409);
  const actor = input.actor ? await requireUser(input.actor) : null;
  const row = await one<any>(`INSERT INTO idn_groups (name, description) VALUES ($1,$2) RETURNING id, name, description, created_at AS "createdAt"`, [name, input.description || '']);
  await logEvent('group.lifecycle.create', actor?.email || null, name);
  return row!;
}

export async function deleteGroup(idOrName: string | number, actor?: string) {
  const group = await resolveGroup(idOrName);
  await query(`DELETE FROM idn_groups WHERE id = $1`, [group.id]);
  await query(`DELETE FROM idn_app_assignments WHERE target_type = 'group' AND target_id = $1`, [group.name]);
  const actorUser = actor ? await requireUser(actor) : null;
  await logEvent('group.lifecycle.delete', actorUser?.email || null, group.name);
  return { deleted: true, id: group.id, name: group.name };
}

export async function addGroupMember(idOrName: string | number, email: string, actor?: string) {
  const group = await resolveGroup(idOrName);
  const user = await requireUser(email);
  await query(`INSERT INTO idn_group_members (group_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [group.id, user.email]);
  const actorUser = actor ? await requireUser(actor) : null;
  await logEvent('group.user_membership.add', actorUser?.email || null, `${group.name}:${user.email}`);
  return getGroup(group.id);
}

export async function removeGroupMember(idOrName: string | number, email: string, actor?: string) {
  const group = await resolveGroup(idOrName);
  const user = await requireUser(email);
  const row = await one(`DELETE FROM idn_group_members WHERE group_id = $1 AND lower(email) = lower($2) RETURNING email`, [group.id, user.email]);
  if (!row) notFound(`${user.email} as a member of group "${group.name}"`);
  const actorUser = actor ? await requireUser(actor) : null;
  await logEvent('group.user_membership.remove', actorUser?.email || null, `${group.name}:${user.email}`);
  return getGroup(group.id);
}

export async function listApps() {
  return query<any>(
    `SELECT a.id, a.name, a.label, a.category, a.sso_type AS "ssoType", a.status, a.sign_on_url AS "signOnUrl", a.created_at AS "createdAt",
       (SELECT count(*)::int FROM idn_app_assignments x WHERE x.app_id = a.id AND x.target_type = 'user') AS "directUserCount",
       (SELECT count(*)::int FROM idn_app_assignments x WHERE x.app_id = a.id AND x.target_type = 'group') AS "groupCount"
     FROM idn_apps a ORDER BY a.name`,
  );
}

async function resolveApp(idOrName: string | number) {
  const s = String(idOrName ?? '').trim();
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT id, name, label, category, sso_type AS "ssoType", status, sign_on_url AS "signOnUrl" FROM idn_apps WHERE id = $1`, [Number(s)])
    : await one<any>(`SELECT id, name, label, category, sso_type AS "ssoType", status, sign_on_url AS "signOnUrl" FROM idn_apps WHERE lower(name) = lower($1) OR lower(label) = lower($1)`, [s]);
  if (!row) notFound(`App "${s}"`);
  return row;
}

export async function listAppAssignments(appId: string | number) {
  const app = await resolveApp(appId);
  const rows = await query<any>(`SELECT app_id AS "appId", target_type AS "targetType", target_id AS "targetId" FROM idn_app_assignments WHERE app_id = $1 ORDER BY target_type, target_id`, [app.id]);
  const userEmails = rows.filter((r) => r.targetType === 'user').map((r) => r.targetId);
  const people = await userMap(userEmails);
  return {
    app,
    users: rows.filter((r) => r.targetType === 'user').map((r) => ({ email: r.targetId, name: people[r.targetId]?.name || r.targetId })),
    groups: rows.filter((r) => r.targetType === 'group').map((r) => ({ name: r.targetId })),
  };
}

export async function assignApp(input: { appId: string | number; targetType: string; targetId: string; actor?: string }) {
  const app = await resolveApp(input.appId);
  const targetType = (input.targetType || 'user').toLowerCase();
  if (!['user', 'group'].includes(targetType)) badRequest('targetType must be "user" or "group"');
  let targetId: string;
  if (targetType === 'user') targetId = (await requireUser(input.targetId)).email;
  else targetId = (await resolveGroup(input.targetId)).name;
  await query(`INSERT INTO idn_app_assignments (app_id, target_type, target_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [app.id, targetType, targetId]);
  const actorUser = input.actor ? await requireUser(input.actor) : null;
  await logEvent(targetType === 'user' ? 'application.user_membership.add' : 'application.group_membership.add', actorUser?.email || null, `${app.name}:${targetId}`);
  return listAppAssignments(app.id);
}

export async function unassignApp(appId: string | number, targetType: string, targetId: string, actor?: string) {
  const app = await resolveApp(appId);
  const tt = (targetType || 'user').toLowerCase();
  if (!['user', 'group'].includes(tt)) badRequest('targetType must be "user" or "group"');
  const row = await one(`DELETE FROM idn_app_assignments WHERE app_id = $1 AND target_type = $2 AND lower(target_id) = lower($3) RETURNING target_id`, [app.id, tt, targetId]);
  if (!row) notFound(`Assignment of ${targetId} to app "${app.name}"`);
  const actorUser = actor ? await requireUser(actor) : null;
  await logEvent(tt === 'user' ? 'application.user_membership.remove' : 'application.group_membership.remove', actorUser?.email || null, `${app.name}:${row.target_id}`);
  return listAppAssignments(app.id);
}

export async function listEvents(opts: { limit?: number; eventType?: string; actorEmail?: string } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.eventType) {
    params.push(`%${opts.eventType}%`);
    where.push(`event_type ILIKE $${params.length}`);
  }
  if (opts.actorEmail) {
    params.push(opts.actorEmail);
    where.push(`lower(actor_email) = lower($${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 50, 200));
  return query<any>(
    `SELECT id, event_type AS "eventType", actor_email AS "actorEmail", target, outcome, ip, created_at AS "createdAt"
     FROM idn_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
}
