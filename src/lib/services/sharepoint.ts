import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB mock limit

const SEARCH_SNIPPET = isSqlite()
  ? `substr(replace(replace(replace(coalesce(i.content, ''), char(10), ' '), char(13), ' '), char(9), ' '), 1, 220) AS snippet`
  : `left(regexp_replace(coalesce(i.content, ''), E'\\s+', ' ', 'g'), 220) AS snippet`;

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', xml: 'application/xml',
  html: 'text/html', css: 'text/css', js: 'text/javascript', ts: 'text/typescript', yml: 'text/yaml', yaml: 'text/yaml',
  log: 'text/plain', sql: 'text/plain', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', svg: 'image/svg+xml', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function cleanName(name: string): string {
  const n = (name || '').trim();
  if (!n) badRequest('Name is required');
  if (n.includes('/') || n.includes('\\') || n === '.' || n === '..') badRequest('Name cannot contain slashes or be "." / ".."');
  if (n.length > 200) badRequest('Name is too long (max 200 chars)');
  return n;
}

function cleanTags(tags: unknown): string[] {
  if (tags === undefined || tags === null) return [];
  if (Array.isArray(tags)) return tags.map(String).map((t) => t.trim()).filter(Boolean);
  if (typeof tags === 'string') return tags.split(',').map((t) => t.trim()).filter(Boolean);
  throw new AppError('tags must be an array of strings', 400);
}

function sizeOf(content: string, encoding: string): number {
  const bytes: number = encoding === 'base64' ? Buffer.from(content || '', 'base64').length : Buffer.byteLength(content || '', 'utf8');
  if (bytes > MAX_BYTES) throw new AppError(`File too large for the mock (${bytes} bytes). Maximum is ${MAX_BYTES} bytes (2 MB).`, 413);
  return bytes;
}

const ITEM_COLS = `i.id, i.site_id AS "siteId", i.parent_id AS "parentId", i.name, i.kind, i.mime_type AS "mimeType",
  i.encoding, i.size, i.version, i.created_by AS "createdBy", i.modified_by AS "modifiedBy", i.description,
  i.tags, i.is_deleted AS "isDeleted", i.created_at AS "createdAt", i.updated_at AS "updatedAt"`;

async function itemPath(id: number): Promise<string> {
  const rows = await query<{ id: number; name: string }>(
    `WITH RECURSIVE tree AS (
       SELECT id, parent_id, name, 0 AS depth FROM sp_items WHERE id = $1
       UNION ALL
       SELECT p.id, p.parent_id, p.name, t.depth + 1 FROM sp_items p JOIN tree t ON p.id = t.parent_id
     ) SELECT id, name FROM tree ORDER BY depth DESC`,
    [id],
  );
  return '/' + rows.map((r) => r.name).join('/');
}

async function pathForItems(ids: number[]): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  for (const id of ids) out[id] = await itemPath(id);
  return out;
}

async function resolveSite(opts: { siteId?: number; site?: string }): Promise<any> {
  if (opts.siteId != null) {
    const s = await one(`SELECT id, name, slug, description, owner_email AS "ownerEmail", color, created_at AS "createdAt" FROM sp_sites WHERE id = $1`, [opts.siteId]);
    if (!s) notFound(`SharePoint site ${opts.siteId}`);
    return s;
  }
  if (opts.site) {
    const s = await one(`SELECT id, name, slug, description, owner_email AS "ownerEmail", color, created_at AS "createdAt" FROM sp_sites WHERE lower(slug) = lower($1) OR lower(name) = lower($1)`, [opts.site]);
    if (!s) notFound(`SharePoint site "${opts.site}"`);
    return s;
  }
  badRequest('siteId or site (slug) is required');
}

