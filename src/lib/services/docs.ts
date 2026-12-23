import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

const PAGE_COLS = `p.id, p.space_id AS "spaceId", p.parent_id AS "parentId", p.title, p.body, p.status, p.version,
  p.author_email AS "authorEmail", p.last_editor_email AS "lastEditorEmail", p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

const EXCERPT_200 = isSqlite()
  ? `substr(replace(replace(replace(p.body, char(10), ' '), char(13), ' '), char(9), ' '), 1, 200) AS excerpt`
  : `left(regexp_replace(regexp_replace(p.body, '[#*>' || chr(96) || ']', '', 'g'), E'\\s+', ' ', 'g'), 200) AS excerpt`;
const EXCERPT_240 = isSqlite()
  ? `substr(replace(replace(replace(p.body, char(10), ' '), char(13), ' '), char(9), ' '), 1, 240) AS excerpt`
  : `left(regexp_replace(regexp_replace(p.body, '[#*>' || chr(96) || ']', '', 'g'), E'\\s+', ' ', 'g'), 240) AS excerpt`;

function cleanStatus(status?: string): string {
  const s = (status || 'current').toLowerCase();
  if (!['current', 'draft', 'archived'].includes(s)) badRequest('status must be current, draft or archived');
  return s;
}

async function resolveSpace(keyOrId: string | number) {
  const s = String(keyOrId ?? '').trim();
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT id, key, name, description, color, created_at AS "createdAt" FROM doc_spaces WHERE id = $1`, [Number(s)])
    : await one<any>(`SELECT id, key, name, description, color, created_at AS "createdAt" FROM doc_spaces WHERE upper(key) = upper($1) OR lower(name) = lower($1)`, [s]);
  if (!row) notFound(`Confluence space "${s}"`);
  return row;
}

export async function listSpaces() {
  return query<any>(
    `SELECT s.id, s.key, s.name, s.description, s.color, s.created_at AS "createdAt",
       (SELECT count(*)::int FROM doc_pages p WHERE p.space_id = s.id) AS "pageCount",
       (SELECT max(p.updated_at) FROM doc_pages p WHERE p.space_id = s.id) AS "lastUpdatedAt"
     FROM doc_spaces s ORDER BY s.id`,
  );
}

export async function createSpace(input: { key: string; name: string; description?: string; color?: string }) {
  const key = (input.key || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,14}$/.test(key)) badRequest('Space key must be 2-15 uppercase letters/digits, starting with a letter');
  if (!input.name || !input.name.trim()) badRequest('Space name is required');
  const existing = await one(`SELECT 1 FROM doc_spaces WHERE key = $1`, [key]);
  if (existing) throw new AppError(`Space "${key}" already exists`, 409);
  const row = await one<any>(
    `INSERT INTO doc_spaces (key, name, description, color) VALUES ($1,$2,$3,$4)
     RETURNING id, key, name, description, color, created_at AS "createdAt"`,
    [key, input.name.trim(), input.description || '', input.color || '#0052cc'],
  );
  return row!;
}

async function pageShape(rows: any[]) {
  const people = await userMap(rows.flatMap((r) => [r.authorEmail, r.lastEditorEmail]).filter(Boolean));
  return rows.map((r) => ({
    ...r,
    authorName: r.authorEmail ? people[r.authorEmail]?.name || r.authorEmail : null,
    lastEditorName: r.lastEditorEmail ? people[r.lastEditorEmail]?.name || r.lastEditorEmail : null,
  }));
}

