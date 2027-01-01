import { query, one, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, userMap, getUser } from './directory';

export const ROOM_STATUSES = ['active', 'maintenance', 'inactive'] as const;
export const BOOKING_STATUSES = ['confirmed', 'cancelled'] as const;
export const SLOT_MINUTES = 30;

const LIKE = 'ILIKE';

/** FROM item that expands a JSON array column into rows aliased `a` with a text column `value`. */
const jsonValues = (col: string) => (isSqlite() ? `json_each(${col}) a` : `jsonb_array_elements_text(${col}) AS a(value)`);

/* ───────────────────────────── time helpers (30-minute blocks) ───────────────────────────── */

/** Parse 'HH:MM' (or 'H:MM') → minutes since midnight. Accepts only exact 30-minute boundaries. */
export function parseBlockTime(value: string | undefined | null, label = 'time'): number {
  if (value === undefined || value === null || String(value).trim() === '') badRequest(`${label} is required (HH:MM)`);
  const s = String(value).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) badRequest(`${label} must be in HH:MM format (e.g. "08:30")`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) badRequest(`${label} is not a valid time: "${value}"`);
  if (min % SLOT_MINUTES !== 0) {
    throw new AppError(`${label} "${value}" must be on a ${SLOT_MINUTES}-minute block boundary (:00 or :30).`, 400);
  }
  return h * 60 + min;
}

/** minutes since midnight → 'HH:MM' */
export function formatBlockTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function checkDateStr(v: string | undefined | null, label = 'date'): string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) badRequest(`${label} must be a date in YYYY-MM-DD format`);
  const d = new Date(`${v}T00:00:00Z`);
  if (isNaN(d.getTime())) badRequest(`${label} is not a valid date: ${v}`);
  return v;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function cleanAmenities(list: unknown): string[] {
  if (list === undefined || list === null) return [];
  const arr = Array.isArray(list) ? list : typeof list === 'string' ? list.split(',') : null;
  if (!arr) badRequest('amenities must be an array of strings (e.g. ["tv","whiteboard"])');
  const out: string[] = [];
  for (const raw of arr) {
    const a = String(raw).trim().toLowerCase();
    if (a && !out.includes(a)) out.push(a);
  }
  return out;
}

async function cleanAttendees(list: unknown, organizerEmail: string): Promise<string[]> {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) badRequest('attendees must be an array of directory user emails');
  const out: string[] = [];
  for (const raw of list) {
    const email = String(raw).trim();
    if (!email) continue;
    const user = await requireUser(email); // participants come from the shared employee directory
    if (user.email.toLowerCase() !== organizerEmail.toLowerCase() && !out.includes(user.email)) out.push(user.email);
  }
  return out;
}

const ROOM_COLS = `r.id, r.name, r.location, r.capacity, r.open_time AS "openTime", r.close_time AS "closeTime", r.amenities,
  r.description, r.status, r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

function shapeRoom(row: any) {
  const openMin = parseBlockTime(row.openTime, 'openTime');
  const closeMin = parseBlockTime(row.closeTime, 'closeTime');
  return {
    ...row,
    capacity: Number(row.capacity),
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
    slotsPerDay: Math.max(0, (closeMin - openMin) / SLOT_MINUTES),
  };
}

async function resolveRoom(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('room is required (room id or name)');
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT ${ROOM_COLS} FROM rm_rooms r WHERE r.id = $1`, [Number(s)])
    : await one<any>(`SELECT ${ROOM_COLS} FROM rm_rooms r WHERE lower(r.name) = lower($1)`, [s]);
  if (!row) notFound(`Room "${s}"`);
  return shapeRoom(row);
}

const BOOKING_COLS = `b.id, b.room_id AS "roomId", b.title, b.purpose, b.organizer_email AS "organizerEmail", b.attendees,
  b.booking_date AS "date", b.start_time AS "startTime", b.end_time AS "endTime", b.status, b.cancel_reason AS "cancelReason",
  b.created_by AS "createdBy", b.created_at AS "createdAt", b.updated_at AS "updatedAt"`;

