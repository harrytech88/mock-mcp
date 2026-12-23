import { randomUUID } from 'node:crypto';
import { query, one } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

export const MAIL_FOLDERS = ['inbox', 'sent', 'drafts', 'archive', 'trash', 'spam'] as const;
export type MailFolder = (typeof MAIL_FOLDERS)[number];

export interface Attachment {
  name: string;
  size?: number;
  contentType?: string;
  fileId?: number;
}

export interface Email {
  id: number;
  mailbox: string;
  folder: MailFolder;
  fromEmail: string;
  fromName: string | null;
  toEmails: string[];
  ccEmails: string[];
  bccEmails: string[];
  subject: string;
  body: string;
  importance: string;
  isRead: boolean;
  isStarred: boolean;
  threadId: string;
  inReplyTo: number | null;
  attachments: Attachment[];
  receivedAt: string;
  sentAt: string | null;
}

const COLS = `id, mailbox, folder, from_email AS "fromEmail", from_name AS "fromName",
  to_emails AS "toEmails", cc_emails AS "ccEmails", bcc_emails AS "bccEmails",
  subject, body, importance, is_read AS "isRead", is_starred AS "isStarred",
  thread_id AS "threadId", in_reply_to AS "inReplyTo", attachments,
  received_at AS "receivedAt", sent_at AS "sentAt"`;

function cleanAddresses(list: unknown): string[] {
  if (!list) return [];
  const arr = Array.isArray(list) ? list : String(list).split(/[,;]/);
  const out: string[] = [];
  for (const raw of arr) {
    const email = String(raw).trim();
    if (!email) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(`Invalid email address: "${email}"`, 400);
    if (!out.includes(email.toLowerCase())) out.push(email.toLowerCase());
  }
  return out;
}

function cleanAttachments(list: unknown): Attachment[] {
  if (!list) return [];
  if (!Array.isArray(list)) throw new AppError('attachments must be an array', 400);
  return list.map((a: any) => {
    if (!a || typeof a !== 'object' || !a.name) throw new AppError('Each attachment needs a "name"', 400);
    return {
      name: String(a.name),
      size: a.size != null ? Number(a.size) : undefined,
      contentType: a.contentType ? String(a.contentType) : undefined,
      fileId: a.fileId != null ? Number(a.fileId) : undefined,
    };
  });
}

function snippet(body: string, len = 180): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > len ? flat.slice(0, len) + '…' : flat;
}

function summarize(row: Email) {
  return {
    id: row.id,
    folder: row.folder,
    from: { email: row.fromEmail, name: row.fromName || row.fromEmail },
    to: row.toEmails,
    cc: row.ccEmails,
    subject: row.subject,
    preview: snippet(row.body),
    importance: row.importance,
    isRead: row.isRead,
    isStarred: row.isStarred,
    hasAttachments: row.attachments.length > 0,
    attachmentCount: row.attachments.length,
    threadId: row.threadId,
    receivedAt: row.receivedAt,
    sentAt: row.sentAt,
  };
}

function normalizeFolder(folder?: string): MailFolder {
  const f = (folder || 'inbox').toLowerCase();
  if (!MAIL_FOLDERS.includes(f as MailFolder)) {
    throw new AppError(`Invalid folder "${folder}". Valid folders: ${MAIL_FOLDERS.join(', ')}`, 400);
  }
  return f as MailFolder;
}

export async function listFolders(mailbox?: string) {
  const user = await requireUser(mailbox);
  const rows = await query<{ folder: MailFolder; total: number; unread: number }>(
    `SELECT folder, count(*)::int AS total, count(*) FILTER (WHERE NOT is_read)::int AS unread
     FROM emails WHERE mailbox = $1 GROUP BY folder`,
    [user.email],
  );
  const byFolder = Object.fromEntries(rows.map((r) => [r.folder, r]));
  return MAIL_FOLDERS.map((folder) => ({
    folder,
    total: byFolder[folder]?.total ?? 0,
    unread: folder === 'inbox' || folder === 'spam' ? byFolder[folder]?.unread ?? 0 : 0,
  }));
}

