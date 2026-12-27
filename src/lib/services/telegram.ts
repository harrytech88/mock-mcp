import { randomUUID } from 'node:crypto';
import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, getUser, userMap } from './directory';

export const BOT_ACTIONS = [
  'typing', 'upload_photo', 'record_video', 'upload_video', 'record_voice', 'upload_voice',
  'upload_document', 'choose_sticker', 'find_location', 'record_video_note', 'upload_video_note',
] as const;
export const CHAT_TYPES = ['private', 'group', 'supergroup', 'channel'] as const;
export const TELEGRAM_USER_ID_BASE = 5000000;
const LIKE = isSqlite() ? 'LIKE' : 'ILIKE';

function checkEnum<T extends string>(value: string, allowed: readonly T[], label: string): T {
  const match = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new AppError(`Invalid ${label} "${value}". Valid values: ${allowed.join(', ')}`, 400);
  return match;
}

function checkText(value: unknown, label = 'text'): string {
  const s = String(value ?? '').trim();
  if (!s) badRequest(`${label} is required`);
  if (s.length > 4096) badRequest(`${label} is too long (Telegram limit is 4096 characters)`);
  return s;
}

function splitName(name: string): { first_name: string; last_name?: string } {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first_name: 'User' };
  return { first_name: parts[0], ...(parts.length > 1 ? { last_name: parts.slice(1).join(' ') } : {}) };
}

export function tgUsernameForEmail(email: string): string {
  const local = String(email || '').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return (local || 'user').slice(0, 32);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ───────────────────────────── bots ───────────────────────────── */

const BOT_COLS = `id, bot_id AS "botId", username, first_name AS "firstName", last_name AS "lastName", token,
  description, owner_email AS "ownerEmail", status, webhook_url AS "webhookUrl",
  last_confirmed_update_id AS "lastConfirmedUpdateId", created_at AS "createdAt", updated_at AS "updatedAt"`;

type BotRow = {
  id: number; botId: number; username: string; firstName: string; lastName: string; token: string;
  description: string; ownerEmail: string | null; status: string; webhookUrl: string | null;
  lastConfirmedUpdateId: number; createdAt: string; updatedAt: string;
};

function botShape(row: any) {
  return {
    ...row,
    botId: Number(row.botId),
    lastConfirmedUpdateId: Number(row.lastConfirmedUpdateId || 0),
    apiBasePath: `/api/telegram/bot/${row.token}`,
  };
}

function botTelegramUser(row: any) {
  return {
    id: Number(row.botId),
    is_bot: true,
    first_name: row.firstName,
    ...(row.lastName ? { last_name: row.lastName } : {}),
    username: row.username,
  };
}

async function resolveBotRow(ref?: string | number | null): Promise<BotRow> {
  let row: any = null;
  if (ref === undefined || ref === null || String(ref).trim() === '') {
    row = await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE status = 'active' ORDER BY id LIMIT 1`);
    if (!row) badRequest('No active Telegram bot found. Register a bot first (telegram_register_bot).');
    return row;
  }
  const s = String(ref).trim();
  if (/^\d+$/.test(s)) row = await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE bot_id = $1`, [Number(s)]);
  else if (s.includes(':')) row = await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE token = $1`, [s]);
  else row = await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE lower(username) = lower($1)`, [s.replace(/^@/, '')]);
  if (!row) notFound(`Telegram bot "${s}"`);
  return row;
}

async function requireActiveBot(ref?: string | number | null): Promise<BotRow> {
  const bot = await resolveBotRow(ref);
  if (bot.status !== 'active') throw new AppError(`Telegram bot @${bot.username} is disabled.`, 409);
  return bot;
}

export async function getBotByToken(token: string): Promise<BotRow | null> {
  if (!token) return null;
  return one<BotRow>(`SELECT ${BOT_COLS} FROM tg_bots WHERE token = $1`, [token]);
}

export async function listBots() {
  const rows = await query<any>(`SELECT ${BOT_COLS} FROM tg_bots ORDER BY id`);
  const chats = await query<any>(
    `SELECT m.bot_id AS "botRefId", count(DISTINCT m.chat_id)::int AS count FROM tg_chat_members m WHERE m.member_type = 'bot' GROUP BY m.bot_id`,
  );
  const counts = new Map(chats.map((r) => [Number(r.botRefId), Number(r.count)]));
  return rows.map((r) => ({ ...botShape(r), chatCount: counts.get(Number(r.id)) ?? 0 }));
}

export async function getBot(ref?: string | number | null) {
  const bot = await resolveBotRow(ref);
  return botShape(bot);
}

export async function registerBot(input: { username: string; firstName: string; lastName?: string; description?: string; ownerEmail?: string; token?: string; actor?: string }) {
  const username = String(input.username ?? '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z][a-z0-9_]{3,31}$/.test(username) || !username.endsWith('bot')) {
    badRequest('username must be 5-32 lowercase letters/digits/underscore and end with "bot" (Telegram bot username rule), e.g. "support_bot"');
  }
  const firstName = String(input.firstName ?? '').trim();
  if (!firstName) badRequest('firstName is required');
  if (firstName.length > 64) badRequest('firstName is too long (max 64 chars)');
  const lastName = String(input.lastName ?? '').trim();
  const owner = await requireUser(input.ownerEmail || input.actor);
  const dup = await one(`SELECT 1 FROM tg_bots WHERE lower(username) = lower($1)`, [username]);
  if (dup) throw new AppError(`Telegram bot @${username} already exists`, 409);

  const maxRow = await one<{ max: number }>(`SELECT coalesce(max(bot_id), 7001000)::int AS max FROM tg_bots`);
  const botId = Number(maxRow?.max ?? 7001000) + 1;
  let token = input.token !== undefined && String(input.token).trim() !== '' ? String(input.token).trim() : `${botId}:ACME-${randomUUID().replace(/-/g, '').slice(0, 24).toUpperCase()}`;
  if (!/^\d+:[A-Za-z0-9_-]{8,}$/.test(token)) badRequest('token must look like "<bot_id>:<secret>" (e.g. "7001004:ACME-TOKEN")');
  const dupToken = await one(`SELECT 1 FROM tg_bots WHERE token = $1`, [token]);
  if (dupToken) throw new AppError('A Telegram bot with this token already exists', 409);

  const ins = await one<any>(
    `INSERT INTO tg_bots (bot_id, username, first_name, last_name, token, description, owner_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [botId, username, firstName, lastName, token, input.description ?? '', owner.email],
  );
  const row = await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE id = $1`, [ins!.id]);
  return botShape(row);
}