/** Resolve a folder from folderId or a path like "/Policies/2026" ("" or "/" = site root → null). */
async function resolveFolder(siteId: number, opts: { folderId?: number; path?: string }): Promise<{ id: number | null; name: string; path: string } | null> {
  if (opts.folderId != null) {
    const folder = await one<any>(`SELECT id, name, kind FROM sp_items WHERE id = $1 AND site_id = $2 AND NOT is_deleted`, [opts.folderId, siteId]);
    if (!folder) notFound(`Folder ${opts.folderId}`);
    if (folder.kind !== 'folder') badRequest(`Item ${opts.folderId} ("${folder.name}") is a file, not a folder`);
    return { id: folder.id, name: folder.name, path: await itemPath(folder.id) };
  }
  const raw = (opts.path || '').trim();
  if (!raw || raw === '/') return { id: null, name: 'Root', path: '/' };
  const segments = raw.split('/').map((s) => s.trim()).filter(Boolean);
  let parentId: number | null = null;
  for (const seg of segments) {
    const folder: any = await one(
      `SELECT id, name, kind FROM sp_items WHERE site_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND lower(name) = lower($3) AND NOT is_deleted`,
      [siteId, parentId, seg],
    );
    if (!folder) notFound(`Path segment "${seg}" in "${raw}"`);
    if (folder.kind !== 'folder') badRequest(`"${seg}" is a file, not a folder`);
    parentId = folder.id;
  }
  const final = await one<any>(`SELECT id, name FROM sp_items WHERE id = $1`, [parentId]);
  return { id: final.id, name: final.name, path: await itemPath(final.id) };
}

export async function listSites() {
  const rows = await query<any>(
    `SELECT s.id, s.name, s.slug, s.description, s.owner_email AS "ownerEmail", s.color, s.created_at AS "createdAt",
       (SELECT count(*)::int FROM sp_items i WHERE i.site_id = s.id AND NOT i.is_deleted AND i.kind = 'file') AS "fileCount",
       (SELECT count(*)::int FROM sp_items i WHERE i.site_id = s.id AND NOT i.is_deleted AND i.kind = 'folder') AS "folderCount",
       (SELECT coalesce(sum(i.size),0)::bigint FROM sp_items i WHERE i.site_id = s.id AND NOT i.is_deleted AND i.kind = 'file') AS "totalSize"
     FROM sp_sites s ORDER BY s.id`,
  );
  const people = await userMap(rows.map((r) => r.ownerEmail).filter(Boolean));
  return rows.map((r) => ({ ...r, totalSize: Number(r.totalSize), owner: r.ownerEmail ? { email: r.ownerEmail, name: people[r.ownerEmail]?.name || r.ownerEmail } : null }));
}

export async function createSite(input: { name: string; slug?: string; description?: string; ownerEmail?: string; color?: string }) {
  if (!input.name || !input.name.trim()) badRequest('Site name is required');
  const slug = (input.slug || input.name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!slug) badRequest('Could not derive a slug from name');
  const existing = await one(`SELECT 1 FROM sp_sites WHERE slug = $1`, [slug]);
  if (existing) throw new AppError(`Site slug "${slug}" already exists`, 409);
  const owner = await requireUser(input.ownerEmail);
  const row = await one<any>(
    `INSERT INTO sp_sites (name, slug, description, owner_email, color) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, name, slug, description, owner_email AS "ownerEmail", color, created_at AS "createdAt"`,
    [input.name.trim(), slug, input.description || '', owner.email, input.color || '#03787c'],
  );
  return row!;
}