function shapeBooking(row: any, room?: any) {
  const attendees: string[] = Array.isArray(row.attendees) ? row.attendees : [];
  const organizer = String(row.organizerEmail || '').toLowerCase();
  const participants = [organizer, ...attendees.map((a) => a.toLowerCase()).filter((a) => a !== organizer)];
  const capacity = room ? Number(room.capacity) : row.roomCapacity != null ? Number(row.roomCapacity) : null;
  return {
    ...row,
    attendees,
    participantCount: participants.length,
    participants,
    capacity,
    seatsLeft: capacity != null ? capacity - participants.length : null,
    durationMinutes: parseBlockTime(row.endTime, 'endTime') - parseBlockTime(row.startTime, 'startTime'),
    roomName: room?.name ?? row.roomName ?? null,
    roomLocation: room?.location ?? row.roomLocation ?? null,
  };
}

async function enrichBookings(rows: any[]) {
  const emails = new Set<string>();
  for (const r of rows) {
    if (r.organizerEmail) emails.add(r.organizerEmail);
    for (const a of Array.isArray(r.attendees) ? r.attendees : []) emails.add(a);
  }
  const people = await userMap([...emails]);
  return rows.map((r) => ({
    ...r,
    organizerName: people[r.organizerEmail]?.name || r.organizerEmail,
    attendeeDetails: (Array.isArray(r.attendees) ? r.attendees : []).map((e: string) => ({ email: e, name: people[e]?.name || e, jobTitle: people[e]?.jobTitle || null })),
  }));
}

async function getBookingRow(id: number) {
  const row = await one<any>(
    `SELECT ${BOOKING_COLS}, r.name AS "roomName", r.location AS "roomLocation", r.capacity AS "roomCapacity", r.open_time AS "roomOpenTime", r.close_time AS "roomCloseTime", r.status AS "roomStatus"
     FROM rm_bookings b JOIN rm_rooms r ON r.id = b.room_id WHERE b.id = $1`,
    [id],
  );
  if (!row) notFound(`Booking ${id}`);
  return row;
}

/* ───────────────────────────── rooms ───────────────────────────── */