export async function botApiGetMe(bot: BotRow) {
  return botTelegramUser(bot);
}

/* ───────────────────────────── chats & members ───────────────────────────── */

const CHAT_COLS = `id, chat_id AS "chatId", type, title, username, topic, created_at AS "createdAt", updated_at AS "updatedAt"`;

type ChatRow = { id: number; chatId: number; type: string; title: string; username: string | null; topic: string; createdAt: string; updatedAt: string };

async function resolveChatRow(ref: string | number): Promise<ChatRow> {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('chatId is required (numeric Telegram chat id)');
  let row: any = null;
  if (/^-?\d+$/.test(s)) row = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE chat_id = $1`, [Number(s)]);
  else if (s.startsWith('@')) row = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE lower(username) = lower($1)`, [s.slice(1)]);
  if (!row) notFound(`Telegram chat "${s}"`);
  return row;
}

async function chatMemberRows(chatInternalId: number) {
  const rows = await query<any>(
    `SELECT m.id, m.member_type AS "memberType", m.user_email AS "userEmail", m.bot_id AS "botRefId", m.role,
       b.bot_id AS "botTelegramId", b.username AS "botUsername", b.first_name AS "botFirstName", b.last_name AS "botLastName",
       u.id AS "userId", u.name AS "userName", u.job_title AS "userJobTitle", u.department AS "userDepartment", u.avatar_color AS "userAvatarColor"
     FROM tg_chat_members m
     LEFT JOIN tg_bots b ON b.id = m.bot_id
     LEFT JOIN users u ON lower(u.email) = lower(m.user_email)
     WHERE m.chat_id = $1 ORDER BY m.id`,
    [chatInternalId],
  );
  return rows.map((r) => {
    if (r.memberType === 'bot') {
      return {
        id: r.id, type: 'bot', botRefId: Number(r.botRefId), botId: Number(r.botTelegramId),
        username: r.botUsername, name: [r.botFirstName, r.botLastName].filter(Boolean).join(' '),
        firstName: r.botFirstName, lastName: r.botLastName || '', role: r.role, avatarColor: '#229ed9',
      };
    }
    return {
      id: r.id, type: 'user', email: r.userEmail, userId: r.userId ? Number(r.userId) : null,
      telegramId: r.userId ? TELEGRAM_USER_ID_BASE + Number(r.userId) : null,
      username: tgUsernameForEmail(r.userEmail), name: r.userName || r.userEmail,
      jobTitle: r.userJobTitle || '', department: r.userDepartment || '', role: r.role, avatarColor: r.userAvatarColor || '#5a6b7b',
    };
  });
}

function displayTitle(chat: ChatRow, members: any[], viewerEmail?: string | null): string {
  if (chat.type !== 'private') return chat.title || chat.username || `Chat ${chat.chatId}`;
  if (viewerEmail) {
    const other = members.find((m) => m.type === 'user' && String(m.email).toLowerCase() !== viewerEmail.toLowerCase()) || members.find((m) => m.type === 'bot');
    if (other) return other.name;
  }
  const firstUser = members.find((m) => m.type === 'user');
  const firstBot = members.find((m) => m.type === 'bot');
  return (firstBot || firstUser || { name: `Chat ${chat.chatId}` }).name;
}

async function userTgProfile(email: string) {
  const user = await getUser(email);
  if (!user) return null;
  const nameParts = splitName(user.name);
  return {
    email: user.email,
    id: TELEGRAM_USER_ID_BASE + Number(user.id),
    is_bot: false,
    name: user.name,
    firstName: nameParts.first_name,
    lastName: nameParts.last_name || '',
    username: tgUsernameForEmail(user.email),
    avatarColor: user.avatarColor,
    jobTitle: user.jobTitle,
  };
}

async function privateOtherMember(chat: ChatRow, members: any[], viewerBot: any) {
  if (chat.type !== 'private') return null;
  return members.find((m) => !(m.type === 'bot' && Number(m.botId) === Number(viewerBot.botId))) || null;
}

function telegramChatObject(chat: ChatRow, members: any[], viewerBot?: any) {
  if (chat.type === 'private') {
    const other = viewerBot
      ? members.find((m) => !(m.type === 'bot' && Number(m.botId) === Number(viewerBot.botId)))
      : members.find((m) => m.type === 'user') || members[0];
    if (other && other.type === 'user') {
      return { id: Number(chat.chatId), type: 'private', first_name: other.firstName || splitName(other.name).first_name, ...(other.lastName ? { last_name: other.lastName } : {}), username: other.username };
    }
    if (other && other.type === 'bot') {
      const nameParts = splitName(other.name);
      return { id: Number(chat.chatId), type: 'private', first_name: nameParts.first_name, ...(nameParts.last_name ? { last_name: nameParts.last_name } : {}), username: other.username };
    }
    return { id: Number(chat.chatId), type: 'private', first_name: 'Chat' };
  }
  return { id: Number(chat.chatId), type: chat.type, title: chat.title || chat.username || 'Chat', ...(chat.username ? { username: chat.username } : {}) };
}