export async function listItems(opts: { siteId?: number; site?: string; folderId?: number; path?: string }) {
  const site = await resolveSite(opts);
  const folder = await resolveFolder(site.id, opts);
  const rows = await query<any>(
    `SELECT ${ITEM_COLS},
       (SELECT count(*)::int FROM sp_items c WHERE c.parent_id = i.id AND NOT c.is_deleted) AS "childCount",
       (i.content IS NOT NULL) AS "hasContent"
     FROM sp_items i
     WHERE i.site_id = $1 AND i.parent_id IS NOT DISTINCT FROM $2 AND NOT i.is_deleted
     ORDER BY (i.kind = 'folder') DESC, lower(i.name)`,
    [site.id, folder ? folder.id : null],
  );
  const items = rows.map((r) => ({ ...r, path: `${folder ? (folder.path === '/' ? '' : folder.path) : ''}/${r.name}` }));
  const breadcrumbs: { id: number | null; name: string; path: string }[] = [{ id: null, name: 'Root', path: '/' }];
  if (folder && folder.id) {
    const chain = await query<{ id: number; name: string }>(
      `WITH RECURSIVE tree AS (
         SELECT id, parent_id, name, 0 AS depth FROM sp_items WHERE id = $1
         UNION ALL SELECT p.id, p.parent_id, p.name, t.depth + 1 FROM sp_items p JOIN tree t ON p.id = t.parent_id
       ) SELECT id, name FROM tree ORDER BY depth DESC`,
      [folder.id],
    );
    let acc = '';
    for (const c of chain) {
      acc += '/' + c.name;
      breadcrumbs.push({ id: c.id, name: c.name, path: acc });
    }
  }
  return { site, folder: folder ? { id: folder.id, name: folder.name, path: folder.path } : { id: null, name: 'Root', path: '/' }, breadcrumbs, items };
}

export async function getItem(id: number) {
  const row = await one<any>(
    `SELECT ${ITEM_COLS}, (i.content IS NOT NULL) AS "hasContent",
       s.name AS "siteName", s.slug AS "siteSlug"
     FROM sp_items i JOIN sp_sites s ON s.id = i.site_id WHERE i.id = $1`,
    [id],
  );
  if (!row) notFound(`SharePoint item ${id}`);
  const shares = await listShares(id);
  const versions = await one<{ count: number }>(`SELECT count(*)::int AS count FROM sp_versions WHERE item_id = $1`, [id]);
  const chain = await query<{ id: number; name: string; kind: string }>(
    `WITH RECURSIVE tree AS (
       SELECT id, parent_id, name, kind, 0 AS depth FROM sp_items WHERE id = $1
       UNION ALL SELECT p.id, p.parent_id, p.name, p.kind, t.depth + 1 FROM sp_items p JOIN tree t ON p.id = t.parent_id
     ) SELECT id, name, kind FROM tree ORDER BY depth DESC`,
    [id],
  );
  let acc = '';
  const breadcrumbs = chain.map((c) => {
    acc += '/' + c.name;
    return { id: c.id, name: c.name, kind: c.kind, path: acc };
  });
  const { encoding, ...rest } = row;
  return { ...rest, path: acc, breadcrumbs, shares, versionCount: versions?.count ?? 0 };
}

export async function readFile(opts: { itemId?: number; siteId?: number; site?: string; path?: string }) {
  let row: any = null;
  if (opts.itemId != null) {
    row = await one<any>(`SELECT ${ITEM_COLS}, i.content FROM sp_items i WHERE i.id = $1`, [opts.itemId]);
    if (!row) notFound(`SharePoint item ${opts.itemId}`);
  } else {
    const site = await resolveSite(opts);
    const raw = (opts.path || '').trim();
    if (!raw) badRequest('Provide itemId, or site + path to a file');
    const segments = raw.split('/').map((s) => s.trim()).filter(Boolean);
    const fileName = segments.pop()!;
    let parentId: number | null = null;
    for (const seg of segments) {
      const folder: any = await one(`SELECT id, kind FROM sp_items WHERE site_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND lower(name)=lower($3) AND NOT is_deleted`, [site.id, parentId, seg]);
      if (!folder || folder.kind !== 'folder') notFound(`Folder "${seg}" in "${raw}"`);
      parentId = folder.id;
    }
    row = await one<any>(
      `SELECT ${ITEM_COLS}, i.content FROM sp_items i WHERE i.site_id=$1 AND i.parent_id IS NOT DISTINCT FROM $2 AND lower(i.name)=lower($3) AND NOT is_deleted`,
      [site.id, parentId, fileName],
    );
    if (!row) notFound(`File "${raw}"`);
  }
  if (row.kind !== 'file') badRequest(`Item "${row.name}" is a folder, not a file`);
  return {
    id: row.id, siteId: row.siteId, name: row.name, mimeType: row.mimeType, encoding: row.encoding,
    size: row.size, version: row.version, modifiedBy: row.modifiedBy, updatedAt: row.updatedAt,
    path: await itemPath(row.id), content: row.content ?? '',
  };
}