export async function listRooms(opts: { minCapacity?: number; location?: string; amenity?: string; status?: string; q?: string } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.minCapacity !== undefined) {
    params.push(Number(opts.minCapacity));
    where.push(`r.capacity >= $${params.length}`);
  }
  if (opts.location) {
    params.push(`%${opts.location}%`);
    where.push(`r.location ${LIKE} $${params.length}`);
  }
  if (opts.amenity) {
    params.push(opts.amenity.trim().toLowerCase());
    where.push(`EXISTS (SELECT 1 FROM ${jsonValues('r.amenities')} WHERE lower(a.value) = $${params.length})`);
  }
  if (opts.status) {
    const st = ROOM_STATUSES.find((s) => s === opts.status!.toLowerCase());
    if (!st) badRequest(`status must be one of: ${ROOM_STATUSES.join(', ')}`);
    params.push(st);
    where.push(`r.status = $${params.length}`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(r.name ${LIKE} $${params.length} OR r.location ${LIKE} $${params.length} OR r.description ${LIKE} $${params.length})`);
  }
  const rows = await query<any>(
    `SELECT ${ROOM_COLS},
       (SELECT count(*)::int FROM rm_bookings b WHERE b.room_id = r.id AND b.booking_date = ${'$' + (params.length + 1)} AND b.status = 'confirmed') AS "bookingsOnDate"
     FROM rm_rooms r ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE r.status WHEN 'active' THEN 0 WHEN 'maintenance' THEN 1 ELSE 2 END, r.capacity DESC, r.name`,
    [...params, localToday()],
  );
  return rows.map(shapeRoom);
}

export async function getRoom(ref: string | number) {
  const room = await resolveRoom(ref);
  const today = localToday();
  const bookings = await query<any>(
    `SELECT ${BOOKING_COLS} FROM rm_bookings b WHERE b.room_id = $1 AND b.status = 'confirmed' AND b.booking_date >= $2 ORDER BY b.booking_date, b.start_time LIMIT 15`,
    [room.id, today],
  );
  const shaped = await enrichBookings(bookings.map((b) => shapeBooking(b, room)));
  return { ...room, upcomingBookings: shaped, upcomingCount: shaped.length };
}

export async function createRoom(input: {
  name: string;
  capacity: number;
  openTime: string;
  closeTime: string;
  location?: string;
  amenities?: unknown;
  description?: string;
  status?: string;
}) {
  const name = (input.name || '').trim();
  if (!name) badRequest('name is required');
  const capacity = Number(input.capacity);
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) badRequest('capacity (max seats) must be an integer between 1 and 500');
  const openMin = parseBlockTime(input.openTime, 'openTime');
  const closeMin = parseBlockTime(input.closeTime, 'closeTime');
  if (closeMin <= openMin) badRequest('closeTime must be after openTime');
  const status = input.status ? (ROOM_STATUSES.find((s) => s === input.status!.toLowerCase()) ?? badRequest(`status must be one of: ${ROOM_STATUSES.join(', ')}`)) : 'active';
  const dup = await one(`SELECT 1 FROM rm_rooms WHERE lower(name) = lower($1)`, [name]);
  if (dup) throw new AppError(`Room "${name}" already exists`, 409);
  const row = await one<any>(
    `INSERT INTO rm_rooms (name, location, capacity, open_time, close_time, amenities, description, status)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) RETURNING ${ROOM_COLS.replace(/r\./g, '')}`,
    [name, input.location || '', capacity, formatBlockTime(openMin), formatBlockTime(closeMin), JSON.stringify(cleanAmenities(input.amenities)), input.description || '', status],
  );
  return shapeRoom({ ...row, amenities: cleanAmenities(input.amenities) });
}

export async function updateRoom(ref: string | number, patch: {
  name?: string;
  capacity?: number;
  openTime?: string;
  closeTime?: string;
  location?: string;
  amenities?: unknown;
  description?: string;
  status?: string;
}) {
  const room = await resolveRoom(ref);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name) badRequest('name cannot be empty');
    const dup = await one(`SELECT 1 FROM rm_rooms WHERE lower(name) = lower($1) AND id <> $2`, [name, room.id]);
    if (dup) throw new AppError(`Room "${name}" already exists`, 409);
    set('name', name);
  }
  if (patch.capacity !== undefined) {
    const capacity = Number(patch.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) badRequest('capacity (max seats) must be an integer between 1 and 500');
    const future = await query<any>(
      `SELECT id, title, booking_date AS date, organizer_email AS "organizerEmail", attendees FROM rm_bookings WHERE room_id = $1 AND status = 'confirmed' AND booking_date >= $2`,
      [room.id, localToday()],
    );
    const tooBig = future.filter((b) => 1 + (Array.isArray(b.attendees) ? b.attendees.length : 0) > capacity);
    if (tooBig.length) throw new AppError(`capacity ${capacity} is smaller than the participants of ${tooBig.length} upcoming booking(s) (e.g. booking ${tooBig[0].id} on ${tooBig[0].date}). Update those bookings first.`, 409);
    set('capacity', capacity);
  }
  const openMin = patch.openTime !== undefined ? parseBlockTime(patch.openTime, 'openTime') : parseBlockTime(room.openTime, 'openTime');
  const closeMin = patch.closeTime !== undefined ? parseBlockTime(patch.closeTime, 'closeTime') : parseBlockTime(room.closeTime, 'closeTime');
  if (closeMin <= openMin) badRequest('closeTime must be after openTime');
  if (patch.openTime !== undefined || patch.closeTime !== undefined) {
    const newOpen = formatBlockTime(openMin);
    const newClose = formatBlockTime(closeMin);
    const conflicts = await query<any>(
      `SELECT id, title, booking_date AS date, start_time AS "startTime", end_time AS "endTime" FROM rm_bookings
       WHERE room_id = $1 AND status = 'confirmed' AND booking_date >= $2 AND (start_time < $3 OR end_time > $4) ORDER BY booking_date, start_time`,
      [room.id, localToday(), newOpen, newClose],
    );
    if (conflicts.length) {
      const c = conflicts[0];
      throw new AppError(`New opening hours ${newOpen}–${newClose} conflict with ${conflicts.length} existing booking(s), e.g. booking ${c.id} on ${c.date} ${c.startTime}–${c.endTime}. Move or cancel them first.`, 409);
    }
    set('open_time', newOpen);
    set('close_time', newClose);
  }
  if (patch.location !== undefined) set('location', patch.location);
  if (patch.amenities !== undefined) set('amenities', JSON.stringify(cleanAmenities(patch.amenities)));
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.status !== undefined) {
    const status = ROOM_STATUSES.find((s) => s === patch.status!.toLowerCase());
    if (!status) badRequest(`status must be one of: ${ROOM_STATUSES.join(', ')}`);
    if (status !== 'active' && room.status === 'active') {
      const upcoming = await one<{ count: number }>(`SELECT count(*)::int AS count FROM rm_bookings WHERE room_id = $1 AND status = 'confirmed' AND booking_date >= $2`, [room.id, localToday()]);
      if ((upcoming?.count ?? 0) > 0) {
        throw new AppError(`Cannot set room to "${status}": ${upcoming!.count} upcoming confirmed booking(s) exist. Move or cancel them first.`, 409);
      }
    }
    set('status', status);
  }
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(room.id);
    await query(`UPDATE rm_rooms SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  return resolveRoom(room.id);
}