async function getChatMemberInfo(chat: ChatRow) {
  return chatMemberRows(chat.id);
}

async function nextChatId(negative: boolean): Promise<number> {
  if (negative) {
    const row = await one<{ min: number }>(`SELECT coalesce(min(chat_id), -700000000)::bigint AS min FROM tg_chats WHERE chat_id < 0`);
    return Number(row?.min ?? -700000000) - 1;
  }
  const row = await one<{ max: number }>(`SELECT coalesce(max(chat_id), 700000000)::bigint AS max FROM tg_chats WHERE chat_id > 0`);
  return Number(row?.max ?? 700000000) + 1;
}

async function addMember(chatInternalId: number, member: { type: 'user'; email: string; role?: string } | { type: 'bot'; botId: number; role?: string }) {
  if (member.type === 'user') {
    const existing = await one(`SELECT 1 FROM tg_chat_members WHERE chat_id = $1 AND member_type = 'user' AND lower(user_email) = lower($2)`, [chatInternalId, member.email]);
    if (existing) return;
    await query(`INSERT INTO tg_chat_members (chat_id, member_type, user_email, role) VALUES ($1,'user',$2,$3)`, [chatInternalId, member.email, member.role || 'member']);
  } else {
    const existing = await one(`SELECT 1 FROM tg_chat_members WHERE chat_id = $1 AND member_type = 'bot' AND bot_id = $2`, [chatInternalId, member.botId]);
    if (existing) return;
    await query(`INSERT INTO tg_chat_members (chat_id, member_type, bot_id, role) VALUES ($1,'bot',$2,$3)`, [chatInternalId, member.botId, member.role || 'member']);
  }
}

async function chatSummary(chat: ChatRow, viewerEmail?: string | null) {
  const members = await getChatMemberInfo(chat);
  const last = await one<any>(
    `SELECT message_id AS "messageId", text, from_type AS "fromType", from_user_email AS "fromEmail", from_bot_id AS "botRefId", created_at AS "createdAt"
     FROM tg_messages WHERE chat_id = $1 AND deleted_at IS NULL ORDER BY message_id DESC LIMIT 1`,
    [chat.id],
  );
  let lastMessage: any = null;
  if (last) {
    let senderName = 'Unknown';
    if (last.fromType === 'bot') {
      const m = members.find((x) => x.type === 'bot' && x.botRefId === Number(last.botRefId));
      senderName = m?.name || 'Bot';
    } else {
      const m = members.find((x) => x.type === 'user' && String(x.email).toLowerCase() === String(last.fromEmail).toLowerCase());
      senderName = m?.name || last.fromEmail;
    }
    lastMessage = { messageId: last.messageId, text: last.text, fromType: last.fromType, senderName, createdAt: last.createdAt };
  }
  return {
    ...chat,
    chatId: Number(chat.chatId),
    title: displayTitle(chat, members, viewerEmail),
    rawTitle: chat.title,
    memberCount: members.length,
    members,
    bots: members.filter((m) => m.type === 'bot').map((m) => ({ botId: m.botId, username: m.username, name: m.name })),
    lastMessage,
  };
}