export async function searchFiles(opts: { q: string; siteId?: number; site?: string; limit?: number }) {
  if (!opts.q || !opts.q.trim()) badRequest('q is required');
  const where = [`NOT i.is_deleted`, `i.kind = 'file'`];
  const params: unknown[] = [`%${opts.q.trim()}%`];
  where.push(`(i.name ILIKE $1 OR i.description ILIKE $1 OR i.content ILIKE $1 OR i.tags::text ILIKE $1)`);
  if (opts.siteId != null || opts.site) {
    const site = await resolveSite(opts);
    params.push(site.id);
    where.push(`i.site_id = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 20, 100));
  const rows = await query<any>(
    `SELECT ${ITEM_COLS}, s.name AS "siteName", s.slug AS "siteSlug",
       ${SEARCH_SNIPPET}
     FROM sp_items i JOIN sp_sites s ON s.id = i.site_id
     WHERE ${where.join(' AND ')} ORDER BY i.updated_at DESC LIMIT $${params.length}`,
    params,
  );
  const paths = await pathForItems(rows.map((r) => r.id));
  return { q: opts.q, total: rows.length, files: rows.map((r) => ({ ...r, path: paths[r.id] })) };
}

export async function createFolder(input: { siteId?: number; site?: string; parentId?: number; path?: string; name: string; actor?: string; description?: string }) {
  const site = await resolveSite(input);
  const parent = await resolveFolder(site.id, { folderId: input.parentId, path: input.path });
  const name = cleanName(input.name);
  const user = await requireUser(input.actor);
  const dup = await one(`SELECT 1 FROM sp_items WHERE site_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND lower(name)=lower($3) AND NOT is_deleted`, [site.id, parent ? parent.id : null, name]);
  if (dup) throw new AppError(`An item named "${name}" already exists in this folder`, 409);
  const row = await one<any>(
    `INSERT INTO sp_items (site_id, parent_id, name, kind, created_by, modified_by, description)
     VALUES ($1,$2,$3,'folder',$4,$4,$5) RETURNING ${ITEM_COLS.replace(/i\./g, '')}`,
    [site.id, parent ? parent.id : null, name, user.email, input.description || ''],
  );
  return { ...row, path: await itemPath(row.id) };
}

export async function uploadFile(input: {
  siteId?: number;
  site?: string;
  parentId?: number;
  path?: string;
  name: string;
  content?: string;
  encoding?: string;
  mimeType?: string;
  description?: string;
  tags?: unknown;
  actor?: string;
  comment?: string;
}) {
  const site = await resolveSite(input);
  const parent = await resolveFolder(site.id, { folderId: input.parentId, path: input.path });
  const name = cleanName(input.name);
  const user = await requireUser(input.actor);
  const encoding = input.encoding === 'base64' ? 'base64' : 'utf8';
  const content = input.content ?? '';
  if (typeof content !== 'string') badRequest('content must be a string (UTF-8 text, or base64 when encoding="base64")');
  const size = sizeOf(content, encoding);
  const mimeType = input.mimeType || guessMime(name);
  const parentId = parent ? parent.id : null;

  const existing = await one<any>(`SELECT ${ITEM_COLS} FROM sp_items i WHERE site_id=$1 AND parent_id IS NOT DISTINCT FROM $2 AND lower(name)=lower($3) AND NOT is_deleted`, [site.id, parentId, name]);
  if (existing) {
    if (existing.kind !== 'file') throw new AppError(`A folder named "${existing.name}" already exists here`, 409);
    return updateFile({ id: existing.id, content, encoding, actor: user.email, comment: input.comment || 'New version uploaded', mimeType: input.mimeType, description: input.description, tags: input.tags });
  }
  const tags = cleanTags(input.tags);
  const result = await tx(async (client) => {
    const ins = await client.query(
      `INSERT INTO sp_items (site_id, parent_id, name, kind, mime_type, encoding, size, content, version, created_by, modified_by, description, tags)
       VALUES ($1,$2,$3,'file',$4,$5,$6,$7,1,$8,$8,$9,$10::jsonb) RETURNING ${ITEM_COLS.replace(/i\./g, '')}`,
      [site.id, parentId, name, mimeType, encoding, size, content, user.email, input.description || '', JSON.stringify(tags)],
    );
    const item = ins.rows[0];
    await client.query(
      `INSERT INTO sp_versions (item_id, version, encoding, size, content, modified_by, comment) VALUES ($1,1,$2,$3,$4,$5,'Initial version')`,
      [item.id, encoding, size, content, user.email],
    );
    return item;
  });
  return { ...result, path: await itemPath(result.id), created: true };
}

export async function updateFile(input: { id: number; content: string; encoding?: string; actor?: string; comment?: string; mimeType?: string; description?: string; tags?: unknown }) {
  const user = await requireUser(input.actor);
  const existing = await one<any>(`SELECT ${ITEM_COLS} FROM sp_items i WHERE i.id = $1 AND NOT i.is_deleted`, [input.id]);
  if (!existing) notFound(`SharePoint item ${input.id}`);
  if (existing.kind !== 'file') badRequest(`Item ${input.id} is a folder; only files have content`);
  if (typeof input.content !== 'string') badRequest('content must be a string');
  const encoding = input.encoding === 'base64' ? 'base64' : (input.encoding === 'utf8' ? 'utf8' : existing.encoding);
  const size = sizeOf(input.content, encoding);
  const newVersion = existing.version + 1;
  const updated = await tx(async (client) => {
    const res = await client.query(
      `UPDATE sp_items SET content=$2, encoding=$3, size=$4, version=$5, modified_by=$6, updated_at=now(),
         mime_type = coalesce($7, mime_type),
         description = coalesce($8, description),
         tags = coalesce($9::jsonb, tags)
       WHERE id=$1 RETURNING ${ITEM_COLS.replace(/i\./g, '')}`,
      [input.id, input.content, encoding, size, newVersion, user.email, input.mimeType || null, input.description ?? null, input.tags !== undefined ? JSON.stringify(cleanTags(input.tags)) : null],
    );
    await client.query(
      `INSERT INTO sp_versions (item_id, version, encoding, size, content, modified_by, comment) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [input.id, newVersion, encoding, size, input.content, user.email, input.comment || ''],
    );
    return res.rows[0];
  });
  return { ...updated, path: await itemPath(updated.id), created: false };
}

