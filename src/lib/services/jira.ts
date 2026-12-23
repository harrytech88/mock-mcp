import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';
import { defaultActor } from '../auth/context';

export const ISSUE_TYPES = ['Task', 'Bug', 'Story', 'Epic', 'Incident', 'Sub-task'] as const;
export const ISSUE_STATUSES = ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'] as const;
export const ISSUE_PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'] as const;

const TRANSITIONS: Record<string, string[]> = {
  'To Do': ['In Progress', 'Blocked', 'Done'],
  'In Progress': ['In Review', 'Blocked', 'To Do', 'Done'],
  'In Review': ['Done', 'In Progress', 'Blocked'],
  'Blocked': ['In Progress', 'To Do'],
  'Done': ['In Progress', 'To Do'],
};

const ISSUE_COLS = `i.id, i.key, i.project_id AS "projectId", i.summary, i.description, i.issue_type AS "issueType",
  i.status, i.priority, i.assignee_email AS "assigneeEmail", i.reporter_email AS "reporterEmail",
  i.labels, i.sprint_id AS "sprintId", i.story_points AS "storyPoints", i.due_date AS "dueDate",
  i.resolution, i.parent_key AS "parentKey", i.created_at AS "createdAt", i.updated_at AS "updatedAt"`;

function checkEnum(value: string, allowed: readonly string[], label: string): string {
  const match = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new AppError(`Invalid ${label} "${value}". Valid values: ${allowed.join(', ')}`, 400);
  return match;
}

function checkDate(v: string | null | undefined, label: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new AppError(`${label} must be YYYY-MM-DD`, 400);
  return v;
}

function cleanLabels(labels: unknown): string[] {
  if (labels === undefined || labels === null) return [];
  if (Array.isArray(labels)) return labels.map((l) => String(l).trim()).filter(Boolean);
  if (typeof labels === 'string') return labels.split(',').map((l) => l.trim()).filter(Boolean);
  throw new AppError('labels must be an array of strings', 400);
}

async function enrich(rows: any[]) {
  const emails = new Set<string>();
  for (const r of rows) {
    if (r.assigneeEmail) emails.add(r.assigneeEmail);
    if (r.reporterEmail) emails.add(r.reporterEmail);
  }
  const people = await userMap([...emails]);
  return rows.map((r) => ({
    ...r,
    assignee: r.assigneeEmail ? { email: r.assigneeEmail, name: people[r.assigneeEmail]?.name || r.assigneeEmail } : null,
    reporter: r.reporterEmail ? { email: r.reporterEmail, name: people[r.reporterEmail]?.name || r.reporterEmail } : null,
  }));
}

export async function listProjects() {
  const rows = await query<any>(
    `SELECT p.id, p.key, p.name, p.description, p.lead_email AS "leadEmail", p.color, p.created_at AS "createdAt",
       (SELECT count(*)::int FROM jira_issues i WHERE i.project_id = p.id) AS "issueCount",
       (SELECT count(*)::int FROM jira_issues i WHERE i.project_id = p.id AND i.status <> 'Done') AS "openCount",
       (SELECT count(*)::int FROM jira_issues i WHERE i.project_id = p.id AND i.status = 'Done') AS "doneCount",
       (SELECT count(*)::int FROM jira_sprints s WHERE s.project_id = p.id AND s.state = 'active') AS "activeSprints"
     FROM jira_projects p ORDER BY p.key`,
  );
  const people = await userMap(rows.map((r) => r.leadEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, lead: r.leadEmail ? { email: r.leadEmail, name: people[r.leadEmail]?.name || r.leadEmail } : null }));
}

export async function getProject(key: string) {
  const project = await one<any>(`SELECT id, key, name, description, lead_email AS "leadEmail", color, issue_seq AS "issueSeq", created_at AS "createdAt" FROM jira_projects WHERE upper(key) = upper($1)`, [key]);
  if (!project) notFound(`Jira project "${key}"`);
  const sprints = await listSprints(project.key);
  const byStatus = await query<{ status: string; count: number }>(`SELECT status, count(*)::int AS count FROM jira_issues WHERE project_id = $1 GROUP BY status`, [project.id]);
  const byType = await query<{ type: string; count: number }>(`SELECT issue_type AS type, count(*)::int AS count FROM jira_issues WHERE project_id = $1 GROUP BY issue_type`, [project.id]);
  return { ...project, sprints, statusCounts: Object.fromEntries(byStatus.map((r) => [r.status, r.count])), typeCounts: Object.fromEntries(byType.map((r) => [r.type, r.count])) };
}