export async function listChats(opts: { email?: string; bot?: string | number; type?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.email) {
    const user = await requireUser(opts.email);
    params.push(user.email);
    where.push(`EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'user' AND lower(m.user_email) = lower($${params.length}))`);
  }
  if (opts.bot !== undefined && opts.bot !== null && String(opts.bot).trim() !== '') {
    const bot = await resolveBotRow(opts.bot);
    params.push(bot.id);
    where.push(`EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'bot' AND m.bot_id = $${params.length})`);
  }
  if (opts.type) {
    params.push(checkEnum(opts.type, CHAT_TYPES, 'chat type'));
    where.push(`c.type = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(c.title ${LIKE} $${params.length} OR c.username ${LIKE} $${params.length} OR c.topic ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 300));
  const rows = await query<any>(
    `SELECT ${CHAT_COLS} FROM tg_chats c ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY c.updated_at DESC, c.id DESC LIMIT $${params.length}`,
    params,
  );
  const out = [];
  for (const c of rows) out.push(await chatSummary(c, opts.email));
  out.sort((a, b) => {
    const ta = a.lastMessage?.createdAt || a.updatedAt;
    const tb = b.lastMessage?.createdAt || b.updatedAt;
    return new Date(tb).getTime() - new Date(ta).getTime() || b.chatId - a.chatId;
  });
  return out;
}

export async function getChat(chatRef: string | number, viewerEmail?: string) {
  const chat = await resolveChatRow(chatRef);
  const summary = await chatSummary(chat, viewerEmail);
  const typing = await activeTyping(chat.id);
  return { ...summary, typing };
}

export async function openChat(input: {
  type?: string; email?: string; bot?: string | number; withEmail?: string; title?: string;
  members?: string[]; bots?: (string | number)[]; topic?: string; actor?: string;
}) {
  const type = input.type ? checkEnum(input.type, CHAT_TYPES, 'chat type') : 'private';
  const user = await requireUser(input.email || input.actor);
  if (type === 'private') {
    if (input.bot !== undefined && input.bot !== null && String(input.bot).trim() !== '') {
      const bot = await requireActiveBot(input.bot);
      const existing = await one<any>(
        `SELECT ${CHAT_COLS} FROM tg_chats c WHERE c.type = 'private'
           AND EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'user' AND lower(m.user_email) = lower($1))
           AND EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'bot' AND m.bot_id = $2)
           AND (SELECT count(*)::int FROM tg_chat_members m WHERE m.chat_id = c.id) = 2
         LIMIT 1`,
        [user.email, bot.id],
      );
      if (existing) return getChat(existing.chatId, user.email);
      const insChat = await one<any>(
        `INSERT INTO tg_chats (chat_id, type, title, topic) VALUES ($1, 'private', '', $2) RETURNING id`,
        [await nextChatId(false), input.topic ?? ''],
      );
      const chatRow = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [insChat!.id]);
      await addMember(chatRow.id, { type: 'user', email: user.email });
      await addMember(chatRow.id, { type: 'bot', botId: bot.id });
      return getChat(chatRow.chatId, user.email);
    }
    if (input.withEmail) {
      const other = await requireUser(input.withEmail);
      if (other.email.toLowerCase() === user.email.toLowerCase()) badRequest('Cannot open a private chat with yourself');
      const existing = await one<any>(
        `SELECT ${CHAT_COLS} FROM tg_chats c WHERE c.type = 'private'
           AND EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'user' AND lower(m.user_email) = lower($1))
           AND EXISTS (SELECT 1 FROM tg_chat_members m WHERE m.chat_id = c.id AND m.member_type = 'user' AND lower(m.user_email) = lower($2))
           AND (SELECT count(*)::int FROM tg_chat_members m WHERE m.chat_id = c.id) = 2
         LIMIT 1`,
        [user.email, other.email],
      );
      if (existing) return getChat(existing.chatId, user.email);
      const insChat = await one<any>(`INSERT INTO tg_chats (chat_id, type, title, topic) VALUES ($1, 'private', '', $2) RETURNING id`, [await nextChatId(false), input.topic ?? '']);
      const chatRow = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [insChat!.id]);
      await addMember(chatRow.id, { type: 'user', email: user.email });
      await addMember(chatRow.id, { type: 'user', email: other.email });
      return getChat(chatRow.chatId, user.email);
    }
    badRequest('A private chat needs either bot (bot username/id) or withEmail (directory user email)');
  }
  const title = String(input.title ?? '').trim();
  if (!title) badRequest(`title is required for a ${type} chat`);
  const insChat = await one<any>(
    `INSERT INTO tg_chats (chat_id, type, title, topic) VALUES ($1, $2, $3, $4) RETURNING id`,
    [await nextChatId(true), type, title, input.topic ?? ''],
  );
  const chatRow = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [insChat!.id]);
  await addMember(chatRow.id, { type: 'user', email: user.email, role: 'admin' });
  for (const m of input.members || []) {
    const u = await requireUser(m);
    await addMember(chatRow.id, { type: 'user', email: u.email });
  }
  for (const b of input.bots || []) {
    const bot = await requireActiveBot(b);
    await addMember(chatRow.id, { type: 'bot', botId: bot.id });
  }
  return getChat(chatRow.chatId, user.email);
}

/* ───────────────────────────── messages ───────────────────────────── */

const MSG_COLS = `id, chat_id AS "chatId", message_id AS "messageId", from_type AS "fromType", from_user_email AS "fromUserEmail",
  from_bot_id AS "fromBotRefId", text, parse_mode AS "parseMode", reply_to_message_id AS "replyToMessageId",
  edited_at AS "editedAt", deleted_at AS "deletedAt", created_at AS "createdAt"`;

type MsgRow = {
  id: number; chatId: number; messageId: number; fromType: string; fromUserEmail: string | null; fromBotRefId: number | null;
  text: string; parseMode: string; replyToMessageId: number | null; editedAt: string | null; deletedAt: string | null; createdAt: string;
};

async function getMessageRowById(id: number): Promise<MsgRow> {
  const row = await one<any>(`SELECT ${MSG_COLS} FROM tg_messages WHERE id = $1`, [id]);
  if (!row) notFound(`Telegram message ${id}`);
  return row;
}

async function getMessageRowByMessageId(chatInternalId: number, messageId: number): Promise<MsgRow> {
  const row = await one<any>(`SELECT ${MSG_COLS} FROM tg_messages WHERE chat_id = $1 AND message_id = $2`, [chatInternalId, messageId]);
  if (!row) notFound(`Message ${messageId} in this chat`);
  return row;
}

async function loadSender(row: MsgRow) {
  if (row.fromType === 'bot') {
    const bot = row.fromBotRefId ? await one<any>(`SELECT ${BOT_COLS} FROM tg_bots WHERE id = $1`, [row.fromBotRefId]) : null;
    const name = bot ? [bot.firstName, bot.lastName].filter(Boolean).join(' ') : 'Bot';
    return {
      type: 'bot' as const, email: null as string | null, botId: bot ? Number(bot.botId) : null, botRefId: bot ? Number(bot.id) : null,
      telegramId: bot ? Number(bot.botId) : 0, name, firstName: bot?.firstName || 'Bot', lastName: bot?.lastName || '',
      username: bot?.username || 'bot', avatarColor: '#229ed9', isBot: true,
    };
  }
  const profile = row.fromUserEmail ? await userTgProfile(row.fromUserEmail) : null;
  return {
    type: 'user' as const, email: row.fromUserEmail, botId: null as number | null, botRefId: null as number | null,
    telegramId: profile?.id || 0, name: profile?.name || row.fromUserEmail || 'Unknown', firstName: profile?.firstName || 'User',
    lastName: profile?.lastName || '', username: profile?.username || 'user', avatarColor: profile?.avatarColor || '#5a6b7b', isBot: false,
  };
}

async function messageDto(row: MsgRow, chat: ChatRow, members: any[], viewerEmail?: string | null) {
  const sender = await loadSender(row);
  let replyTo: any = null;
  if (row.replyToMessageId != null) {
    const rr = await one<any>(`SELECT ${MSG_COLS} FROM tg_messages WHERE chat_id = $1 AND message_id = $2`, [chat.id, row.replyToMessageId]);
    if (rr) {
      const rs = await loadSender(rr);
      replyTo = { messageId: rr.messageId, text: rr.text, fromType: rr.fromType, fromName: rs.name, fromEmail: rs.email };
    }
  }
  return {
    id: row.id,
    chatId: Number(chat.chatId),
    chatType: chat.type,
    chatTitle: displayTitle(chat, members, viewerEmail),
    messageId: Number(row.messageId),
    fromType: row.fromType,
    isBot: row.fromType === 'bot',
    fromEmail: sender.email,
    fromBotId: sender.botId,
    fromTelegramId: sender.telegramId,
    fromName: sender.name,
    fromFirstName: sender.firstName,
    fromLastName: sender.lastName || '',
    fromUsername: sender.username,
    fromAvatarColor: sender.avatarColor,
    text: row.text,
    parseMode: row.parseMode || null,
    replyToMessageId: row.replyToMessageId != null ? Number(row.replyToMessageId) : null,
    replyTo,
    editedAt: row.editedAt,
    deletedAt: row.deletedAt,
    date: Math.floor(new Date(row.createdAt).getTime() / 1000),
    createdAt: row.createdAt,
  };
}

async function shapeMessageRows(rows: MsgRow[], chat?: ChatRow, viewerEmail?: string | null) {
  const chatMap = new Map<number, ChatRow>();
  const memberMap = new Map<number, any[]>();
  if (chat) { chatMap.set(chat.id, chat); memberMap.set(chat.id, await getChatMemberInfo(chat)); }
  for (const r of rows) {
    if (!chatMap.has(r.chatId)) {
      const c = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [r.chatId]);
      if (c) { chatMap.set(r.chatId, c); memberMap.set(r.chatId, await getChatMemberInfo(c)); }
    }
  }
  const out = [];
  for (const r of rows) {
    const c = chatMap.get(r.chatId)!;
    out.push(await messageDto(r, c, memberMap.get(r.chatId) || [], viewerEmail));
  }
  return out;
}

async function activeTyping(chatInternalId: number) {
  const threshold = new Date(Date.now() - 8000).toISOString();
  const rows = await query<any>(
    `SELECT a.action, a.created_at AS "createdAt", b.bot_id AS "botTelegramId", b.username AS "botUsername", b.first_name AS "botFirstName", b.last_name AS "botLastName"
     FROM tg_chat_actions a JOIN tg_bots b ON b.id = a.bot_id
     WHERE a.chat_id = $1 AND a.created_at >= $2 ORDER BY a.id DESC LIMIT 10`,
    [chatInternalId, threshold],
  );
  const seen = new Set<number>();
  const out = [];
  for (const r of rows) {
    const id = Number(r.botTelegramId);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ botId: id, username: r.botUsername, name: [r.botFirstName, r.botLastName].filter(Boolean).join(' '), action: r.action, at: r.createdAt });
  }
  return out;
}

async function insertChatMessage(chat: ChatRow, input: {
  fromType: 'user' | 'bot'; fromUserEmail?: string | null; fromBotRefId?: number | null;
  text: string; parseMode?: string; replyToMessageId?: number | null;
}): Promise<MsgRow> {
  let replyId: number | null = null;
  if (input.replyToMessageId !== undefined && input.replyToMessageId !== null) {
    const parent = await one<any>(`SELECT id FROM tg_messages WHERE chat_id = $1 AND message_id = $2`, [chat.id, Number(input.replyToMessageId)]);
    if (!parent) notFound(`Message ${input.replyToMessageId} in this chat`);
    replyId = Number(input.replyToMessageId);
  }
  const newId = await tx(async (client) => {
    const maxR = await client.query<{ max: number }>(`SELECT coalesce(max(message_id), 0)::int AS max FROM tg_messages WHERE chat_id = $1`, [chat.id]);
    const next = Number(maxR.rows[0]?.max ?? 0) + 1;
    const ins = await client.query<{ id: number }>(
      `INSERT INTO tg_messages (chat_id, message_id, from_type, from_user_email, from_bot_id, text, parse_mode, reply_to_message_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [chat.id, next, input.fromType, input.fromUserEmail ?? null, input.fromBotRefId ?? null, input.text, input.parseMode ?? '', replyId],
    );
    await client.query(`UPDATE tg_chats SET updated_at = now() WHERE id = $1`, [chat.id]);
    return Number(ins.rows[0].id);
  });
  return getMessageRowById(newId);
}

