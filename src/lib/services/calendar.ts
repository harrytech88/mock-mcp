import { randomInt } from 'node:crypto';
import { query, one, tx } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap } from './directory';

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3050';
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export const ATTENDEE_RESPONSES = ['needsAction', 'accepted', 'tentative', 'declined'] as const;

const EVENT_COLS = `e.id, e.title, e.description, e.location, e.start_at AS "startAt", e.end_at AS "endAt",
  e.all_day AS "allDay", e.timezone, e.organizer_email AS "organizerEmail", e.is_online AS "isOnline",
  e.meeting_code AS "meetingCode", e.join_url AS "joinUrl", e.dial_in AS "dialIn", e.status,
  e.created_at AS "createdAt", e.updated_at AS "updatedAt"`;

function newMeetingCode(): string {
  const part = (n: number) => Array.from({ length: n }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `m-${part(4)}-${part(4)}`;
}

async function uniqueMeetingCode(): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = newMeetingCode();
    const exists = await one(`SELECT 1 FROM cal_events WHERE meeting_code = $1`, [code]);
    if (!exists) return code;
  }
  throw new AppError('Could not allocate a meeting code', 500);
}

function parseDate(v: string | undefined | null, label: string): Date {
  if (!v) badRequest(`${label} is required (ISO 8601 date-time)`);
  const d = new Date(v);
  if (isNaN(d.getTime())) badRequest(`${label} is not a valid ISO 8601 date-time: "${v}"`);
  return d;
}

function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

interface AttendeeInput { email: string; role?: string; response?: string }

function normalizeAttendees(list: unknown): AttendeeInput[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) badRequest('attendees must be an array of emails or {email, role} objects');
  const out: AttendeeInput[] = [];
  for (const a of list) {
    const email = (typeof a === 'string' ? a : a?.email || '').trim().toLowerCase();
    if (!isEmail(email)) badRequest(`Invalid attendee email: "${typeof a === 'string' ? a : a?.email}"`);
    const role = typeof a === 'object' && a?.role ? String(a.role).toLowerCase() : 'required';
    if (!['required', 'optional'].includes(role)) badRequest('Attendee role must be required or optional');
    if (!out.some((x) => x.email === email)) out.push({ email, role });
  }
  return out;
}

async function attendeesFor(eventIds: number[]) {
  if (!eventIds.length) return {} as Record<number, any[]>;
  const rows = await query<any>(
    `SELECT id, event_id AS "eventId", email, role, response, responded_at AS "respondedAt"
     FROM cal_attendees WHERE event_id = ANY($1)
     ORDER BY CASE role WHEN 'organizer' THEN 0 WHEN 'required' THEN 1 ELSE 2 END, email`,
    [eventIds],
  );
  const people = await userMap(rows.map((r) => r.email));
  const grouped: Record<number, any[]> = {};
  for (const r of rows) {
    (grouped[r.eventId] ||= []).push({ ...r, name: people[r.email]?.name || null, jobTitle: people[r.email]?.jobTitle || null });
  }
  return grouped;
}

export async function listEvents(opts: { email?: string; start?: string; end?: string; limit?: number; includeCancelled?: boolean }) {
  const user = await requireUser(opts.email);
  const start = opts.start ? parseDate(opts.start, 'start') : new Date(Date.now() - 7 * 864e5);
  const end = opts.end ? parseDate(opts.end, 'end') : new Date(Date.now() + 30 * 864e5);
  const params: unknown[] = [user.email, start.toISOString(), end.toISOString()];
  const where = [`(lower(e.organizer_email) = lower($1) OR EXISTS (SELECT 1 FROM cal_attendees a WHERE a.event_id = e.id AND lower(a.email) = lower($1)))`,
    `e.end_at >= $2`, `e.start_at <= $3`];
  if (!opts.includeCancelled) where.push(`e.status <> 'cancelled'`);
  params.push(Math.min(opts.limit ?? 200, 500));
  const rows = await query<any>(
    `SELECT ${EVENT_COLS} FROM cal_events e WHERE ${where.join(' AND ')} ORDER BY e.start_at ASC LIMIT $${params.length}`,
    params,
  );
  const att = await attendeesFor(rows.map((r) => r.id));
  return rows.map((r) => {
    const attendees = att[r.id] || [];
    const mine = attendees.find((a) => a.email.toLowerCase() === user.email.toLowerCase());
    return { ...r, attendees, attendeeCount: attendees.length, myResponse: mine?.response ?? null, isOrganizer: r.organizerEmail.toLowerCase() === user.email.toLowerCase() };
  });
}