export async function createProject(input: { key: string; name: string; description?: string; leadEmail?: string; color?: string }) {
  const key = (input.key || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) badRequest('Project key must be 2-10 uppercase letters/digits, starting with a letter (e.g. "OPS")');
  if (!input.name || !input.name.trim()) badRequest('Project name is required');
  let leadEmail: string | null = null;
  if (input.leadEmail) leadEmail = (await requireUser(input.leadEmail)).email;
  const existing = await one(`SELECT 1 FROM jira_projects WHERE key = $1`, [key]);
  if (existing) throw new AppError(`Project key "${key}" already exists`, 409);
  const row = await one<any>(
    `INSERT INTO jira_projects (key, name, description, lead_email, color) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, key, name, description, lead_email AS "leadEmail", color, created_at AS "createdAt"`,
    [key, input.name.trim(), input.description || '', leadEmail, input.color || '#0052cc'],
  );
  return row!;
}

export async function listSprints(projectKey?: string) {
  if (projectKey) {
    const p = await one<{ id: number }>(`SELECT id FROM jira_projects WHERE upper(key)=upper($1)`, [projectKey]);
    if (!p) notFound(`Jira project "${projectKey}"`);
    return query(`SELECT s.id, s.project_id AS "projectId", p.key AS "projectKey", s.name, s.goal, s.state, s.start_date AS "startDate", s.end_date AS "endDate",
        (SELECT count(*)::int FROM jira_issues i WHERE i.sprint_id = s.id) AS "issueCount"
      FROM jira_sprints s JOIN jira_projects p ON p.id = s.project_id WHERE s.project_id = $1 ORDER BY s.start_date NULLS LAST, s.id`, [p.id]);
  }
  return query(`SELECT s.id, s.project_id AS "projectId", p.key AS "projectKey", s.name, s.goal, s.state, s.start_date AS "startDate", s.end_date AS "endDate",
      (SELECT count(*)::int FROM jira_issues i WHERE i.sprint_id = s.id) AS "issueCount"
    FROM jira_sprints s JOIN jira_projects p ON p.id = s.project_id ORDER BY p.key, s.start_date NULLS LAST, s.id`);
}