export async function deleteRoom(ref: string | number) {
  const room = await resolveRoom(ref);
  const used = await one<{ count: number }>(`SELECT count(*)::int AS count FROM rm_bookings WHERE room_id = $1`, [room.id]);
  if ((used?.count ?? 0) > 0) {
    throw new AppError(`Cannot delete room "${room.name}": ${used!.count} booking record(s) exist. Set status to "inactive" instead.`, 409);
  }
  await query(`DELETE FROM rm_rooms WHERE id = $1`, [room.id]);
  return { deleted: true, id: room.id, name: room.name };
}

/* ───────────────────────────── availability ───────────────────────────── */

export async function availability(opts: { date: string; startTime?: string; endTime?: string; minCapacity?: number; amenities?: unknown }) {
  const date = checkDateStr(opts.date, 'date');
  let windowStart: number | null = null;
  let windowEnd: number | null = null;
  if (opts.startTime !== undefined && opts.startTime !== null && opts.startTime !== '') windowStart = parseBlockTime(opts.startTime, 'startTime');
  if (opts.endTime !== undefined && opts.endTime !== null && opts.endTime !== '') windowEnd = parseBlockTime(opts.endTime, 'endTime');
  if (windowStart !== null && windowEnd !== null && windowEnd <= windowStart) badRequest('endTime must be after startTime');
  const wantedAmenities = cleanAmenities(opts.amenities).filter(Boolean);

  let rooms = await listRooms({ status: 'active', minCapacity: opts.minCapacity });
  if (wantedAmenities.length) {
    rooms = rooms.filter((r: any) => wantedAmenities.every((a) => r.amenities.map((x: string) => x.toLowerCase()).includes(a)));
  }
  const bookings = await query<any>(
    `SELECT ${BOOKING_COLS} FROM rm_bookings b WHERE b.booking_date = $1 AND b.status = 'confirmed' ORDER BY b.start_time`,
    [date],
  );
  const shaped = await enrichBookings(bookings.map((b) => shapeBooking(b)));

  const result = rooms.map((room: any) => {
    const roomOpen = parseBlockTime(room.openTime);
    const roomClose = parseBlockTime(room.closeTime);
    const winStart = Math.max(roomOpen, windowStart ?? roomOpen);
    const winEnd = Math.min(roomClose, windowEnd ?? roomClose);
    const roomBookings = shaped.filter((b) => b.roomId === room.id);
    const slots: any[] = [];
    for (let t = winStart; t + SLOT_MINUTES <= winEnd; t += SLOT_MINUTES) {
      const s = formatBlockTime(t);
      const e = formatBlockTime(t + SLOT_MINUTES);
      const hit = roomBookings.find((b) => b.startTime < e && b.endTime > s);
      slots.push({
        startTime: s,
        endTime: e,
        available: !hit,
        booking: hit ? { id: hit.id, title: hit.title, organizerEmail: hit.organizerEmail, organizerName: hit.organizerName, startTime: hit.startTime, endTime: hit.endTime } : null,
      });
    }
    return {
      room: { id: room.id, name: room.name, location: room.location, capacity: room.capacity, openTime: room.openTime, closeTime: room.closeTime, amenities: room.amenities, status: room.status },
      window: { startTime: winEnd > winStart ? formatBlockTime(winStart) : null, endTime: winEnd > winStart ? formatBlockTime(winEnd) : null },
      totalSlots: slots.length,
      freeSlots: slots.filter((s) => s.available).length,
      booked: roomBookings,
      slots,
    };
  });
  return { date, slotMinutes: SLOT_MINUTES, window: { startTime: windowStart !== null ? formatBlockTime(windowStart) : null, endTime: windowEnd !== null ? formatBlockTime(windowEnd) : null }, rooms: result };
}