/** Build a Telegram Bot API Message JSON object from the perspective of viewerBot (for updates / Bot API responses). */
async function buildTelegramMessageJson(rowId: number, viewerBot?: any, depth = 0): Promise<any> {
  const row = await getMessageRowById(rowId);
  const chat = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [row.chatId]);
  const members = await getChatMemberInfo(chat.id);
  const sender = await loadSender(row);
  const from: any = sender.type === 'bot'
    ? { id: sender.telegramId, is_bot: true, first_name: sender.firstName, ...(sender.lastName ? { last_name: sender.lastName } : {}), username: sender.username }
    : { id: sender.telegramId, is_bot: false, first_name: sender.firstName, ...(sender.lastName ? { last_name: sender.lastName } : {}), username: sender.username };
  let chatObj: any;
  if (chat.type === 'private') {
    const other = viewerBot ? await privateOtherMember(chat, members, viewerBot) : (members.find((m) => m.type === 'user') || members[0]);
    if (other && other.type === 'user') chatObj = { id: Number(chat.chatId), type: 'private', first_name: other.firstName || splitName(other.name).first_name, ...(other.lastName ? { last_name: other.lastName } : {}), username: other.username };
    else if (other && other.type === 'bot') {
      const np = splitName(other.name);
      chatObj = { id: Number(chat.chatId), type: 'private', first_name: np.first_name, ...(np.last_name ? { last_name: np.last_name } : {}), username: other.username };
    } else chatObj = { id: Number(chat.chatId), type: 'private', first_name: 'Chat' };
  } else {
    chatObj = { id: Number(chat.chatId), type: chat.type, title: chat.title || chat.username || 'Chat', ...(chat.username ? { username: chat.username } : {}) };
  }
  const msg: any = {
    message_id: Number(row.messageId),
    from,
    chat: chatObj,
    date: Math.floor(new Date(row.createdAt).getTime() / 1000),
    text: row.text,
  };
  if (row.replyToMessageId != null) {
    if (depth === 0) {
      const rr = await one<any>(`SELECT id FROM tg_messages WHERE chat_id = $1 AND message_id = $2`, [chat.id, row.replyToMessageId]);
      if (rr) msg.reply_to_message = await buildTelegramMessageJson(rr.id, viewerBot, depth + 1);
    } else {
      const rr = await one<any>(`SELECT ${MSG_COLS} FROM tg_messages WHERE chat_id = $1 AND message_id = $2`, [chat.id, row.replyToMessageId]);
      if (rr) msg.reply_to_message = { message_id: Number(rr.messageId), chat: chatObj, date: Math.floor(new Date(rr.createdAt).getTime() / 1000), text: rr.text };
    }
  }
  if (row.editedAt) msg.edit_date = Math.floor(new Date(row.editedAt).getTime() / 1000);
  return msg;
}