export async function deleteItem(id: number, permanent = false, actor?: string) {
  const existing = await one<any>(`SELECT id, name, kind, is_deleted FROM sp_items WHERE id = $1`, [id]);
  if (!existing) notFound(`SharePoint item ${id}`);
  if (permanent) {
    await query(`DELETE FROM sp_items WHERE id = $1`, [id]);
    return { deleted: true, permanent: true, id, name: existing.name };
  }
  const res = await query<{ id: number }>(
    `WITH RECURSIVE tree AS (
       SELECT id FROM sp_items WHERE id = $1
       UNION ALL SELECT c.id FROM sp_items c JOIN tree t ON c.parent_id = t.id
     ) UPDATE sp_items SET is_deleted = true, updated_at = now() WHERE id IN (SELECT id FROM tree) RETURNING id`,
    [id],
  );
  return { deleted: true, permanent: false, id, name: existing.name, affected: res.length };
}

export async function restoreItem(id: number) {
  const existing = await one<any>(`SELECT id, name FROM sp_items WHERE id = $1`, [id]);
  if (!existing) notFound(`SharePoint item ${id}`);
  const res = await query<{ id: number }>(
    `WITH RECURSIVE tree AS (
       SELECT id FROM sp_items WHERE id = $1
       UNION ALL SELECT c.id FROM sp_items c JOIN tree t ON c.parent_id = t.id
     ) UPDATE sp_items SET is_deleted = false, updated_at = now() WHERE id IN (SELECT id FROM tree) RETURNING id`,
    [id],
  );
  return { restored: true, id, name: existing.name, affected: res.length };
}