/* ───────────────────────────── bookings ───────────────────────────── */

export async function listBookings(opts: {
  date?: string;
  from?: string;
  to?: string;
  room?: string | number;
  organizer?: string;
  attendee?: string;
  includeCancelled?: boolean;
  q?: string;
  limit?: number;
} = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.date) {
    params.push(checkDateStr(opts.date, 'date'));
    where.push(`b.booking_date = $${params.length}`);
  }
  if (opts.from) {
    params.push(checkDateStr(opts.from, 'from'));
    where.push(`b.booking_date >= $${params.length}`);
  }
  if (opts.to) {
    params.push(checkDateStr(opts.to, 'to'));
    where.push(`b.booking_date <= $${params.length}`);
  }
  if (opts.room !== undefined && opts.room !== null && opts.room !== '') {
    const room = await resolveRoom(opts.room);
    params.push(room.id);
    where.push(`b.room_id = $${params.length}`);
  }
  if (opts.organizer) {
    params.push(opts.organizer);
    where.push(`lower(b.organizer_email) = lower($${params.length})`);
  }
  if (opts.attendee) {
    params.push(opts.attendee);
    where.push(`EXISTS (SELECT 1 FROM ${jsonValues('b.attendees')} WHERE lower(a.value) = lower($${params.length}))`);
  }
  if (!opts.includeCancelled) where.push(`b.status = 'confirmed'`);
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(b.title ${LIKE} $${params.length} OR b.purpose ${LIKE} $${params.length} OR b.organizer_email ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 500));
  const rows = await query<any>(
    `SELECT ${BOOKING_COLS}, r.name AS "roomName", r.location AS "roomLocation", r.capacity AS "roomCapacity"
     FROM rm_bookings b JOIN rm_rooms r ON r.id = b.room_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY b.booking_date ${opts.date ? 'ASC' : 'DESC'}, b.start_time ASC, r.name LIMIT $${params.length}`,
    params,
  );
  return enrichBookings(rows.map((r) => shapeBooking(r)));
}

export async function getBooking(id: number) {
  const row = await getBookingRow(id);
  const shaped = shapeBooking(row, { name: row.roomName, location: row.roomLocation, capacity: row.roomCapacity });
  const [enriched] = await enrichBookings([shaped]);
  return { ...enriched, roomOpenTime: row.roomOpenTime, roomCloseTime: row.roomCloseTime, roomStatus: row.roomStatus };
}

function validateBookingTime(room: any, date: string, startMin: number, endMin: number) {
  const openMin = parseBlockTime(room.openTime, 'openTime');
  const closeMin = parseBlockTime(room.closeTime, 'closeTime');
  if (endMin <= startMin) badRequest('endTime must be after startTime (minimum booking length is 30 minutes)');
  if (startMin < openMin || endMin > closeMin) {
    throw new AppError(`Booking ${formatBlockTime(startMin)}–${formatBlockTime(endMin)} is outside room "${room.name}" opening hours (${room.openTime}–${room.closeTime}).`, 400);
  }
}

async function assertNoOverlap(roomId: number, roomName: string, date: string, startTime: string, endTime: string, excludeBookingId?: number) {
  const params: unknown[] = [roomId, date, endTime, startTime];
  let extra = '';
  if (excludeBookingId !== undefined) {
    params.push(excludeBookingId);
    extra = ` AND b.id <> $${params.length}`;
  }
  const conflict = await one<any>(
    `SELECT b.id, b.title, b.start_time AS "startTime", b.end_time AS "endTime", b.organizer_email AS "organizerEmail" FROM rm_bookings b
     WHERE b.room_id = $1 AND b.booking_date = $2 AND b.status = 'confirmed' AND b.start_time < $3 AND b.end_time > $4${extra}
     ORDER BY b.start_time LIMIT 1`,
    params,
  );
  if (conflict) {
    throw new AppError(`Room "${roomName}" is already booked on ${date} from ${conflict.startTime} to ${conflict.endTime} (booking ${conflict.id}: "${conflict.title}"). Pick another slot or room.`, 409);
  }
}