export async function listPages(opts: { space?: string; parentId?: number; q?: string; status?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.space) {
    const space = await resolveSpace(opts.space);
    params.push(space.id);
    where.push(`p.space_id = $${params.length}`);
  }
  if (opts.parentId != null) {
    params.push(opts.parentId);
    where.push(`p.parent_id = $${params.length}`);
  }
  if (opts.status) {
    params.push(cleanStatus(opts.status));
    where.push(`p.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(p.title ILIKE $${params.length} OR p.body ILIKE $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT p.id, p.space_id AS "spaceId", p.parent_id AS "parentId", p.title, p.status, p.version,
       p.author_email AS "authorEmail", p.last_editor_email AS "lastEditorEmail", p.created_at AS "createdAt", p.updated_at AS "updatedAt",
       s.key AS "spaceKey", s.name AS "spaceName", s.color AS "spaceColor",
       ${EXCERPT_200},
       (SELECT count(*)::int FROM doc_pages c WHERE c.parent_id = p.id) AS "childCount",
       (SELECT count(*)::int FROM doc_comments c WHERE c.page_id = p.id) AS "commentCount"
     FROM doc_pages p JOIN doc_spaces s ON s.id = p.space_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY s.key, p.updated_at DESC LIMIT $${params.length}`,
    params,
  );
  return pageShape(rows);
}

export async function getPage(id: number) {
  const row = await one<any>(
    `SELECT ${PAGE_COLS}, s.key AS "spaceKey", s.name AS "spaceName", s.color AS "spaceColor"
     FROM doc_pages p JOIN doc_spaces s ON s.id = p.space_id WHERE p.id = $1`,
    [id],
  );
  if (!row) notFound(`Page ${id}`);
  const [page] = await pageShape([row]);
  const comments = await query<any>(`SELECT id, page_id AS "pageId", author_email AS "authorEmail", body, created_at AS "createdAt" FROM doc_comments WHERE page_id = $1 ORDER BY created_at ASC`, [id]);
  const people = await userMap(comments.map((c) => c.authorEmail).filter(Boolean));
  const children = await query<any>(`SELECT id, title, status, version, updated_at AS "updatedAt" FROM doc_pages WHERE parent_id = $1 ORDER BY title`, [id]);
  const versions = await query<any>(`SELECT version, title, author_email AS "authorEmail", created_at AS "createdAt" FROM doc_page_versions WHERE page_id = $1 ORDER BY version DESC`, [id]);
  return {
    ...page,
    children,
    versions: versions.map((v) => ({ ...v, authorName: v.authorEmail ? people[v.authorEmail]?.name || v.authorEmail : null })),
    comments: comments.map((c) => ({ ...c, authorName: people[c.authorEmail]?.name || c.authorEmail })),
  };
}

export async function createPage(input: { space: string; title: string; body?: string; parentId?: number | null; author?: string; status?: string }) {
  if (!input.space) badRequest('space (space key) is required');
  if (!input.title || !input.title.trim()) badRequest('title is required');
  const space = await resolveSpace(input.space);
  const author = await requireUser(input.author);
  const status = cleanStatus(input.status);
  if (input.parentId != null) {
    const parent = await one<{ id: number; space_id: number }>(`SELECT id, space_id FROM doc_pages WHERE id = $1`, [input.parentId]);
    if (!parent || parent.space_id !== space.id) badRequest(`Parent page ${input.parentId} does not exist in space ${space.key}`);
  }
  const body = input.body || '';
  const id = await tx(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO doc_pages (space_id, parent_id, title, body, status, version, author_email, last_editor_email)
       VALUES ($1,$2,$3,$4,$5,1,$6,$6) RETURNING id`,
      [space.id, input.parentId ?? null, input.title.trim(), body, status, author.email],
    );
    await client.query(`INSERT INTO doc_page_versions (page_id, version, title, body, author_email) VALUES ($1,1,$2,$3,$4)`, [ins.rows[0].id, input.title.trim(), body, author.email]);
    return ins.rows[0].id;
  });
  return getPage(id);
}

export async function updatePage(id: number, patch: { title?: string; body?: string; status?: string; actor?: string; comment?: string }) {
  const existing = await one<any>(`SELECT ${PAGE_COLS} FROM doc_pages p WHERE p.id = $1`, [id]);
  if (!existing) notFound(`Page ${id}`);
  const actor = await requireUser(patch.actor);
  const title = patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!title) badRequest('title cannot be empty');
  const body = patch.body !== undefined ? patch.body : existing.body;
  const status = patch.status !== undefined ? cleanStatus(patch.status) : existing.status;
  if (title === existing.title && body === existing.body && status === existing.status) {
    return getPage(id);
  }
  const version = existing.version + 1;
  await tx(async (client) => {
    await client.query(
      `UPDATE doc_pages SET title=$2, body=$3, status=$4, version=$5, last_editor_email=$6, updated_at=now() WHERE id=$1`,
      [id, title, body, status, version, actor.email],
    );
    await client.query(
      `INSERT INTO doc_page_versions (page_id, version, title, body, author_email) VALUES ($1,$2,$3,$4,$5)`,
      [id, version, title, body, actor.email],
    );
  });
  return getPage(id);
}

export async function deletePage(id: number) {
  const row = await one<{ id: number; title: string }>(`DELETE FROM doc_pages WHERE id = $1 RETURNING id, title`, [id]);
  if (!row) notFound(`Page ${id}`);
  return { deleted: true, id: row.id, title: row.title };
}

export async function addPageComment(pageId: number, body: string, author?: string) {
  if (!body || !body.trim()) badRequest('Comment body is required');
  const page = await one(`SELECT id FROM doc_pages WHERE id = $1`, [pageId]);
  if (!page) notFound(`Page ${pageId}`);
  const user = await requireUser(author);
  const row = await one<any>(
    `INSERT INTO doc_comments (page_id, author_email, body) VALUES ($1,$2,$3)
     RETURNING id, page_id AS "pageId", author_email AS "authorEmail", body, created_at AS "createdAt"`,
    [pageId, user.email, body.trim()],
  );
  return { ...row, authorName: user.name };
}

export async function listPageVersions(pageId: number) {
  const page = await one(`SELECT id FROM doc_pages WHERE id = $1`, [pageId]);
  if (!page) notFound(`Page ${pageId}`);
  const rows = await query<any>(`SELECT version, title, author_email AS "authorEmail", created_at AS "createdAt", length(body) AS "bodyLength" FROM doc_page_versions WHERE page_id = $1 ORDER BY version DESC`, [pageId]);
  return pageShape(rows);
}

export async function getPageVersion(pageId: number, version: number) {
  const row = await one<any>(
    `SELECT page_id AS "pageId", version, title, body, author_email AS "authorEmail", created_at AS "createdAt" FROM doc_page_versions WHERE page_id = $1 AND version = $2`,
    [pageId, version],
  );
  if (!row) notFound(`Version ${version} of page ${pageId}`);
  return row;
}

export async function searchPages(opts: { q: string; limit?: number }) {
  if (!opts.q || !opts.q.trim()) badRequest('q is required');
  const rows = await query<any>(
    `SELECT p.id, p.title, p.status, p.version, p.updated_at AS "updatedAt", s.key AS "spaceKey", s.name AS "spaceName",
       ${EXCERPT_240}
     FROM doc_pages p JOIN doc_spaces s ON s.id = p.space_id
     WHERE p.title ILIKE $1 OR p.body ILIKE $1
     ORDER BY (p.title ILIKE $1) DESC, p.updated_at DESC LIMIT $2`,
    [`%${opts.q.trim()}%`, Math.min(opts.limit ?? 20, 100)],
  );
  return { q: opts.q, total: rows.length, pages: rows };
}