export async function listShares(itemId: number) {
  const rows = await query<any>(`SELECT id, item_id AS "itemId", email, role, created_by AS "createdBy", created_at AS "createdAt" FROM sp_shares WHERE item_id = $1 ORDER BY created_at`, [itemId]);
  const people = await userMap(rows.map((r) => r.email));
  return rows.map((r) => ({ ...r, name: people[r.email]?.name || null }));
}

export async function shareItem(input: { itemId: number; email: string; role?: string; actor?: string }) {
  const item = await one(`SELECT id, name FROM sp_items WHERE id = $1 AND NOT is_deleted`, [input.itemId]);
  if (!item) notFound(`SharePoint item ${input.itemId}`);
  const email = (input.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) badRequest('A valid email is required');
  const role = (input.role || 'read').toLowerCase();
  if (!['read', 'edit', 'owner'].includes(role)) badRequest('role must be read, edit or owner');
  const actor = input.actor ? (await requireUser(input.actor)).email : null;
  const row = await one<any>(
    `INSERT INTO sp_shares (item_id, email, role, created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (item_id, email) DO UPDATE SET role = EXCLUDED.role
     RETURNING id, item_id AS "itemId", email, role, created_by AS "createdBy", created_at AS "createdAt"`,
    [input.itemId, email, role, actor],
  );
  return row!;
}

export async function removeShare(itemId: number, email: string) {
  const row = await one(`DELETE FROM sp_shares WHERE item_id = $1 AND lower(email) = lower($2) RETURNING email`, [itemId, email]);
  if (!row) notFound(`Share for "${email}"`);
  return { removed: true, itemId, email: row.email };
}

export async function listVersions(itemId: number) {
  const item = await one(`SELECT id, name FROM sp_items WHERE id = $1`, [itemId]);
  if (!item) notFound(`SharePoint item ${itemId}`);
  const rows = await query<any>(
    `SELECT id, item_id AS "itemId", version, size, modified_by AS "modifiedBy", comment, created_at AS "createdAt"
     FROM sp_versions WHERE item_id = $1 ORDER BY version DESC`,
    [itemId],
  );
  const people = await userMap(rows.map((r) => r.modifiedBy).filter(Boolean));
  return rows.map((r) => ({ ...r, modifiedByName: r.modifiedBy ? people[r.modifiedBy]?.name || r.modifiedBy : null }));
}

export async function getVersion(itemId: number, version: number) {
  const row = await one<any>(
    `SELECT v.id, v.item_id AS "itemId", v.version, v.encoding, v.size, v.content, v.modified_by AS "modifiedBy", v.comment, v.created_at AS "createdAt", i.name, i.mime_type AS "mimeType"
     FROM sp_versions v JOIN sp_items i ON i.id = v.item_id WHERE v.item_id = $1 AND v.version = $2`,
    [itemId, version],
  );
  if (!row) notFound(`Version ${version} of item ${itemId}`);
  return row;
}

export async function restoreVersion(itemId: number, version: number, actor?: string) {
  const old = await getVersion(itemId, version);
  return updateFile({ id: itemId, content: old.content, encoding: old.encoding, actor, comment: `Restored from version ${version}` });
}
