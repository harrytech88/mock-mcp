import { z } from 'zod';
import { defineTool } from '../define';
import * as rooms from '../../services/rooms';

const G = 'Rooms';
const ref = z.union([z.string(), z.number().int()]);
const roomStatus = z.enum(['active', 'maintenance', 'inactive']);
const time = (label: string) => z.string().describe(`${label} in HH:MM on a 30-minute block boundary, e.g. "08:30" or "11:00"`);

export const roomsTools = [
  defineTool({
    name: 'rooms_summary',
    group: G,
    title: 'Room booking dashboard summary',
    description: 'Meeting room booking overview: number of rooms (active / maintenance), total seats, today\'s bookings, 30-minute slot utilization for today, bookings in the next 7 days and the most booked rooms.',
    readOnly: true,
    schema: z.object({}),
    handler: () => rooms.summary(),
  }),
  defineTool({
    name: 'rooms_list',
    group: G,
    title: 'List meeting rooms',
    description: 'List meeting rooms: name, location, capacity (max seats), opening and closing times (30-minute block boundaries, e.g. 08:30–11:00), amenities, status and how many confirmed bookings they have today. Filter by minimum capacity, location, amenity or status.',
    readOnly: true,
    schema: z.object({
      minCapacity: z.number().int().min(1).optional().describe('Only rooms seating at least this many people'),
      location: z.string().optional().describe('Text filter on location (building / floor)'),
      amenity: z.string().optional().describe('Required amenity, e.g. "video-conference"'),
      status: roomStatus.optional(),
      q: z.string().optional(),
    }),
    handler: (a) => rooms.listRooms(a),
  }),
  defineTool({
    name: 'rooms_get',
    group: G,
    title: 'Get a room with upcoming bookings',
    description: 'Get one room by id or name: capacity, opening hours, amenities, status and its next confirmed bookings.',
    readOnly: true,
    schema: z.object({ room: ref.describe('Room id or name, e.g. "Orchard"') }),
    handler: (a) => rooms.getRoom(a.room),
  }),
  defineTool({
    name: 'rooms_create',
    group: G,
    title: 'Create a meeting room',
    description: 'Create a meeting room with a unique name, maximum seats (capacity) and opening hours on 30-minute boundaries (e.g. openTime "08:30", closeTime "11:00"). Bookings can only be made inside these hours in 30-minute blocks.',
    schema: z.object({
      name: z.string().min(1).describe('Unique room name'),
      capacity: z.number().int().min(1).max(500).describe('Maximum number of seats (participants per booking cannot exceed this)'),
      openTime: time('Opening time'),
      closeTime: time('Closing time (end of the last bookable 30-minute block)'),
      location: z.string().optional().describe('Building / floor'),
      amenities: z.array(z.string()).optional().describe('e.g. ["tv","video-conference","whiteboard"]'),
      description: z.string().optional(),
      status: roomStatus.optional().describe('Defaults to active'),
    }),
    handler: (a) => rooms.createRoom(a),
  }),
  defineTool({
    name: 'rooms_update',
    group: G,
    title: 'Update a meeting room',
    description: 'Update a room\'s name, capacity, opening hours (30-minute boundaries), location, amenities, description or status. Changes that conflict with upcoming confirmed bookings (e.g. shorter opening hours, smaller capacity) are rejected until those bookings are moved or cancelled.',
    schema: z.object({
      room: ref,
      name: z.string().optional(),
      capacity: z.number().int().min(1).max(500).optional(),
      openTime: time('Opening time').optional(),
      closeTime: time('Closing time').optional(),
      location: z.string().optional(),
      amenities: z.array(z.string()).optional(),
      description: z.string().optional(),
      status: roomStatus.optional(),
    }),
    handler: (a) => {
      const { room, ...patch } = a;
      return rooms.updateRoom(room, patch);
    },
  }),
  defineTool({
    name: 'rooms_delete',
    group: G,
    title: 'Delete a meeting room',
    description: 'Delete a meeting room. Only possible when the room has no booking records; otherwise set status to "inactive" or "maintenance".',
    destructive: true,
    schema: z.object({ room: ref }),
    handler: (a) => rooms.deleteRoom(a.room),
  }),
  defineTool({
    name: 'rooms_availability',
    group: G,
    title: 'Room availability on a date (30-minute slots)',
    description: 'Free/busy view for a date: for every active room (optionally filtered by minimum capacity and amenities) returns the 30-minute slots inside its opening hours with available=true/false and the booking that blocks each slot, plus the list of confirmed bookings. Optionally narrow the time window with startTime/endTime (30-minute boundaries).',
    readOnly: true,
    schema: z.object({
      date: z.string().describe('YYYY-MM-DD'),
      startTime: time('Window start').optional(),
      endTime: time('Window end').optional(),
      minCapacity: z.number().int().min(1).optional(),
      amenities: z.array(z.string()).optional().describe('Rooms must have all of these amenities'),
    }),
    handler: (a) => rooms.availability(a),
  }),
  defineTool({
    name: 'rooms_list_bookings',
    group: G,
    title: 'List room bookings',
    description: 'List room bookings (default: confirmed only) filtered by date, date range, room, organizer or attendee. Each booking includes room, date, start/end time, organizer account, assigned attendees, participant count vs capacity and status.',
    readOnly: true,
    schema: z.object({
      date: z.string().optional().describe('YYYY-MM-DD'),
      from: z.string().optional().describe('YYYY-MM-DD (inclusive)'),
      to: z.string().optional().describe('YYYY-MM-DD (inclusive)'),
      room: ref.optional().describe('Room id or name'),
      organizer: z.string().optional().describe('Organizer email (the account that owns the booking)'),
      attendee: z.string().optional().describe('Attendee email'),
      includeCancelled: z.boolean().optional(),
      q: z.string().optional().describe('Text search in title, purpose, organizer'),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    handler: (a) => rooms.listBookings(a),
  }),
  defineTool({
    name: 'rooms_create_booking',
    group: G,
    title: 'Book a meeting room',
    description: 'Book a room for an account. The organizer defaults to the acting account/API-key owner (must be a directory user) and can be overridden with organizer. startTime/endTime must be on 30-minute boundaries, inside the room\'s opening hours, and not overlap another confirmed booking in that room. attendees is a list of directory user emails; organizer + attendees cannot exceed the room\'s max seats.',
    schema: z.object({
      room: ref.describe('Room id or name'),
      title: z.string().min(1),
      date: z.string().describe('YYYY-MM-DD (today or later)'),
      startTime: time('Start time'),
      endTime: time('End time (exclusive)'),
      organizer: z.string().optional().describe('Organizer account email (defaults to the acting user)'),
      attendees: z.array(z.string()).optional().describe('Directory user emails to invite / assign to the booking'),
      purpose: z.string().optional(),
      actor: z.string().optional(),
    }),
    handler: (a) => rooms.createBooking(a),
  }),
  defineTool({
    name: 'rooms_update_booking',
    group: G,
    title: 'Reschedule or edit a booking',
    description: 'Change the room, title, purpose, date, start/end time, organizer or attendee list of a confirmed booking (conflict checks apply against other bookings).',
    schema: z.object({
      bookingId: z.number().int(),
      room: ref.optional(),
      title: z.string().optional(),
      purpose: z.string().optional(),
      date: z.string().optional(),
      startTime: time('Start time').optional(),
      endTime: time('End time').optional(),
      organizer: z.string().optional(),
      attendees: z.array(z.string()).optional(),
      actor: z.string().optional(),
    }),
    handler: (a) => {
      const { bookingId, ...patch } = a;
      return rooms.updateBooking(bookingId, patch);
    },
  }),
  defineTool({
    name: 'rooms_cancel_booking',
    group: G,
    title: 'Cancel a booking',
    description: 'Cancel a room booking (kept in history with status=cancelled and an optional reason). The time slots become free again.',
    destructive: true,
    schema: z.object({ bookingId: z.number().int(), actor: z.string().optional(), reason: z.string().optional() }),
    handler: (a) => rooms.cancelBooking(a.bookingId, { actor: a.actor, reason: a.reason }),
  }),
];