export async function listMessages(opts: {
  mailbox?: string;
  folder?: string;
  q?: string;
  unread?: boolean;
  starred?: boolean;
  limit?: number;
  offset?: number;
}) {
  const user = await requireUser(opts.mailbox);
  const folder = normalizeFolder(opts.folder);
  const where = ['mailbox = $1', 'folder = $2'];
  const params: unknown[] = [user.email, folder];
  if (opts.q) {
    params.push(`%${opts.q}%`);
    const p = `$${params.length}`;
    where.push(`(subject ILIKE ${p} OR body ILIKE ${p} OR from_email ILIKE ${p} OR from_name ILIKE ${p} OR to_emails::text ILIKE ${p} OR cc_emails::text ILIKE ${p})`);
  }
  if (opts.unread) where.push('NOT is_read');
  if (opts.starred) where.push('is_starred');
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
  const offset = Math.max(opts.offset ?? 0, 0);
  const totalRow = await one<{ total: number }>(`SELECT count(*)::int AS total FROM emails WHERE ${where.join(' AND ')}`, params);
  params.push(limit, offset);
  const rows = await query<Email>(
    `SELECT ${COLS} FROM emails WHERE ${where.join(' AND ')}
     ORDER BY received_at DESC, id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    mailbox: user.email,
    folder,
    total: totalRow?.total ?? 0,
    limit,
    offset,
    messages: rows.map(summarize),
  };
}

export async function getMessage(id: number, mailbox?: string) {
  const user = await requireUser(mailbox);
  const row = await one<Email>(`SELECT ${COLS} FROM emails WHERE id = $1 AND mailbox = $2`, [id, user.email]);
  if (!row) notFound(`Email ${id}`);
  const thread = await query<Email>(
    `SELECT ${COLS} FROM emails WHERE mailbox = $1 AND thread_id = $2 ORDER BY received_at ASC, id ASC`,
    [user.email, row.threadId],
  );
  const people = await userMap([row.fromEmail, ...row.toEmails, ...row.ccEmails]);
  return {
    ...row,
    from: { email: row.fromEmail, name: row.fromName || people[row.fromEmail]?.name || row.fromEmail },
    body: row.body,
    thread: thread.map((t) => ({
      id: t.id,
      folder: t.folder,
      fromEmail: t.fromEmail,
      fromName: t.fromName,
      subject: t.subject,
      preview: snippet(t.body, 140),
      isRead: t.isRead,
      receivedAt: t.receivedAt,
    })),
  };
}

interface SendInput {
  from?: string;
  to?: unknown;
  cc?: unknown;
  bcc?: unknown;
  subject?: string;
  body?: string;
  importance?: string;
  attachments?: unknown;
  /** internal: thread linkage */
  threadId?: string;
  inReplyTo?: number | null;
}

function importanceOf(v?: string): string {
  const i = (v || 'normal').toLowerCase();
  if (!['low', 'normal', 'high'].includes(i)) throw new AppError('importance must be low, normal or high', 400);
  return i;
}

async function deliver(input: SendInput, actor?: string) {
  const sender = await requireUser(input.from || actor);
  const to = cleanAddresses(input.to);
  const cc = cleanAddresses(input.cc);
  const bcc = cleanAddresses(input.bcc);
  if (!to.length && !cc.length && !bcc.length) badRequest('At least one recipient (to, cc or bcc) is required');
  const subject = (input.subject ?? '').trim() || '(no subject)';
  const body = input.body ?? '';
  const importance = importanceOf(input.importance);
  const attachments = cleanAttachments(input.attachments);
  const threadId = input.threadId || `${randomUUID()}@mail.acme.com`;
  const now = new Date().toISOString();

  const sent = await one<Email>(
    `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, in_reply_to, attachments, received_at, sent_at)
     VALUES ($1,'sent',$1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6,$7,$8,true,$9,$10,$11::jsonb,$12,$12) RETURNING ${COLS}`,
    [sender.email, sender.name, JSON.stringify(to), JSON.stringify(cc), JSON.stringify(bcc), subject, body, importance, threadId, input.inReplyTo ?? null, JSON.stringify(attachments), now],
  );

  const recipients = [...new Set([...to, ...cc, ...bcc])].filter((r) => r !== sender.email.toLowerCase());
  for (const rcpt of recipients) {
    await query(
      `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, in_reply_to, attachments, received_at)
       VALUES ($1,'inbox',$2,$3,$4::jsonb,$5::jsonb,'[]'::jsonb,$6,$7,$8,false,$9,$10,$11::jsonb,$12)`,
      [rcpt, sender.email, sender.name, JSON.stringify(to), JSON.stringify(cc), subject, body, importance, threadId, input.inReplyTo ?? null, JSON.stringify(attachments), now],
    );
  }
  return { sent: sent!, deliveredTo: recipients, threadId };
}

export async function sendEmail(input: SendInput & { actor?: string }) {
  return deliver(input, input.actor);
}

export async function saveDraft(input: SendInput & { draftId?: number; actor?: string }) {
  const sender = await requireUser(input.from || input.actor);
  const to = cleanAddresses(input.to);
  const cc = cleanAddresses(input.cc);
  const bcc = cleanAddresses(input.bcc);
  const subject = (input.subject ?? '').trim();
  const body = input.body ?? '';
  const importance = importanceOf(input.importance);
  const attachments = cleanAttachments(input.attachments);
  if (input.draftId) {
    const existing = await one<Email>(`SELECT ${COLS} FROM emails WHERE id = $1 AND mailbox = $2 AND folder = 'drafts'`, [input.draftId, sender.email]);
    if (!existing) notFound(`Draft ${input.draftId}`);
    const updated = await one<Email>(
      `UPDATE emails SET to_emails=$3::jsonb, cc_emails=$4::jsonb, bcc_emails=$5::jsonb, subject=$6, body=$7, importance=$8, attachments=$9::jsonb, received_at=now()
       WHERE id=$1 AND mailbox=$2 RETURNING ${COLS}`,
      [input.draftId, sender.email, JSON.stringify(to), JSON.stringify(cc), JSON.stringify(bcc), subject, body, importance, JSON.stringify(attachments)],
    );
    return { draft: updated!, updated: true };
  }
  const draft = await one<Email>(
    `INSERT INTO emails (mailbox, folder, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body, importance, is_read, thread_id, attachments, received_at)
     VALUES ($1,'drafts',$1,$2,$3::jsonb,$4::jsonb,$5::jsonb,$6,$7,$8,true,$9,$10::jsonb,now()) RETURNING ${COLS}`,
    [sender.email, sender.name, JSON.stringify(to), JSON.stringify(cc), JSON.stringify(bcc), subject, body, importance, `${randomUUID()}@mail.acme.com`, JSON.stringify(attachments)],
  );
  return { draft: draft!, updated: false };
}

export async function sendDraft(draftId: number, mailbox?: string) {
  const user = await requireUser(mailbox);
  const draft = await one<Email>(`SELECT ${COLS} FROM emails WHERE id=$1 AND mailbox=$2 AND folder='drafts'`, [draftId, user.email]);
  if (!draft) notFound(`Draft ${draftId}`);
  const result = await deliver({
    from: user.email,
    to: draft.toEmails,
    cc: draft.ccEmails,
    bcc: draft.bccEmails,
    subject: draft.subject,
    body: draft.body,
    importance: draft.importance,
    attachments: draft.attachments,
    threadId: draft.threadId,
  });
  await query(`DELETE FROM emails WHERE id=$1`, [draftId]);
  return result;
}

export async function replyToEmail(input: { id: number; mailbox?: string; body: string; replyAll?: boolean; actor?: string }) {
  const user = await requireUser(input.mailbox || input.actor);
  const original = await one<Email>(`SELECT ${COLS} FROM emails WHERE id=$1 AND mailbox=$2`, [input.id, user.email]);
  if (!original) notFound(`Email ${input.id}`);
  if (!input.body || !input.body.trim()) badRequest('Reply body is required');
  const subject = /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`;
  const to = [original.fromEmail];
  const cc: string[] = [];
  if (input.replyAll) {
    for (const addr of [...original.toEmails, ...original.ccEmails]) {
      if (addr !== user.email.toLowerCase() && !to.includes(addr)) cc.push(addr);
    }
  }
  return deliver(
    {
      from: user.email,
      to,
      cc,
      subject,
      body: input.body,
      importance: original.importance,
      threadId: original.threadId,
      inReplyTo: original.id,
    },
    user.email,
  );
}