export async function getEvent(id: number) {
  const row = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [id]);
  if (!row) notFound(`Calendar event ${id}`);
  const att = await attendeesFor([id]);
  const chatCount = await one<{ count: number }>(`SELECT count(*)::int AS count FROM cal_chat WHERE event_id = $1`, [id]);
  const organizer = await userMap([row.organizerEmail]);
  return { ...row, organizerName: organizer[row.organizerEmail]?.name || row.organizerEmail, attendees: att[id] || [], chatCount: chatCount?.count ?? 0 };
}

export async function createEvent(input: {
  organizer?: string;
  actor?: string;
  title: string;
  description?: string;
  location?: string;
  startAt: string;
  endAt: string;
  allDay?: boolean;
  timezone?: string;
  attendees?: unknown;
  onlineMeeting?: boolean;
  teamsMeeting?: boolean;
}) {
  const organizer = await requireUser(input.organizer || input.actor);
  if (!input.title || !input.title.trim()) badRequest('title is required');
  const start = parseDate(input.startAt, 'startAt');
  const end = parseDate(input.endAt, 'endAt');
  if (end.getTime() <= start.getTime()) badRequest('endAt must be after startAt');
  const attendees = normalizeAttendees(input.attendees).filter((a) => a.email !== organizer.email.toLowerCase());
  const wantsTeams = Boolean(input.onlineMeeting ?? input.teamsMeeting);
  const meetingCode = wantsTeams ? await uniqueMeetingCode() : null;
  const joinUrl = meetingCode ? `${APP_URL}/teams/${meetingCode}` : null;
  const dialIn = meetingCode ? `+1 555-0100,,${randomInt(1000000, 9999999)}#` : null;
  const tz = input.timezone || organizer.timezone || 'Asia/Ho_Chi_Minh';

  const id = await tx(async (client) => {
    const ins = await client.query<{ id: number }>(
      `INSERT INTO cal_events (title, description, location, start_at, end_at, all_day, timezone, organizer_email, is_online, meeting_code, join_url, dial_in)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
      [input.title.trim(), input.description || '', input.location || '', start.toISOString(), end.toISOString(), Boolean(input.allDay), tz, organizer.email, wantsTeams, meetingCode, joinUrl, dialIn],
    );
    const eventId = ins.rows[0].id;
    await client.query(`INSERT INTO cal_attendees (event_id, email, role, response, responded_at) VALUES ($1,$2,'organizer','accepted',now())`, [eventId, organizer.email]);
    for (const a of attendees) {
      await client.query(`INSERT INTO cal_attendees (event_id, email, role, response) VALUES ($1,$2,$3,'needsAction')`, [eventId, a.email, a.role || 'required']);
    }
    return eventId;
  });
  return getEvent(id);
}

export async function updateEvent(
  id: number,
  patch: {
    actor?: string;
    title?: string;
    description?: string;
    location?: string;
    startAt?: string;
    endAt?: string;
    allDay?: boolean;
    onlineMeeting?: boolean;
    addAttendees?: unknown;
    removeAttendees?: string[];
  },
) {
  const existing = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [id]);
  if (!existing) notFound(`Calendar event ${id}`);
  if (patch.actor) {
    const actor = await requireUser(patch.actor);
    if (actor.email.toLowerCase() !== existing.organizerEmail.toLowerCase()) throw new AppError('Only the organizer can update this event', 403);
  }
  if (existing.status === 'cancelled') badRequest('Event is cancelled and cannot be updated');
  const start = patch.startAt !== undefined ? parseDate(patch.startAt, 'startAt') : new Date(existing.startAt);
  const end = patch.endAt !== undefined ? parseDate(patch.endAt, 'endAt') : new Date(existing.endAt);
  if (end.getTime() <= start.getTime()) badRequest('endAt must be after startAt');
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.title !== undefined) {
    if (!patch.title.trim()) badRequest('title cannot be empty');
    set('title', patch.title.trim());
  }
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.location !== undefined) set('location', patch.location);
  if (patch.startAt !== undefined) set('start_at', start.toISOString());
  if (patch.endAt !== undefined) set('end_at', end.toISOString());
  if (patch.allDay !== undefined) set('all_day', Boolean(patch.allDay));
  if (patch.onlineMeeting !== undefined) {
    if (patch.onlineMeeting && !existing.meetingCode) {
      const code = await uniqueMeetingCode();
      set('is_online', true);
      set('meeting_code', code);
      set('join_url', `${APP_URL}/teams/${code}`);
      set('dial_in', `+1 555-0100,,${randomInt(1000000, 9999999)}#`);
    } else if (!patch.onlineMeeting) {
      set('is_online', false);
      set('meeting_code', null);
      set('join_url', null);
      set('dial_in', null);
    }
  }
  const add = normalizeAttendees(patch.addAttendees);
  const remove = (patch.removeAttendees || []).map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(id);
    await query(`UPDATE cal_events SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  for (const a of add) {
    if (a.email === existing.organizerEmail.toLowerCase()) continue;
    await query(
      `INSERT INTO cal_attendees (event_id, email, role, response) VALUES ($1,$2,$3,'needsAction')
       ON CONFLICT (event_id, email) DO UPDATE SET role = EXCLUDED.role`,
      [id, a.email, a.role || 'required'],
    );
  }
  for (const email of remove) {
    if (email === existing.organizerEmail.toLowerCase()) badRequest('Cannot remove the organizer from the event');
    await query(`DELETE FROM cal_attendees WHERE event_id = $1 AND lower(email) = $2`, [id, email]);
  }
  if (sets.length || add.length || remove.length) await query(`UPDATE cal_events SET updated_at = now() WHERE id = $1`, [id]);
  return getEvent(id);
}

export async function cancelEvent(id: number, actor?: string) {
  const existing = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [id]);
  if (!existing) notFound(`Calendar event ${id}`);
  if (actor) {
    const user = await requireUser(actor);
    if (user.email.toLowerCase() !== existing.organizerEmail.toLowerCase()) throw new AppError('Only the organizer can cancel this event', 403);
  }
  await query(`UPDATE cal_events SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
  return { cancelled: true, id, title: existing.title };
}

export async function respondInvite(input: { eventId: number; email?: string; response: string; actor?: string }) {
  const response = String(input.response || '').toLowerCase();
  if (!['accepted', 'tentative', 'declined'].includes(response)) badRequest('response must be accepted, tentative or declined');
  const user = await requireUser(input.email || input.actor);
  const event = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [input.eventId]);
  if (!event) notFound(`Calendar event ${input.eventId}`);
  if (event.status === 'cancelled') badRequest('Event is cancelled');
  const att = await one<any>(`SELECT id, role, response FROM cal_attendees WHERE event_id = $1 AND lower(email) = lower($2)`, [input.eventId, user.email]);
  if (!att) throw new AppError(`${user.email} is not an attendee of event ${input.eventId}`, 400);
  if (att.role === 'organizer' && response === 'declined') badRequest('The organizer cannot decline their own meeting (cancel it instead)');
  const updated = await one<any>(
    `UPDATE cal_attendees SET response = $2, responded_at = now() WHERE id = $1 RETURNING id, event_id AS "eventId", email, role, response, responded_at AS "respondedAt"`,
    [att.id, response],
  );
  return { ...updated, event: { id: event.id, title: event.title, startAt: event.startAt, endAt: event.endAt, joinUrl: event.joinUrl, meetingCode: event.meetingCode } };
}

export async function listInvitations(opts: { email?: string; pendingOnly?: boolean; limit?: number }) {
  const user = await requireUser(opts.email);
  const params: unknown[] = [user.email];
  const where = [`lower(a.email) = lower($1)`, `a.role <> 'organizer'`, `e.status = 'confirmed'`];
  if (opts.pendingOnly) where.push(`a.response = 'needsAction'`);
  params.push(Math.min(opts.limit ?? 50, 200));
  const rows = await query<any>(
    `SELECT ${EVENT_COLS}, a.role AS "attendeeRole", a.response AS "myResponse", a.responded_at AS "respondedAt"
     FROM cal_attendees a JOIN cal_events e ON e.id = a.event_id
     WHERE ${where.join(' AND ')} ORDER BY (a.response = 'needsAction') DESC, e.start_at ASC LIMIT $${params.length}`,
    params,
  );
  const organizer = await userMap(rows.map((r) => r.organizerEmail));
  return rows.map((r) => ({ ...r, organizerName: organizer[r.organizerEmail]?.name || r.organizerEmail }));
}

export async function checkAvailability(opts: { emails: string[]; start: string; end: string }) {
  const emails = [...new Set((opts.emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  if (!emails.length) badRequest('At least one email is required');
  const start = parseDate(opts.start, 'start');
  const end = parseDate(opts.end, 'end');
  if (end.getTime() <= start.getTime()) badRequest('end must be after start');
  const rows = await query<any>(
    `SELECT ${EVENT_COLS}, a.email AS "attendeeEmail", a.response AS "attendeeResponse", a.role AS "attendeeRole"
     FROM cal_events e JOIN cal_attendees a ON a.event_id = e.id
     WHERE lower(a.email) = ANY($1) AND e.status <> 'cancelled' AND a.response <> 'declined'
       AND e.end_at > $2 AND e.start_at < $3
     ORDER BY e.start_at ASC`,
    [emails, start.toISOString(), end.toISOString()],
  );
  const results = emails.map((email) => {
    const busy = rows
      .filter((r) => r.attendeeEmail.toLowerCase() === email)
      .map((r) => ({ eventId: r.id, title: r.title, startAt: r.startAt, endAt: r.endAt, isOnline: r.isOnline, response: r.attendeeResponse, isOrganizer: r.attendeeRole === 'organizer' }));
    return { email, isFree: busy.length === 0, busy };
  });
  return { start: start.toISOString(), end: end.toISOString(), allFree: results.every((r) => r.isFree), results };
}

async function chatFor(eventId: number) {
  const rows = await query<any>(
    `SELECT id, event_id AS "eventId", author_email AS "authorEmail", body, created_at AS "createdAt" FROM cal_chat WHERE event_id = $1 ORDER BY created_at ASC, id ASC`,
    [eventId],
  );
  const people = await userMap(rows.map((r) => r.authorEmail));
  return rows.map((r) => ({ ...r, authorName: people[r.authorEmail]?.name || r.authorEmail }));
}

export async function listMeetingChat(eventId: number) {
  const event = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [eventId]);
  if (!event) notFound(`Calendar event ${eventId}`);
  return { eventId, meetingCode: event.meetingCode, messages: await chatFor(eventId) };
}

export async function sendMeetingChat(eventId: number, authorEmail: string | undefined, body: string) {
  if (!body || !body.trim()) badRequest('Message body is required');
  const event = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.id = $1`, [eventId]);
  if (!event) notFound(`Calendar event ${eventId}`);
  const user = await requireUser(authorEmail);
  const isAtt = await one(`SELECT 1 FROM cal_attendees WHERE event_id = $1 AND lower(email) = lower($2)`, [eventId, user.email]);
  if (!isAtt) throw new AppError(`${user.email} is not a participant of this meeting`, 403);
  const row = await one<any>(
    `INSERT INTO cal_chat (event_id, author_email, body) VALUES ($1,$2,$3) RETURNING id, event_id AS "eventId", author_email AS "authorEmail", body, created_at AS "createdAt"`,
    [eventId, user.email, body.trim()],
  );
  return { ...row, authorName: user.name };
}

export async function getMeetingByCode(code: string) {
  const row = await one<any>(`SELECT ${EVENT_COLS} FROM cal_events e WHERE e.meeting_code = $1`, [code]);
  if (!row) notFound(`Teams meeting "${code}"`);
  const att = await attendeesFor([row.id]);
  const organizer = await userMap([row.organizerEmail]);
  return { ...row, organizerName: organizer[row.organizerEmail]?.name || row.organizerEmail, attendees: att[row.id] || [], messages: await chatFor(row.id) };
}

export async function sendMeetingChatByCode(code: string, authorEmail: string | undefined, body: string) {
  const row = await one<{ id: number }>(`SELECT id FROM cal_events WHERE meeting_code = $1`, [code]);
  if (!row) notFound(`Teams meeting "${code}"`);
  return sendMeetingChat(row.id, authorEmail, body);
}
