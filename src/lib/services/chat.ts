import { query, one, tx } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

const CHANNEL_COLS = `c.id, c.name, c.topic, c.purpose, c.is_private AS "isPrivate", c.is_dm AS "isDm",
  c.created_by AS "createdBy", c.created_at AS "createdAt"`;

function cleanChannelName(raw: string): string {
  const name = (raw || '').trim().replace(/^#/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-+/g, '-');
  if (!name) badRequest('Channel name is required (letters, numbers, dashes)');
  if (name.length > 60) badRequest('Channel name is too long (max 60 chars)');
  return name;
}

async function resolveChannel(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('channel is required (channel name or id)');
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT ${CHANNEL_COLS} FROM chat_channels c WHERE c.id = $1`, [Number(s)])
    : await one<any>(`SELECT ${CHANNEL_COLS} FROM chat_channels c WHERE lower(c.name) = lower($1)`, [s.replace(/^#/, '')]);
  if (!row) notFound(`Channel "${s}"`);
  return row;
}

async function messageShape(rows: any[]) {
  const people = await userMap(rows.map((r) => r.authorEmail));
  return rows.map((r) => ({
    ...r,
    authorName: people[r.authorEmail]?.name || r.authorEmail,
    authorColor: people[r.authorEmail]?.avatarColor || '#5a6b7b',
  }));
}

const MSG_COLS = `m.id, m.channel_id AS "channelId", m.author_email AS "authorEmail", m.body, m.parent_id AS "parentId", m.reactions, m.created_at AS "createdAt"`;

export async function listChannels(opts: { email?: string; includeDms?: boolean } = {}) {
  const email = opts.email ? (await requireUser(opts.email)).email : null;
  const params: unknown[] = [];
  let memberExpr = 'false';
  let where = 'NOT c.is_dm';
  if (email) {
    params.push(email);
    memberExpr = `EXISTS (SELECT 1 FROM chat_members cm WHERE cm.channel_id = c.id AND lower(cm.email) = lower($1))`;
    params.push(Boolean(opts.includeDms));
    where = `(NOT c.is_dm OR ($2::boolean AND ${memberExpr}))`;
  }
  const rows = await query<any>(
    `SELECT ${CHANNEL_COLS},
       (SELECT count(*)::int FROM chat_members cm WHERE cm.channel_id = c.id) AS "memberCount",
       (SELECT count(*)::int FROM chat_messages m WHERE m.channel_id = c.id) AS "messageCount",
       (SELECT max(m.created_at) FROM chat_messages m WHERE m.channel_id = c.id) AS "lastMessageAt",
       ${memberExpr} AS "isMember"
     FROM chat_channels c
     WHERE ${where}
     ORDER BY c.is_dm ASC, lower(c.name)`,
    params,
  );
  return rows;
}

export async function listMembers(channelRef: string | number) {
  const channel = await resolveChannel(channelRef);
  const rows = await query<{ email: string }>(`SELECT email FROM chat_members WHERE channel_id = $1 ORDER BY email`, [channel.id]);
  const people = await userMap(rows.map((r) => r.email));
  return rows.map((r) => ({ email: r.email, name: people[r.email]?.name || r.email, jobTitle: people[r.email]?.jobTitle || '', avatarColor: people[r.email]?.avatarColor || '#5a6b7b' }));
}

export async function listMessages(opts: { channel: string | number; limit?: number; beforeId?: number; threadId?: number }) {
  const channel = await resolveChannel(opts.channel);
  if (opts.threadId != null) {
    const parent = await one<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.id = $1 AND m.channel_id = $2`, [opts.threadId, channel.id]);
    if (!parent) notFound(`Message ${opts.threadId}`);
    const replies = await query<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.parent_id = $1 ORDER BY m.created_at ASC, m.id ASC`, [opts.threadId]);
    const [p, ...r] = await messageShape([parent, ...replies]);
    return { channel, parent: p, replies: r };
  }
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const params: unknown[] = [channel.id, limit + 1];
  let beforeSql = '';
  if (opts.beforeId != null) {
    params.push(opts.beforeId);
    beforeSql = `AND m.id < $${params.length}`;
  }
  const rows = await query<any>(
    `SELECT ${MSG_COLS},
       (SELECT count(*)::int FROM chat_messages r WHERE r.parent_id = m.id) AS "replyCount",
       (SELECT max(r.created_at) FROM chat_messages r WHERE r.parent_id = m.id) AS "lastReplyAt"
     FROM chat_messages m
     WHERE m.channel_id = $1 AND m.parent_id IS NULL ${beforeSql}
     ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
    params,
  );
  const hasMore = rows.length > limit;
  const slice = rows.slice(0, limit).reverse();
  return { channel, hasMore, messages: await messageShape(slice) };
}

export async function getThread(messageId: number) {
  const parent = await one<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.id = $1`, [messageId]);
  if (!parent) notFound(`Message ${messageId}`);
  const replies = await query<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.parent_id = $1 ORDER BY m.created_at ASC, m.id ASC`, [messageId]);
  const [p, ...r] = await messageShape([parent, ...replies]);
  return { parent: p, replies: r };
}

export async function postMessage(input: { channel: string | number; body: string; author?: string; parentId?: number | null }) {
  if (!input.body || !input.body.trim()) badRequest('Message body is required');
  const channel = await resolveChannel(input.channel);
  const user = await requireUser(input.author);
  let parentId: number | null = null;
  if (input.parentId != null) {
    const parent = await one<any>(`SELECT id, parent_id FROM chat_messages WHERE id = $1 AND channel_id = $2`, [input.parentId, channel.id]);
    if (!parent) notFound(`Message ${input.parentId} in #${channel.name}`);
    parentId = parent.parent_id ?? parent.id; // flatten threads to one level
  }
  await query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [channel.id, user.email]);
  const row = await one<any>(
    `INSERT INTO chat_messages (channel_id, author_email, body, parent_id) VALUES ($1,$2,$3,$4) RETURNING ${MSG_COLS.replace(/m\./g, '')}, 0 AS "replyCount"`,
    [channel.id, user.email, input.body.trim(), parentId],
  );
  const [msg] = await messageShape([row]);
  return { ...msg, channel: channel.name, authorName: user.name, authorColor: user.avatarColor };
}