export async function listMessages(opts: { chatId: string | number; limit?: number; beforeMessageId?: number; afterMessageId?: number; email?: string }) {
  const chat = await resolveChatRow(opts.chatId);
  const limit = Math.min(Math.max(opts.limit ?? 40, 1), 100);
  const params: unknown[] = [chat.id];
  let where = `chat_id = $1 AND deleted_at IS NULL`;
  let order = `message_id DESC`;
  if (opts.afterMessageId != null) {
    params.push(opts.afterMessageId);
    where += ` AND message_id > $${params.length}`;
    order = `message_id ASC`;
  } else if (opts.beforeMessageId != null) {
    params.push(opts.beforeMessageId);
    where += ` AND message_id < $${params.length}`;
    order = `message_id DESC`;
  }
  params.push(limit + 1);
  const rows = await query<any>(`SELECT ${MSG_COLS} FROM tg_messages WHERE ${where} ORDER BY ${order} LIMIT $${params.length}`, params);
  const hasMore = rows.length > limit;
  let slice = rows.slice(0, limit);
  if (order.endsWith('DESC')) slice = slice.reverse();
  const messages = await shapeMessageRows(slice, chat, opts.email);
  const members = await getChatMemberInfo(chat);
  return {
    chat: { ...chat, chatId: Number(chat.chatId), title: displayTitle(chat, members, opts.email) },
    hasMore,
    messages,
    typing: await activeTyping(chat.id),
  };
}

export async function sendUserMessage(input: { chatId: string | number; email?: string; text: string; replyToMessageId?: number | null }) {
  const text = checkText(input.text);
  const chat = await resolveChatRow(input.chatId);
  const user = await requireUser(input.email);
  const members = await getChatMemberInfo(chat);
  const isMember = members.some((m) => m.type === 'user' && String(m.email).toLowerCase() === user.email.toLowerCase());
  if (!isMember) throw new AppError(`${user.email} is not a member of this Telegram chat. Add them to the chat or send as a member.`, 403);
  const row = await insertChatMessage(chat, {
    fromType: 'user', fromUserEmail: user.email, text, replyToMessageId: input.replyToMessageId ?? null,
  });
  // Queue a Telegram update for every active bot member of this chat.
  const botRows = await query<any>(
    `SELECT b.id, b.bot_id AS "botId", b.username, b.first_name AS "firstName", b.last_name AS "lastName", b.token
     FROM tg_chat_members m JOIN tg_bots b ON b.id = m.bot_id
     WHERE m.chat_id = $1 AND m.member_type = 'bot' AND b.status = 'active' ORDER BY b.id`,
    [chat.id],
  );
  const notifiedBots: string[] = [];
  for (const b of botRows) {
    const tgMessage = await buildTelegramMessageJson(row.id, b);
    await query(
      `INSERT INTO tg_updates (bot_id, chat_id, message_row_id, update_type, payload) VALUES ($1,$2,$3,'message',$4::jsonb)`,
      [b.id, chat.id, row.id, JSON.stringify({ message: tgMessage })],
    );
    notifiedBots.push(`@${b.username}`);
  }
  const dto = await messageDto(row, chat, members, user.email);
  return { ...dto, notifiedBots };
}

export async function sendBotMessage(input: { bot?: string | number; chatId: string | number; text: string; replyToMessageId?: number | null; parseMode?: string }) {
  const bot = await requireActiveBot(input.bot);
  const text = checkText(input.text);
  const chat = await resolveChatRow(input.chatId);
  const members = await getChatMemberInfo(chat);
  const isMember = members.some((m) => m.type === 'bot' && Number(m.botId) === Number(bot.botId));
  if (!isMember) throw new AppError(`Bot @${bot.username} is not a member of chat ${chat.chatId}.`, 403);
  const row = await insertChatMessage(chat, {
    fromType: 'bot', fromBotRefId: bot.id, text, parseMode: input.parseMode ?? '', replyToMessageId: input.replyToMessageId ?? null,
  });
  return messageDto(row, chat, members);
}