export async function createBooking(input: {
  room: string | number;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  organizer?: string;
  attendees?: unknown;
  purpose?: string;
  actor?: string;
}) {
  const room = await resolveRoom(input.room);
  if (room.status !== 'active') throw new AppError(`Room "${room.name}" is not bookable (status: ${room.status}).`, 409);
  if (!input.title || !input.title.trim()) badRequest('title is required');
  const date = checkDateStr(input.date, 'date');
  if (date < localToday()) badRequest(`Cannot book a room in the past (${date}). Today is ${localToday()}.`);
  const startMin = parseBlockTime(input.startTime, 'startTime');
  const endMin = parseBlockTime(input.endTime, 'endTime');
  validateBookingTime(room, date, startMin, endMin);
  const startTime = formatBlockTime(startMin);
  const endTime = formatBlockTime(endMin);
  const organizer = await requireUser(input.organizer || input.actor);
  const attendees = await cleanAttendees(input.attendees, organizer.email);
  const participants = [organizer.email, ...attendees];
  if (participants.length > room.capacity) {
    throw new AppError(`Too many participants (${participants.length}) for room "${room.name}" which seats at most ${room.capacity}. Reduce attendees or pick a larger room.`, 400);
  }
  await assertNoOverlap(room.id, room.name, date, startTime, endTime);
  const row = await one<any>(
    `INSERT INTO rm_bookings (room_id, title, purpose, organizer_email, attendees, booking_date, start_time, end_time, status, created_by)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,'confirmed',$9)
     RETURNING ${BOOKING_COLS.replace(/b\./g, '')}`,
    [room.id, input.title.trim(), input.purpose || '', organizer.email, JSON.stringify(attendees), date, startTime, endTime, organizer.email],
  );
  return getBooking(row.id);
}

export async function updateBooking(bookingId: number, patch: {
  room?: string | number;
  title?: string;
  purpose?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  organizer?: string;
  attendees?: unknown;
  actor?: string;
}) {
  const existing = await getBookingRow(bookingId);
  if (existing.status === 'cancelled') throw new AppError(`Booking ${bookingId} is cancelled and cannot be modified. Create a new booking instead.`, 409);
  const room = patch.room !== undefined ? await resolveRoom(patch.room) : await resolveRoom(existing.roomId);
  if (room.status !== 'active') throw new AppError(`Room "${room.name}" is not bookable (status: ${room.status}).`, 409);
  const title = patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!title) badRequest('title cannot be empty');
  const date = patch.date !== undefined ? checkDateStr(patch.date, 'date') : existing.date;
  if (date < localToday() && date !== existing.date) badRequest(`Cannot move a booking to a past date (${date}). Today is ${localToday()}.`);
  const startMin = patch.startTime !== undefined ? parseBlockTime(patch.startTime, 'startTime') : parseBlockTime(existing.startTime, 'startTime');
  const endMin = patch.endTime !== undefined ? parseBlockTime(patch.endTime, 'endTime') : parseBlockTime(existing.endTime, 'endTime');
  validateBookingTime(room, date, startMin, endMin);
  const startTime = formatBlockTime(startMin);
  const endTime = formatBlockTime(endMin);
  const organizer = patch.organizer !== undefined ? await requireUser(patch.organizer) : await requireUser(existing.organizerEmail);
  const attendees = patch.attendees !== undefined ? await cleanAttendees(patch.attendees, organizer.email) : (existing.attendees || []).filter((a: string) => a.toLowerCase() !== organizer.email.toLowerCase());
  const participants = [organizer.email, ...attendees];
  if (participants.length > room.capacity) {
    throw new AppError(`Too many participants (${participants.length}) for room "${room.name}" which seats at most ${room.capacity}.`, 400);
  }
  await assertNoOverlap(room.id, room.name, date, startTime, endTime, bookingId);
  await query(
    `UPDATE rm_bookings SET room_id = $2, title = $3, purpose = $4, organizer_email = $5, attendees = $6::jsonb, booking_date = $7, start_time = $8, end_time = $9, updated_at = now() WHERE id = $1`,
    [bookingId, room.id, title, patch.purpose !== undefined ? patch.purpose : existing.purpose, organizer.email, JSON.stringify(attendees), date, startTime, endTime],
  );
  return getBooking(bookingId);
}

