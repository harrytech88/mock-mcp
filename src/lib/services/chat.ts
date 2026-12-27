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

function normaliseReactions(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) out[k] = v.map(String);
  }
  return out;
}

async function messageShape(rows: any[]) {
  const people = await userMap(rows.map((r) => r.authorEmail));
  return rows.map((r) => {
    const reactions = normaliseReactions(r.reactions);
    const isDeleted = Boolean(r.deletedAt);
    return {
      ...r,
      reactions,
      reactionDetails: Object.entries(reactions).map(([emoji, users]) => ({ emoji, count: users.length, users })),
      isDeleted,
      body: isDeleted ? 'This message was deleted.' : r.body,
      authorName: people[r.authorEmail]?.name || r.authorEmail,
      authorColor: people[r.authorEmail]?.avatarColor || '#5a6b7b',
    };
  });
}

const MSG_COLS = `m.id, m.channel_id AS "channelId", m.author_email AS "authorEmail", m.body, m.parent_id AS "parentId", m.reactions,
  m.client_msg_id AS "clientMsgId", m.edited_at AS "editedAt", m.deleted_at AS "deletedAt", m.deleted_by AS "deletedBy", m.created_at AS "createdAt"`;

async function resolveMessage(messageId: number) {
  const row = await one<any>(`SELECT ${MSG_COLS} FROM chat_messages m WHERE m.id = $1`, [messageId]);
  if (!row) notFound(`Message ${messageId}`);
  return row;
}

async function shapeSingleMessage(row: any) {
  const channel = await one<any>(`SELECT ${CHANNEL_COLS} FROM chat_channels c WHERE c.id = $1`, [row.channelId]);
  const [msg] = await messageShape([row]);
  return { ...msg, channel: channel?.name, channelName: channel?.name, isDm: Boolean(channel?.isDm) };
}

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