export async function createChannel(input: { name: string; topic?: string; purpose?: string; isPrivate?: boolean; createdBy?: string; members?: string[] }) {
  const name = cleanChannelName(input.name);
  const creator = await requireUser(input.createdBy);
  if (name.startsWith('dm-')) badRequest('Channel names cannot start with "dm-" (reserved for direct messages)');
  const existing = await one(`SELECT 1 FROM chat_channels WHERE lower(name) = lower($1)`, [name]);
  if (existing) throw new AppError(`Channel "#${name}" already exists`, 409);
  const memberEmails = [creator.email];
  for (const m of input.members || []) {
    const u = await requireUser(m);
    if (!memberEmails.includes(u.email)) memberEmails.push(u.email);
  }
  const id = await tx(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO chat_channels (name, topic, purpose, is_private, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [name, input.topic || '', input.purpose || '', Boolean(input.isPrivate), creator.email],
    );
    for (const email of memberEmails) {
      await client.query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ins.rows[0].id, email]);
    }
    return ins.rows[0].id;
  });
  const channel = await one<any>(`SELECT ${CHANNEL_COLS}, (SELECT count(*)::int FROM chat_members cm WHERE cm.channel_id = c.id) AS "memberCount" FROM chat_channels c WHERE c.id = $1`, [id]);
  return channel!;
}

export async function joinChannel(channelRef: string | number, email?: string) {
  const channel = await resolveChannel(channelRef);
  if (channel.isDm) badRequest('Cannot join a direct message conversation');
  if (channel.isPrivate) {
    // private channels: only existing members can add others; for the mock, allow self-join only when explicitly invited
  }
  const user = await requireUser(email);
  await query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [channel.id, user.email]);
  return { joined: true, channel: channel.name, email: user.email };
}

export async function leaveChannel(channelRef: string | number, email?: string) {
  const channel = await resolveChannel(channelRef);
  const user = await requireUser(email);
  await query(`DELETE FROM chat_members WHERE channel_id = $1 AND lower(email) = lower($2)`, [channel.id, user.email]);
  return { left: true, channel: channel.name, email: user.email };
}

export async function sendDm(input: { from?: string; to: string; body: string }) {
  if (!input.body || !input.body.trim()) badRequest('Message body is required');
  const from = await requireUser(input.from);
  const to = await requireUser(input.to);
  if (from.email === to.email) badRequest('Cannot send a direct message to yourself');
  const [a, b] = [from.email, to.email].sort();
  const name = `dm-${a.split('@')[0]}-${b.split('@')[0]}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  let channel = await one<any>(`SELECT ${CHANNEL_COLS} FROM chat_channels c WHERE c.name = $1`, [name]);
  if (!channel) {
    const ins = await one<any>(
      `INSERT INTO chat_channels (name, topic, purpose, is_dm, created_by) VALUES ($1,'','',true,$2) RETURNING ${CHANNEL_COLS.replace(/c\./g, '')}`,
      [name, from.email],
    );
    channel = ins;
  }
  for (const email of [a, b]) {
    await query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [channel.id, email]);
  }
  const message = await postMessage({ channel: channel.id, body: input.body, author: from.email });
  return { channel: { id: channel.id, name: channel.name }, with: to.email, message };
}

export async function listDms(email?: string) {
  const user = await requireUser(email);
  const rows = await query<any>(
    `SELECT ${CHANNEL_COLS},
       (SELECT max(m.created_at) FROM chat_messages m WHERE m.channel_id = c.id) AS "lastMessageAt"
     FROM chat_channels c JOIN chat_members cm ON cm.channel_id = c.id AND lower(cm.email) = lower($1)
     WHERE c.is_dm ORDER BY "lastMessageAt" DESC NULLS LAST`,
    [user.email],
  );
  const out = [];
  for (const c of rows) {
    const others = await query<{ email: string }>(`SELECT email FROM chat_members WHERE channel_id = $1 AND lower(email) <> lower($2)`, [c.id, user.email]);
    const people = await userMap(others.map((o) => o.email));
    const other = others[0]?.email || '';
    const last = await one<any>(`SELECT body, author_email AS "authorEmail", created_at AS "createdAt" FROM chat_messages WHERE channel_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [c.id]);
    out.push({ ...c, with: { email: other, name: people[other]?.name || other }, lastMessage: last || null });
  }
  return out;
}

export async function searchMessages(opts: { q: string; channel?: string; limit?: number }) {
  if (!opts.q || !opts.q.trim()) badRequest('q is required');
  const params: unknown[] = [`%${opts.q.trim()}%`];
  const where = ['m.body ILIKE $1'];
  if (opts.channel) {
    const channel = await resolveChannel(opts.channel);
    params.push(channel.id);
    where.push(`m.channel_id = $${params.length}`);
  }
  params.push(Math.min(opts.limit ?? 25, 100));
  const rows = await query<any>(
    `SELECT ${MSG_COLS}, c.name AS "channelName", c.is_dm AS "isDm" FROM chat_messages m JOIN chat_channels c ON c.id = m.channel_id
     WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return { q: opts.q, total: rows.length, messages: await messageShape(rows) };
}