export async function editBotMessage(input: { bot?: string | number; chatId: string | number; messageId: number; text: string; parseMode?: string }) {
  const bot = await requireActiveBot(input.bot);
  const text = checkText(input.text);
  const chat = await resolveChatRow(input.chatId);
  const row = await getMessageRowByMessageId(chat.id, Number(input.messageId));
  if (row.deletedAt) throw new AppError('Message was deleted and cannot be edited.', 409);
  if (row.fromType !== 'bot' || Number(row.fromBotRefId) !== Number(bot.id)) {
    throw new AppError(`Bot @${bot.username} can only edit its own messages.`, 403);
  }
  await query(
    `UPDATE tg_messages SET text = $2, parse_mode = $3, edited_at = now() WHERE id = $1`,
    [row.id, text, input.parseMode !== undefined ? String(input.parseMode ?? '') : row.parseMode],
  );
  const updated = await getMessageRowById(row.id);
  const members = await getChatMemberInfo(chat);
  return messageDto(updated, chat, members);
}

export async function deleteBotMessage(input: { bot?: string | number; chatId: string | number; messageId: number }) {
  const bot = await requireActiveBot(input.bot);
  const chat = await resolveChatRow(input.chatId);
  const row = await getMessageRowByMessageId(chat.id, Number(input.messageId));
  if (row.fromType !== 'bot' || Number(row.fromBotRefId) !== Number(bot.id)) {
    throw new AppError(`Bot @${bot.username} can only delete its own messages.`, 403);
  }
  if (!row.deletedAt) await query(`UPDATE tg_messages SET deleted_at = now() WHERE id = $1`, [row.id]);
  return { ok: true, deleted: true, chatId: Number(chat.chatId), messageId: Number(input.messageId) };
}

export async function sendChatAction(input: { bot?: string | number; chatId: string | number; action: string }) {
  const bot = await requireActiveBot(input.bot);
  const chat = await resolveChatRow(input.chatId);
  const action = checkEnum(String(input.action ?? ''), BOT_ACTIONS, 'chat action');
  const members = await getChatMemberInfo(chat);
  if (!members.some((m) => m.type === 'bot' && Number(m.botId) === Number(bot.botId))) {
    throw new AppError(`Bot @${bot.username} is not a member of chat ${chat.chatId}.`, 403);
  }
  await query(`INSERT INTO tg_chat_actions (chat_id, bot_id, action) VALUES ($1,$2,$3)`, [chat.id, bot.id, action]);
  return { ok: true, chatId: Number(chat.chatId), action, botId: Number(bot.botId), username: bot.username, at: new Date().toISOString() };
}

/* ───────────────────────────── updates (getUpdates) ───────────────────────────── */

async function fetchUpdateRows(bot: BotRow, opts: { offset?: number; limit?: number; timeoutSeconds?: number; allowedUpdates?: string[] }) {
  let confirmed = Number(bot.lastConfirmedUpdateId || 0);
  let start: number;
  if (opts.offset !== undefined && opts.offset !== null) {
    const off = Math.max(0, Math.trunc(Number(opts.offset)));
    if (!Number.isFinite(off)) badRequest('offset must be a number');
    if (off > confirmed + 1) {
      confirmed = off - 1;
      await query(`UPDATE tg_bots SET last_confirmed_update_id = $2, updated_at = now() WHERE id = $1`, [bot.id, confirmed]);
    }
    start = Math.max(off, confirmed + 1);
  } else {
    start = confirmed + 1;
  }
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 100);
  const timeout = Math.min(Math.max(Number(opts.timeoutSeconds ?? 0), 0), 30);
  const deadline = Date.now() + timeout * 1000;
  const allowed = opts.allowedUpdates && opts.allowedUpdates.length ? new Set(opts.allowedUpdates) : null;
  while (true) {
    const rows = await query<any>(
      `SELECT update_id AS "updateId", update_type AS "updateType", message_row_id AS "messageRowId", payload
       FROM tg_updates WHERE bot_id = $1 AND update_id >= $2 ORDER BY update_id ASC LIMIT $3`,
      [bot.id, start, limit],
    );
    const filtered = allowed ? rows.filter((r) => allowed.has(r.updateType)) : rows;
    if (filtered.length) {
      return { rows: filtered, start, confirmed, nextOffset: filtered[filtered.length - 1].updateId + 1 };
    }
    if (Date.now() >= deadline) return { rows: [], start, confirmed, nextOffset: start };
    await sleep(300);
  }
}

/** Internal/MCP getUpdates: Telegram-style Update list with camelCase message DTOs. */
export async function getUpdates(opts: { bot?: string | number; offset?: number; limit?: number; timeoutSeconds?: number; allowedUpdates?: string[] } = {}) {
  const bot = await requireActiveBot(opts.bot);
  const res = await fetchUpdateRows(bot, opts);
  const updates = [];
  for (const r of res.rows) {
    const msgRow = await getMessageRowById(Number(r.messageRowId));
    const chat = await one<any>(`SELECT ${CHAT_COLS} FROM tg_chats WHERE id = $1`, [msgRow.chatId]);
    const members = await getChatMemberInfo(chat.id);
    updates.push({ updateId: Number(r.updateId), updateType: r.updateType, message: await messageDto(msgRow, chat, members) });
  }
  return {
    bot: { botId: Number(bot.botId), username: bot.username, firstName: bot.firstName },
    updates,
    nextOffset: res.nextOffset,
    confirmedOffset: res.confirmed,
  };
}