export async function listMessages(opts: { channel: string | number; limit?: number; beforeId?: number; afterId?: number; threadId?: number }) {
  const channel = await resolveChannel(opts.channel);
  if (opts.threadId != null) {
    const parent = await one<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.id = $1 AND m.channel_id = $2`, [opts.threadId, channel.id]);
    if (!parent) notFound(`Message ${opts.threadId}`);
    const replies = await query<any>(`SELECT ${MSG_COLS}, 0 AS "replyCount" FROM chat_messages m WHERE m.parent_id = $1 ORDER BY m.created_at ASC, m.id ASC`, [opts.threadId]);
    const [p, ...r] = await messageShape([parent, ...replies]);
    return { channel, parent: p, replies: r };
  }
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  if (opts.afterId != null) {
    const afterParams: unknown[] = [channel.id, opts.afterId, limit + 1];
    const rows = await query<any>(
      `SELECT ${MSG_COLS},
         (SELECT count(*)::int FROM chat_messages r WHERE r.parent_id = m.id) AS "replyCount",
         (SELECT max(r.created_at) FROM chat_messages r WHERE r.parent_id = m.id) AS "lastReplyAt"
       FROM chat_messages m
       WHERE m.channel_id = $1 AND m.parent_id IS NULL AND m.id > $2
       ORDER BY m.id ASC LIMIT $3`,
      afterParams,
    );
    const hasMoreAfter = rows.length > limit;
    return { channel, hasMore: hasMoreAfter, messages: await messageShape(rows.slice(0, limit)) };
  }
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

export async function postMessage(input: { channel: string | number; body: string; author?: string; parentId?: number | null; clientMsgId?: string }) {
  if (!input.body || !input.body.trim()) badRequest('Message body is required');
  const channel = await resolveChannel(input.channel);
  const user = await requireUser(input.author);
  const clientMsgId = input.clientMsgId !== undefined && input.clientMsgId !== null ? String(input.clientMsgId).trim().slice(0, 80) : null;
  if (clientMsgId) {
    const existing = await one<any>(`SELECT ${MSG_COLS} FROM chat_messages m WHERE m.channel_id = $1 AND m.client_msg_id = $2 ORDER BY m.id LIMIT 1`, [channel.id, clientMsgId]);
    if (existing) {
      const shaped = await shapeSingleMessage(existing);
      return { ...shaped, duplicate: true };
    }
  }
  let parentId: number | null = null;
  if (input.parentId != null) {
    const parent = await one<any>(`SELECT id, parent_id FROM chat_messages WHERE id = $1 AND channel_id = $2`, [input.parentId, channel.id]);
    if (!parent) notFound(`Message ${input.parentId} in #${channel.name}`);
    parentId = parent.parent_id ?? parent.id; // flatten threads to one level
  }
  await query(`INSERT INTO chat_members (channel_id, email) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [channel.id, user.email]);
  const row = await one<any>(
    `INSERT INTO chat_messages (channel_id, author_email, body, parent_id, client_msg_id) VALUES ($1,$2,$3,$4,$5) RETURNING ${MSG_COLS.replace(/m\./g, '')}, 0 AS "replyCount", NULL AS "lastReplyAt"`,
    [channel.id, user.email, input.body.trim(), parentId, clientMsgId],
  );
  const [msg] = await messageShape([row]);
  return { ...msg, channel: channel.name, channelName: channel.name, isDm: Boolean(channel.isDm), authorName: user.name, authorColor: user.avatarColor };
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

export async function sendDm(input: { from?: string; to: string; body: string; clientMsgId?: string }) {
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
  const message = await postMessage({ channel: channel.id, body: input.body, author: from.email, clientMsgId: input.clientMsgId });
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
  const where = ['m.body ILIKE $1', 'm.deleted_at IS NULL'];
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

/* ───────────────────────────── conversation integration helpers ───────────────────────────── */

export async function editMessage(input: { messageId: number; body: string; actor?: string }) {
  if (!input.body || !input.body.trim()) badRequest('Message body is required');
  const row = await resolveMessage(Number(input.messageId));
  const actor = await requireUser(input.actor);
  if (String(row.authorEmail).toLowerCase() !== actor.email.toLowerCase()) {
    throw new AppError('Only the author of a message can edit it.', 403);
  }
  if (row.deletedAt) throw new AppError('Deleted messages cannot be edited.', 409);
  await query(`UPDATE chat_messages SET body = $2, edited_at = now() WHERE id = $1`, [row.id, input.body.trim()]);
  return { ...(await shapeSingleMessage(await resolveMessage(row.id))), editedBy: actor.email };
}

export async function deleteMessage(input: { messageId: number; actor?: string }) {
  const row = await resolveMessage(Number(input.messageId));
  const actor = await requireUser(input.actor);
  if (String(row.authorEmail).toLowerCase() !== actor.email.toLowerCase()) {
    throw new AppError('Only the author of a message can delete it.', 403);
  }
  if (!row.deletedAt) {
    await query(`UPDATE chat_messages SET deleted_at = now(), deleted_by = $2 WHERE id = $1`, [row.id, actor.email]);
  }
  const shaped = await shapeSingleMessage(await resolveMessage(row.id));
  return { ...shaped, deletedBy: shaped.deletedBy || actor.email, alreadyDeleted: Boolean(row.deletedAt) };
}

function cleanReaction(value: unknown): string {
  const s = String(value ?? '').trim().replace(/^:+|:+$/g, '');
  if (!s) badRequest('emoji is required (e.g. "thumbsup", "eyes" or "👍")');
  if (s.length > 32) badRequest('emoji name is too long (max 32 chars)');
  return s;
}

export async function addReaction(input: { messageId: number; emoji: string; email?: string }) {
  const row = await resolveMessage(Number(input.messageId));
  const user = await requireUser(input.email);
  const emoji = cleanReaction(input.emoji);
  if (row.deletedAt) throw new AppError('Cannot react to a deleted message.', 409);
  const reactions = normaliseReactions(row.reactions);
  const list = reactions[emoji] || [];
  if (!list.some((e) => e.toLowerCase() === user.email.toLowerCase())) list.push(user.email);
  reactions[emoji] = list;
  await query(`UPDATE chat_messages SET reactions = $2::jsonb WHERE id = $1`, [row.id, JSON.stringify(reactions)]);
  return shapeSingleMessage(await resolveMessage(row.id));
}

export async function removeReaction(input: { messageId: number; emoji: string; email?: string }) {
  const row = await resolveMessage(Number(input.messageId));
  const user = await requireUser(input.email);
  const emoji = cleanReaction(input.emoji);
  const reactions = normaliseReactions(row.reactions);
  const list = (reactions[emoji] || []).filter((e) => e.toLowerCase() !== user.email.toLowerCase());
  if (list.length) reactions[emoji] = list;
  else delete reactions[emoji];
  await query(`UPDATE chat_messages SET reactions = $2::jsonb WHERE id = $1`, [row.id, JSON.stringify(reactions)]);
  return shapeSingleMessage(await resolveMessage(row.id));
}

export async function markChannelRead(channelRef: string | number, email?: string) {
  const channel = await resolveChannel(channelRef);
  const user = await requireUser(email);
  const member = await one(`SELECT 1 FROM chat_members WHERE channel_id = $1 AND lower(email) = lower($2)`, [channel.id, user.email]);
  if (!member) {
    throw new AppError(`${user.email} is not a member of ${channel.isDm ? 'this direct message conversation' : '#' + channel.name}. Join the channel before marking it read.`, 403);
  }
  const maxRow = await one<{ max: number }>(`SELECT coalesce(max(id), 0)::int AS max FROM chat_messages WHERE channel_id = $1`, [channel.id]);
  const lastReadMessageId = Number(maxRow?.max ?? 0);
  await query(
    `INSERT INTO chat_reads (channel_id, email, last_read_message_id, updated_at) VALUES ($1,$2,$3,now())
     ON CONFLICT (channel_id, email) DO UPDATE SET last_read_message_id = EXCLUDED.last_read_message_id, updated_at = now()`,
    [channel.id, user.email, lastReadMessageId],
  );
  return { channel: channel.name, channelId: channel.id, isDm: Boolean(channel.isDm), email: user.email, lastReadMessageId, unreadCount: 0, readAt: new Date().toISOString() };
}

export async function listUnread(email?: string) {
  const user = await requireUser(email);
  const rows = await query<any>(
    `SELECT ${CHANNEL_COLS},
       coalesce((SELECT count(*)::int FROM chat_messages m WHERE m.channel_id = c.id AND m.id > coalesce(r.last_read_message_id, 0) AND lower(m.author_email) <> lower($1) AND m.deleted_at IS NULL), 0) AS "unreadCount",
       (SELECT max(m.created_at) FROM chat_messages m WHERE m.channel_id = c.id) AS "lastMessageAt",
       (SELECT m.body FROM chat_messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL ORDER BY m.id DESC LIMIT 1) AS "lastMessagePreview",
       r.last_read_message_id AS "lastReadMessageId"
     FROM chat_channels c
     JOIN chat_members cm ON cm.channel_id = c.id AND lower(cm.email) = lower($1)
     LEFT JOIN chat_reads r ON r.channel_id = c.id AND lower(r.email) = lower($1)
     ORDER BY "unreadCount" DESC, "lastMessageAt" DESC`,
    [user.email],
  );
  return {
    email: user.email,
    totalUnread: rows.reduce((sum, r) => sum + Number(r.unreadCount), 0),
    channels: rows.map((r) => ({ ...r, unreadCount: Number(r.unreadCount), lastReadMessageId: Number(r.lastReadMessageId ?? 0) })),
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll messages newer than afterId across channels/DMs the listener belongs to (or one explicit channel),
 * optionally long-polling for up to waitSeconds (0–30s). Own messages are excluded unless includeOwn=true.
 * If afterId is omitted, starts from the current latest message id and returns that cursor with no messages.
 */
export async function getUpdates(opts: { afterId?: number; channel?: string | number; email?: string; includeOwn?: boolean; waitSeconds?: number; limit?: number } = {}) {
  const listener = await requireUser(opts.email);
  let channelId: number | null = null;
  if (opts.channel !== undefined && opts.channel !== null && String(opts.channel).trim() !== '') channelId = (await resolveChannel(opts.channel)).id;
  const includeOwn = Boolean(opts.includeOwn);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200);
  const waitMs = Math.min(Math.max((opts.waitSeconds ?? 0) * 1000, 0), 30000);
  const deadline = Date.now() + waitMs;

  const scopeSql = (startIdx: number, params: unknown[]) => {
    if (channelId != null) {
      params.push(channelId);
      return `m.channel_id = $${params.length}`;
    }
    params.push(listener.email);
    return `EXISTS (SELECT 1 FROM chat_members cm WHERE cm.channel_id = m.channel_id AND lower(cm.email) = lower($${params.length}))`;
  };
  const maxId = async () => {
    const params: unknown[] = [];
    const scope = scopeSql(1, params);
    const row = await one<{ max: number }>(`SELECT coalesce(max(m.id), 0)::int AS max FROM chat_messages m WHERE ${scope}`, params);
    return Number(row?.max ?? 0);
  };

  let cursor = opts.afterId !== undefined && opts.afterId !== null ? Number(opts.afterId) : await maxId();

  while (true) {
    const params: unknown[] = [cursor];
    const scope = scopeSql(2, params);
    params.push(limit + 1);
    const rows = await query<any>(
      `SELECT ${MSG_COLS}, c.name AS "channelName", c.topic AS "channelTopic", c.is_private AS "isPrivate", c.is_dm AS "isDm"
       FROM chat_messages m JOIN chat_channels c ON c.id = m.channel_id
       WHERE m.id > $1 AND ${scope}
       ORDER BY m.id ASC LIMIT $${params.length}`,
      params,
    );
    if (rows.length) {
      const hasMore = rows.length > limit;
      const batch = rows.slice(0, limit);
      cursor = Number(batch[batch.length - 1].id);
      const visible = batch.filter((r) => !r.deletedAt && (includeOwn || String(r.authorEmail).toLowerCase() !== listener.email.toLowerCase()));
      if (visible.length) {
        const messages = await messageShape(visible);
        return { cursor, hasMore, listener: listener.email, messages };
      }
      if (hasMore) continue;
    }
    if (Date.now() >= deadline) {
      return { cursor, hasMore: false, listener: listener.email, messages: [] };
    }
    await sleep(300);
  }
}
