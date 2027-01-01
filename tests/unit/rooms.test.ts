import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { addDays, ymd } from '../../src/lib/format';
import { appError, createTestDb } from './helpers/db';

const ALEX = 'alex.chen@acme.com';
const PRIYA = 'priya.sharma@acme.com';
const MARCUS = 'marcus.johnson@acme.com';
const DAY = ymd(addDays(new Date(), 2));

let cleanup: () => Promise<void>;
let rooms: typeof import('../../src/lib/services/rooms');
before(async () => {
  cleanup = await createTestDb();
  rooms = await import('../../src/lib/services/rooms');
  await rooms.createRoom({ name: 'Orchard', capacity: 2, openTime: '8:30', closeTime: '11:00', amenities: ['TV', 'tv', 'whiteboard'] });
  await rooms.createRoom({ name: 'Maple', capacity: 8, openTime: '09:00', closeTime: '17:00' });
});
after(() => cleanup());

const book = (startTime: string, endTime: string, extra = {}) =>
  rooms.createBooking({ room: 'orchard', title: 'Sync', date: DAY, startTime, endTime, organizer: ALEX, ...extra });

test('block times must sit on a 30-minute boundary', () => {
  assert.equal(rooms.parseBlockTime('8:30'), 510);
  assert.equal(rooms.formatBlockTime(510), '08:30');
  for (const bad of ['', '8', '24:00', '09:15', '09:60']) assert.throws(() => rooms.parseBlockTime(bad), appError(400, /./));
});

test('createRoom normalises hours and amenities and rejects bad input', async () => {
  const room = await rooms.getRoom('ORCHARD');
  assert.deepEqual([room.openTime, room.slotsPerDay, room.amenities], ['08:30', 5, ['tv', 'whiteboard']]);
  const base = { name: 'New', capacity: 4, openTime: '09:00', closeTime: '10:00' };
  await assert.rejects(rooms.createRoom({ ...base, name: 'orchard' }), appError(409, /already exists/));
  await assert.rejects(rooms.createRoom({ ...base, capacity: 0 }), appError(400, /capacity/));
  await assert.rejects(rooms.createRoom({ ...base, closeTime: '09:00' }), appError(400, /after openTime/));
});

describe('bookings', () => {
  test('enforces opening hours, capacity, known attendees and future dates', async () => {
    await assert.rejects(book('08:00', '09:00'), appError(400, /outside room/));
    await assert.rejects(book('10:30', '11:30'), appError(400, /outside room/));
    await assert.rejects(book('09:00', '09:00'), appError(400, /after startTime/));
    await assert.rejects(book('09:00', '09:30', { attendees: [PRIYA, MARCUS] }), appError(400, /Too many participants/));
    await assert.rejects(book('09:00', '09:30', { attendees: ['ghost@acme.com'] }), appError(400, /Unknown user/));
    await assert.rejects(book('09:00', '09:30', { date: '2020-01-01' }), appError(400, /in the past/));
  });

  test('prevents overlaps, allows back-to-back, and frees the slot on cancel', async () => {
    const a = await book('09:00', '10:00', { attendees: [PRIYA, ALEX] });
    assert.deepEqual([a.participantCount, a.seatsLeft, a.durationMinutes], [2, 0, 60]);
    await assert.rejects(book('09:30', '10:30'), appError(409, /already booked/));
    const b = await book('10:00', '10:30');
    await assert.rejects(rooms.updateBooking(b.id, { startTime: '09:30' }), appError(409, /already booked/));
    assert.equal((await rooms.updateBooking(a.id, { title: 'Renamed' })).title, 'Renamed'); // not a conflict with itself

    const day = (await rooms.availability({ date: DAY })).rooms.find((r: any) => r.room.name === 'Orchard')!;
    assert.deepEqual(day.slots.filter((s: any) => s.available).map((s: any) => s.startTime), ['08:30', '10:30']);

    await rooms.cancelBooking(a.id);
    await rooms.cancelBooking(b.id);
    await rooms.cancelBooking((await book('09:30', '10:30')).id);
    await assert.rejects(rooms.updateBooking(a.id, { title: 'x' }), appError(409, /is cancelled/));
  });
});

test('a room with upcoming bookings cannot be shrunk, closed or deleted', async () => {
  const b = await rooms.createBooking({ room: 'Maple', title: 'All hands', date: DAY, startTime: '09:00', endTime: '10:00', organizer: ALEX, attendees: [PRIYA, MARCUS] });
  await assert.rejects(rooms.updateRoom('Maple', { capacity: 2 }), appError(409, /smaller than the participants/));
  await assert.rejects(rooms.updateRoom('Maple', { openTime: '09:30' }), appError(409, /conflict/));
  await assert.rejects(rooms.updateRoom('Maple', { status: 'maintenance' }), appError(409, /upcoming confirmed/));
  await assert.rejects(rooms.deleteRoom('Maple'), appError(409, /booking record/));
  await rooms.cancelBooking(b.id);
  assert.equal((await rooms.updateRoom('Maple', { status: 'maintenance' })).status, 'maintenance');
  await rooms.updateRoom('Maple', { status: 'active' });
});

test('listRooms filters by amenity', async () => {
  assert.deepEqual((await rooms.listRooms({ amenity: 'TV' })).map((r: any) => r.name), ['Orchard']);
  assert.deepEqual(await rooms.listRooms({ amenity: 'projector' }), []);
});

test('listBookings filters by attendee, ignoring case', async () => {
  const b = await book('08:30', '09:00', { attendees: [PRIYA] });
  assert.deepEqual((await rooms.listBookings({ attendee: 'Priya.Sharma@acme.com' })).map((x: any) => x.id), [b.id]);
  assert.deepEqual(await rooms.listBookings({ attendee: MARCUS }), []);
  await rooms.cancelBooking(b.id);
});