export async function cancelBooking(bookingId: number, opts: { actor?: string; reason?: string } = {}) {
  const existing = await getBookingRow(bookingId);
  if (existing.status === 'cancelled') return { ...(await getBooking(bookingId)), alreadyCancelled: true };
  if (opts.actor) await requireUser(opts.actor);
  await query(`UPDATE rm_bookings SET status = 'cancelled', cancel_reason = $2, updated_at = now() WHERE id = $1`, [bookingId, opts.reason || '']);
  return { ...(await getBooking(bookingId)), alreadyCancelled: false };
}

export async function searchRooms(opts: { q: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return [];
  return query<any>(
    `SELECT id, name, location, capacity, open_time AS "openTime", close_time AS "closeTime", status
     FROM rm_rooms WHERE name ${LIKE} $1 OR location ${LIKE} $1 OR description ${LIKE} $1 ORDER BY name LIMIT $2`,
    [`%${q}%`, Math.min(opts.limit ?? 5, 25)],
  );
}

export async function summary() {
  const rooms = await one<any>(
    `SELECT count(*)::int AS total,
       count(*) FILTER (WHERE status = 'active')::int AS active,
       count(*) FILTER (WHERE status = 'maintenance')::int AS maintenance,
       count(*) FILTER (WHERE status = 'inactive')::int AS inactive,
       coalesce(sum(capacity), 0)::int AS "totalSeats"
     FROM rm_rooms`,
  );
  const allRooms = await query<any>(`SELECT id, open_time AS "openTime", close_time AS "closeTime", status FROM rm_rooms WHERE status = 'active'`);
  const today = localToday();
  const todays = await query<any>(`SELECT id, room_id AS "roomId", start_time AS "startTime", end_time AS "endTime" FROM rm_bookings WHERE booking_date = $1 AND status = 'confirmed'`, [today]);
  let totalSlots = 0;
  let bookedSlots = 0;
  for (const r of allRooms) {
    const open = parseBlockTime(r.openTime);
    const close = parseBlockTime(r.closeTime);
    totalSlots += Math.max(0, (close - open) / SLOT_MINUTES);
    const mine = todays.filter((b) => b.roomId === r.id);
    for (let t = open; t + SLOT_MINUTES <= close; t += SLOT_MINUTES) {
      const s = formatBlockTime(t);
      const e = formatBlockTime(t + SLOT_MINUTES);
      if (mine.some((b) => b.startTime < e && b.endTime > s)) bookedSlots++;
    }
  }
  const weekEnd = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const upcomingWeek = await one<{ count: number }>(`SELECT count(*)::int AS count FROM rm_bookings WHERE status = 'confirmed' AND booking_date > $1 AND booking_date <= $2`, [today, weekEnd]);
  const totalBookings = await one<{ count: number }>(`SELECT count(*)::int AS count FROM rm_bookings WHERE status = 'confirmed'`);
  const byRoom = await query<any>(
    `SELECT r.name, count(b.id)::int AS bookings FROM rm_rooms r LEFT JOIN rm_bookings b ON b.room_id = r.id AND b.status = 'confirmed' GROUP BY r.id, r.name ORDER BY bookings DESC, r.name LIMIT 5`,
  );
  return {
    rooms: rooms || { total: 0, active: 0, maintenance: 0, inactive: 0, totalSeats: 0 },
    today: { date: today, bookings: todays.length, bookedSlots, totalSlots, utilization: totalSlots ? Math.round((bookedSlots / totalSlots) * 1000) / 10 : 0 },
    bookings: { confirmed: totalBookings?.count ?? 0, next7Days: upcomingWeek?.count ?? 0 },
    bookingsByRoom: byRoom,
  };
}

export { formatBlockTime as formatMinutes, parseBlockTime as parseMinutes, localToday };