export async function searchIssues(opts: {
  project?: string;
  status?: string;
  assignee?: string;
  reporter?: string;
  type?: string;
  priority?: string;
  label?: string;
  sprintId?: number;
  q?: string;
  limit?: number;
  offset?: number;
  orderBy?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.project) {
    params.push(opts.project);
    where.push(`upper(p.key) = upper($${params.length})`);
  }
  if (opts.status) {
    const statuses = String(opts.status).split(',').map((s) => checkEnum(s.trim(), ISSUE_STATUSES, 'status'));
    params.push(statuses);
    where.push(`i.status = ANY($${params.length})`);
  }
  if (opts.type) {
    const types = String(opts.type).split(',').map((s) => checkEnum(s.trim(), ISSUE_TYPES, 'issue type'));
    params.push(types);
    where.push(`i.issue_type = ANY($${params.length})`);
  }
  if (opts.priority) {
    params.push(checkEnum(opts.priority, ISSUE_PRIORITIES, 'priority'));
    where.push(`i.priority = $${params.length}`);
  }
  if (opts.assignee) {
    if (opts.assignee === 'unassigned') {
      where.push('i.assignee_email IS NULL');
    } else if (opts.assignee === 'me') {
      params.push(defaultActor());
      where.push(`lower(i.assignee_email) = lower($${params.length})`);
    } else {
      params.push(opts.assignee);
      where.push(`lower(i.assignee_email) = lower($${params.length})`);
    }
  }
  if (opts.reporter) {
    params.push(opts.reporter);
    where.push(`lower(i.reporter_email) = lower($${params.length})`);
  }
  if (opts.label) {
    if (isSqlite()) {
      params.push(opts.label);
      where.push(`EXISTS (SELECT 1 FROM json_each(i.labels) WHERE json_each.value = $${params.length})`);
    } else {
      params.push(JSON.stringify([opts.label]));
      where.push(`i.labels @> $${params.length}::jsonb`);
    }
  }
  if (opts.sprintId !== undefined) {
    params.push(opts.sprintId);
    where.push(`i.sprint_id = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(i.summary ILIKE $${params.length} OR i.description ILIKE $${params.length} OR i.key ILIKE $${params.length})`);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const orderSql =
    opts.orderBy === 'priority'
      ? `CASE i.priority WHEN 'Highest' THEN 1 WHEN 'High' THEN 2 WHEN 'Medium' THEN 3 WHEN 'Low' THEN 4 ELSE 5 END, i.updated_at DESC`
      : opts.orderBy === 'created'
        ? 'i.created_at DESC'
        : 'i.updated_at DESC';
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const totalRow = await one<{ total: number }>(
    `SELECT count(*)::int AS total FROM jira_issues i JOIN jira_projects p ON p.id = i.project_id ${whereSql}`,
    params,
  );
  params.push(limit, offset);
  const rows = await query<any>(
    `SELECT ${ISSUE_COLS}, p.key AS "projectKey", p.name AS "projectName", s.name AS "sprintName",
       (SELECT count(*)::int FROM jira_comments c WHERE c.issue_key = i.key) AS "commentCount"
     FROM jira_issues i JOIN jira_projects p ON p.id = i.project_id
     LEFT JOIN jira_sprints s ON s.id = i.sprint_id
     ${whereSql} ORDER BY ${orderSql} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { total: totalRow?.total ?? 0, limit, offset, issues: await enrich(rows) };
}

export async function getIssue(key: string) {
  const row = await one<any>(
    `SELECT ${ISSUE_COLS}, p.key AS "projectKey", p.name AS "projectName", p.color AS "projectColor", s.name AS "sprintName"
     FROM jira_issues i JOIN jira_projects p ON p.id = i.project_id
     LEFT JOIN jira_sprints s ON s.id = i.sprint_id WHERE upper(i.key) = upper($1)`,
    [key],
  );
  if (!row) notFound(`Jira issue "${key}"`);
  const [issue] = await enrich([row]);
  const comments = await query<any>(`SELECT id, issue_key AS "issueKey", author_email AS "authorEmail", body, created_at AS "createdAt" FROM jira_comments WHERE issue_key = $1 ORDER BY created_at ASC`, [issue.key]);
  const history = await query<any>(`SELECT id, actor_email AS "actorEmail", field, from_value AS "fromValue", to_value AS "toValue", created_at AS "createdAt" FROM jira_history WHERE issue_key = $1 ORDER BY created_at DESC LIMIT 50`, [issue.key]);
  const people = await userMap([...comments.map((c) => c.authorEmail), ...history.map((h) => h.actorEmail)].filter(Boolean));
  const subtasks = await query<any>(`SELECT ${ISSUE_COLS} FROM jira_issues i WHERE i.parent_key = $1 ORDER BY i.key`, [issue.key]);
  return {
    ...issue,
    comments: comments.map((c) => ({ ...c, author: { email: c.authorEmail, name: people[c.authorEmail]?.name || c.authorEmail } })),
    history: history.map((h) => ({ ...h, actor: h.actorEmail ? { email: h.actorEmail, name: people[h.actorEmail]?.name || h.actorEmail } : null })),
    subtasks: await enrich(subtasks),
  };
}

export async function createIssue(input: {
  project: string;
  summary: string;
  description?: string;
  issueType?: string;
  priority?: string;
  assigneeEmail?: string | null;
  reporterEmail?: string;
  labels?: unknown;
  sprintId?: number | null;
  storyPoints?: number | null;
  dueDate?: string | null;
  parentKey?: string | null;
  actor?: string;
}) {
  if (!input.project) badRequest('project is required (project key, e.g. "OPS")');
  if (!input.summary || !input.summary.trim()) badRequest('summary is required');
  const project = await one<{ id: number; key: string }>(`SELECT id, key FROM jira_projects WHERE upper(key) = upper($1)`, [input.project]);
  if (!project) notFound(`Jira project "${input.project}"`);
  const issueType = input.issueType ? checkEnum(input.issueType, ISSUE_TYPES, 'issue type') : 'Task';
  const priority = input.priority ? checkEnum(input.priority, ISSUE_PRIORITIES, 'priority') : 'Medium';
  const reporter = await requireUser(input.reporterEmail || input.actor);
  let assigneeEmail: string | null = null;
  if (input.assigneeEmail) assigneeEmail = (await requireUser(input.assigneeEmail)).email;
  let sprintId: number | null = null;
  if (input.sprintId != null) {
    const sprint = await one<{ id: number; project_id: number }>(`SELECT id, project_id FROM jira_sprints WHERE id = $1`, [input.sprintId]);
    if (!sprint || sprint.project_id !== project.id) badRequest(`Sprint ${input.sprintId} does not belong to project ${project.key}`);
    sprintId = sprint.id;
  }
  if (input.storyPoints != null && (!Number.isInteger(Number(input.storyPoints)) || Number(input.storyPoints) < 0)) badRequest('storyPoints must be a non-negative integer');
  if (input.parentKey) {
    const parent = await one(`SELECT 1 FROM jira_issues WHERE upper(key) = upper($1)`, [input.parentKey]);
    if (!parent) notFound(`Parent issue "${input.parentKey}"`);
  }
  const dueDate = checkDate(input.dueDate, 'dueDate');

  const created = await tx(async (client) => {
    const seqRes = await client.query<{ issue_seq: number }>(`UPDATE jira_projects SET issue_seq = issue_seq + 1 WHERE id = $1 RETURNING issue_seq`, [project.id]);
    const seq = seqRes.rows[0].issue_seq;
    const key = `${project.key}-${seq}`;
    const ins = await client.query(
      `INSERT INTO jira_issues (key, project_id, summary, description, issue_type, status, priority, assignee_email, reporter_email, labels, sprint_id, story_points, due_date, parent_key)
       VALUES ($1,$2,$3,$4,$5,'To Do',$6,$7,$8,$9::jsonb,$10,$11,$12,$13) RETURNING key`,
      [key, project.id, input.summary.trim(), input.description || '', issueType, priority, assigneeEmail, reporter.email, JSON.stringify(cleanLabels(input.labels)), sprintId, input.storyPoints ?? null, dueDate, input.parentKey ? input.parentKey.toUpperCase() : null],
    );
    await client.query(
      `INSERT INTO jira_history (issue_key, actor_email, field, from_value, to_value) VALUES ($1,$2,'created',NULL,$3)`,
      [key, reporter.email, `${issueType} in ${project.key}`],
    );
    return ins.rows[0].key as string;
  });
  return getIssue(created);
}

export async function updateIssue(
  key: string,
  patch: {
    summary?: string;
    description?: string;
    issueType?: string;
    priority?: string;
    assigneeEmail?: string | null;
    labels?: unknown;
    sprintId?: number | null;
    storyPoints?: number | null;
    dueDate?: string | null;
    parentKey?: string | null;
    status?: string;
    resolution?: string | null;
    actor?: string;
  },
) {
  const actor = await requireUser(patch.actor);
  const existing = await one<any>(`SELECT ${ISSUE_COLS} FROM jira_issues i WHERE upper(i.key) = upper($1)`, [key]);
  if (!existing) notFound(`Jira issue "${key}"`);

  const sets: string[] = [];
  const params: unknown[] = [];
  const changes: { field: string; from: string | null; to: string | null }[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };

  if (patch.summary !== undefined) {
    if (!patch.summary.trim()) badRequest('summary cannot be empty');
    if (patch.summary !== existing.summary) {
      changes.push({ field: 'summary', from: existing.summary, to: patch.summary });
      set('summary', patch.summary.trim());
    }
  }
  if (patch.description !== undefined && patch.description !== existing.description) {
    changes.push({ field: 'description', from: existing.description, to: patch.description });
    set('description', patch.description);
  }
  if (patch.issueType !== undefined) {
    const v = checkEnum(patch.issueType, ISSUE_TYPES, 'issue type');
    if (v !== existing.issueType) {
      changes.push({ field: 'issueType', from: existing.issueType, to: v });
      set('issue_type', v);
    }
  }
  if (patch.priority !== undefined) {
    const v = checkEnum(patch.priority, ISSUE_PRIORITIES, 'priority');
    if (v !== existing.priority) {
      changes.push({ field: 'priority', from: existing.priority, to: v });
      set('priority', v);
    }
  }
  if (patch.assigneeEmail !== undefined) {
    let v: string | null = null;
    if (patch.assigneeEmail) v = (await requireUser(patch.assigneeEmail)).email;
    if (v !== existing.assigneeEmail) {
      changes.push({ field: 'assignee', from: existing.assigneeEmail, to: v });
      set('assignee_email', v);
    }
  }
  if (patch.labels !== undefined) {
    const labels = cleanLabels(patch.labels);
    if (JSON.stringify(labels) !== JSON.stringify(existing.labels)) {
      changes.push({ field: 'labels', from: JSON.stringify(existing.labels), to: JSON.stringify(labels) });
      set('labels', JSON.stringify(labels));
    }
  }
  if (patch.sprintId !== undefined) {
    let sprintId: number | null = patch.sprintId;
    if (sprintId != null) {
      const sprint = await one<{ project_id: number }>(`SELECT project_id FROM jira_sprints WHERE id = $1`, [sprintId]);
      if (!sprint || sprint.project_id !== existing.projectId) badRequest(`Sprint ${sprintId} does not belong to this project`);
    }
    if (sprintId !== existing.sprintId) {
      changes.push({ field: 'sprint', from: existing.sprintId ? String(existing.sprintId) : null, to: sprintId ? String(sprintId) : null });
      set('sprint_id', sprintId);
    }
  }
  if (patch.storyPoints !== undefined) {
    if (patch.storyPoints != null && (!Number.isInteger(Number(patch.storyPoints)) || Number(patch.storyPoints) < 0)) badRequest('storyPoints must be a non-negative integer');
    if (patch.storyPoints !== existing.storyPoints) {
      changes.push({ field: 'storyPoints', from: existing.storyPoints != null ? String(existing.storyPoints) : null, to: patch.storyPoints != null ? String(patch.storyPoints) : null });
      set('story_points', patch.storyPoints);
    }
  }
  if (patch.dueDate !== undefined) {
    const v = checkDate(patch.dueDate, 'dueDate');
    if (v !== existing.dueDate) {
      changes.push({ field: 'dueDate', from: existing.dueDate, to: v });
      set('due_date', v);
    }
  }
  if (patch.parentKey !== undefined) {
    let v: string | null = patch.parentKey ? patch.parentKey.toUpperCase() : null;
    if (v) {
      if (v === existing.key) badRequest('An issue cannot be its own parent');
      const parent = await one(`SELECT 1 FROM jira_issues WHERE upper(key) = upper($1)`, [v]);
      if (!parent) notFound(`Parent issue "${v}"`);
    }
    if (v !== existing.parentKey) {
      changes.push({ field: 'parent', from: existing.parentKey, to: v });
      set('parent_key', v);
    }
  }
  if (patch.status !== undefined) {
    const status = checkEnum(patch.status, ISSUE_STATUSES, 'status');
    if (status !== existing.status) {
      const allowed = TRANSITIONS[existing.status] || [];
      if (!allowed.includes(status)) throw new AppError(`Cannot move ${existing.key} from "${existing.status}" to "${status}". Allowed: ${allowed.join(', ')}`, 400);
      changes.push({ field: 'status', from: existing.status, to: status });
      set('status', status);
      if (status === 'Done' && patch.resolution === undefined) {
        set('resolution', 'Done');
      }
    }
  }
  if (patch.resolution !== undefined && patch.resolution !== existing.resolution) {
    changes.push({ field: 'resolution', from: existing.resolution, to: patch.resolution });
    set('resolution', patch.resolution);
  }
  if (!changes.length) return getIssue(existing.key);

  sets.push('updated_at = now()');
  params.push(existing.key);
  await tx(async (client) => {
    await client.query(`UPDATE jira_issues SET ${sets.join(', ')} WHERE key = $${params.length}`, params);
    for (const c of changes) {
      await client.query(`INSERT INTO jira_history (issue_key, actor_email, field, from_value, to_value) VALUES ($1,$2,$3,$4,$5)`, [existing.key, actor.email, c.field, c.from, c.to]);
    }
  });
  return getIssue(existing.key);
}

export async function transitionIssue(key: string, status: string, actor?: string, resolution?: string) {
  const issue = await updateIssue(key, { status, resolution, actor });
  return { key: issue.key, status: issue.status, resolution: issue.resolution, updatedAt: issue.updatedAt, issue };
}

export async function assignIssue(key: string, assigneeEmail: string | null, actor?: string) {
  return updateIssue(key, { assigneeEmail, actor });
}

export async function addComment(key: string, body: string, author?: string) {
  if (!body || !body.trim()) badRequest('Comment body is required');
  const issue = await one<{ key: string }>(`SELECT key FROM jira_issues WHERE upper(key) = upper($1)`, [key]);
  if (!issue) notFound(`Jira issue "${key}"`);
  const user = await requireUser(author);
  const row = await one<any>(
    `INSERT INTO jira_comments (issue_key, author_email, body) VALUES ($1,$2,$3)
     RETURNING id, issue_key AS "issueKey", author_email AS "authorEmail", body, created_at AS "createdAt"`,
    [issue.key, user.email, body.trim()],
  );
  await query(`UPDATE jira_issues SET updated_at = now() WHERE key = $1`, [issue.key]);
  return { ...row, author: { email: user.email, name: user.name } };
}

export async function deleteIssue(key: string) {
  const row = await one<{ key: string }>(`DELETE FROM jira_issues WHERE upper(key) = upper($1) RETURNING key`, [key]);
  if (!row) notFound(`Jira issue "${key}"`);
  return { deleted: true, key: row.key };
}