/** Bot API getUpdates: returns Telegram-native Update objects. */
export async function botApiGetUpdates(bot: BotRow, opts: { offset?: number; limit?: number; timeoutSeconds?: number; allowedUpdates?: string[] } = {}) {
  const res = await fetchUpdateRows(bot, opts);
  return res.rows.map((r) => ({ update_id: Number(r.updateId), ...(r.payload && typeof r.payload === 'object' ? r.payload : JSON.parse(String(r.payload || '{}'))) }));
}

/* ───────────────────────────── search & summary ───────────────────────────── */

export async function searchMessages(opts: { q: string; chatId?: string | number; bot?: string | number; email?: string; limit?: number }) {
  const q = String(opts.q ?? '').trim();
  if (!q) badRequest('q is required');
  const params: unknown[] = [`%${q}%`];
  const where: string[] = ['m.text ' + LIKE + ' $1', 'm.deleted_at IS NULL'];
  if (opts.chatId !== undefined && opts.chatId !== null && String(opts.chatId).trim() !== '') {
    const chat = await resolveChatRow(opts.chatId);
    params.push(chat.id);
    where.push(`m.chat_id = $${params.length}`);
  }
  if (opts.bot !== undefined && opts.bot !== null && String(opts.bot).trim() !== '') {
    const bot = await resolveBotRow(opts.bot);
    params.push(bot.id);
    where.push(`EXISTS (SELECT 1 FROM tg_chat_members cm WHERE cm.chat_id = m.chat_id AND cm.member_type = 'bot' AND cm.bot_id = $${params.length})`);
  }
  if (opts.email) {
    const user = await requireUser(opts.email);
    params.push(user.email);
    where.push(`EXISTS (SELECT 1 FROM tg_chat_members cm WHERE cm.chat_id = m.chat_id AND cm.member_type = 'user' AND lower(cm.user_email) = lower($${params.length}))`);
  }
  params.push(Math.min(opts.limit ?? 25, 100));
  const rows = await query<any>(`SELECT ${MSG_COLS} FROM tg_messages m WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`, params);
  return { q, total: rows.length, messages: await shapeMessageRows(rows, undefined, opts.email) };
}

export async function summary() {
  const botStats = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS active FROM tg_bots`);
  const chatRows = await query<any>(`SELECT type, count(*)::int AS count FROM tg_chats GROUP BY type`);
  const chatByType = Object.fromEntries(chatRows.map((r) => [r.type, Number(r.count)]));
  const msgStats = await one<any>(`SELECT count(*)::int AS total, count(*) FILTER (WHERE deleted_at IS NULL)::int AS active FROM tg_messages`);
  const updateStats = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE u.update_id > coalesce(b.last_confirmed_update_id, 0))::int AS pending
     FROM tg_updates u JOIN tg_bots b ON b.id = u.bot_id`,
  );
  const recentChatRows = await query<any>(`SELECT ${CHAT_COLS} FROM tg_chats ORDER BY updated_at DESC, id DESC LIMIT 5`);
  const recentChats = [];
  for (const c of recentChatRows) recentChats.push(await chatSummary(c));
  return {
    bots: { total: Number(botStats?.total ?? 0), active: Number(botStats?.active ?? 0) },
    chats: {
      total: chatRows.reduce((s, r) => s + Number(r.count), 0),
      private: Number(chatByType.private ?? 0), group: Number(chatByType.group ?? 0),
      supergroup: Number(chatByType.supergroup ?? 0), channel: Number(chatByType.channel ?? 0),
    },
    messages: { total: Number(msgStats?.total ?? 0), active: Number(msgStats?.active ?? 0) },
    updates: { total: Number(updateStats?.total ?? 0), pending: Number(updateStats?.pending ?? 0) },
    recentChats,
  };
}

/* ───────────────────────────── Bot API helpers (Telegram snake_case) ───────────────────────────── */

export async function botApiGetChat(bot: BotRow, chatRef: string | number) {
  const chat = await resolveChatRow(chatRef);
  const members = await getChatMemberInfo(chat);
  return telegramChatObject(chat, members, bot);
}

export async function botApiSendMessage(bot: BotRow, input: { chatId: string | number; text: string; replyToMessageId?: number | null; parseMode?: string }) {
  const dto = await sendBotMessage({ bot: bot.botId, chatId: input.chatId, text: input.text, replyToMessageId: input.replyToMessageId, parseMode: input.parseMode });
  return buildTelegramMessageJson(dto.id, bot);
}

export async function botApiEditMessageText(bot: BotRow, input: { chatId: string | number; messageId: number; text: string; parseMode?: string }) {
  const dto = await editBotMessage({ bot: bot.botId, chatId: input.chatId, messageId: input.messageId, text: input.text, parseMode: input.parseMode });
  return buildTelegramMessageJson(dto.id, bot);
}

export async function botApiDeleteMessage(bot: BotRow, input: { chatId: string | number; messageId: number }) {
  await deleteBotMessage({ bot: bot.botId, chatId: input.chatId, messageId: input.messageId });
  return true;
}

export async function botApiSendChatAction(bot: BotRow, input: { chatId: string | number; action: string }) {
  await sendChatAction({ bot: bot.botId, chatId: input.chatId, action: input.action });
  return true;
}

export async function getMessageRowForApi(chatId: string | number, messageId: number) {
  const chat = await resolveChatRow(chatId);
  return getMessageRowByMessageId(chat.id, messageId);
}