export async function updateMessage(id: number, mailbox: string | undefined, patch: { isRead?: boolean; isStarred?: boolean; folder?: string }) {
  const user = await requireUser(mailbox);
  const existing = await one<Email>(`SELECT ${COLS} FROM emails WHERE id=$1 AND mailbox=$2`, [id, user.email]);
  if (!existing) notFound(`Email ${id}`);
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.isRead !== undefined) {
    params.push(Boolean(patch.isRead));
    sets.push(`is_read = $${params.length}`);
  }
  if (patch.isStarred !== undefined) {
    params.push(Boolean(patch.isStarred));
    sets.push(`is_starred = $${params.length}`);
  }
  if (patch.folder !== undefined) {
    const folder = normalizeFolder(patch.folder);
    params.push(folder);
    sets.push(`folder = $${params.length}`);
  }
  if (!sets.length) badRequest('Nothing to update. Provide isRead, isStarred and/or folder.');
  params.push(id, user.email);
  const row = await one<Email>(
    `UPDATE emails SET ${sets.join(', ')} WHERE id=$${params.length - 1} AND mailbox=$${params.length} RETURNING ${COLS}`,
    params,
  );
  return { message: summarize(row!), folder: row!.folder, isRead: row!.isRead, isStarred: row!.isStarred };
}

export async function moveMessage(id: number, mailbox: string | undefined, folder: string) {
  return updateMessage(id, mailbox, { folder });
}

export async function deleteMessage(id: number, mailbox: string | undefined, permanent = false) {
  const user = await requireUser(mailbox);
  const existing = await one<Email>(`SELECT ${COLS} FROM emails WHERE id=$1 AND mailbox=$2`, [id, user.email]);
  if (!existing) notFound(`Email ${id}`);
  if (permanent || existing.folder === 'trash') {
    await query(`DELETE FROM emails WHERE id=$1 AND mailbox=$2`, [id, user.email]);
    return { deleted: true, permanent: true, id };
  }
  await query(`UPDATE emails SET folder='trash' WHERE id=$1 AND mailbox=$2`, [id, user.email]);
  return { deleted: true, permanent: false, id, movedTo: 'trash' };
}

