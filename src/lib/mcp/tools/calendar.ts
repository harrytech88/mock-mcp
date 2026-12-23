import { z } from 'zod';
import { defineTool } from '../define';
import * as cal from '../../services/calendar';

const G = 'Calendar';
const GT = 'Teams';
const email = z.string().optional().describe('User whose calendar to use (defaults to the acting user)');
const attendee = z.union([z.string(), z.object({ email: z.string(), role: z.enum(['required', 'optional']).optional() })]);

export const calendarTools = [
  defineTool({
    name: 'calendar_list_events',
    group: G,
    title: 'List calendar events',
    description: 'List events on a user\'s calendar (organizer or attendee), including attendees, RSVP responses, Teams join links and the user\'s own response. Defaults to the window from 7 days ago to 30 days ahead when start/end are omitted.',
    readOnly: true,
    schema: z.object({
      email,
      start: z.string().optional().describe('ISO 8601 window start'),
      end: z.string().optional().describe('ISO 8601 window end'),
      includeCancelled: z.boolean().optional(),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    handler: (a) => cal.listEvents(a),
  }),
  defineTool({
    name: 'calendar_get_event',
    group: G,
    title: 'Get event details',
    description: 'Get a calendar event by id, including attendees with their RSVP responses and the Teams meeting link.',
    readOnly: true,
    schema: z.object({ eventId: z.number().int() }),
    handler: (a) => cal.getEvent(a.eventId),
  }),
  defineTool({
    name: 'calendar_create_event',
    group: G,
    title: 'Create a meeting request (optionally a Teams meeting)',
    description: 'Create a calendar event and send meeting invitations to attendees (their response starts as needsAction). Set onlineMeeting=true to create a Microsoft Teams meeting with a join URL, meeting code and dial-in; attendees receive the Teams link. Times are ISO 8601 with timezone offset, e.g. "2026-12-24T14:00:00+07:00".',
    schema: z.object({
      organizer: z.string().optional().describe('Organizer email (defaults to the acting user)'),
      title: z.string().min(1),
      description: z.string().optional(),
      location: z.string().optional(),
      startAt: z.string().describe('Start date-time (ISO 8601)'),
      endAt: z.string().describe('End date-time (ISO 8601), must be after startAt'),
      allDay: z.boolean().optional(),
      timezone: z.string().optional().describe('IANA timezone, e.g. "Asia/Ho_Chi_Minh"'),
      attendees: z.array(attendee).optional().describe('Attendee emails or {email, role} objects'),
      onlineMeeting: z.boolean().optional().describe('Create a Teams online meeting (default false)'),
    }),
    handler: (a) => cal.createEvent({ ...a, organizer: a.organizer, actor: a.organizer }),
  }),
  defineTool({
    name: 'calendar_update_event',
    group: G,
    title: 'Update or reschedule an event',
    description: 'Update title, description, location, start/end time, all-day flag, Teams meeting flag, or add/remove attendees. Only the organizer can update; pass actor when acting on behalf of someone else.',
    schema: z.object({
      eventId: z.number().int(),
      actor: z.string().optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      startAt: z.string().optional(),
      endAt: z.string().optional(),
      allDay: z.boolean().optional(),
      onlineMeeting: z.boolean().optional().describe('true adds a Teams link; false removes it'),
      addAttendees: z.array(attendee).optional(),
      removeAttendees: z.array(z.string()).optional().describe('Attendee emails to remove'),
    }),
    handler: (a) => {
      const { eventId, ...patch } = a;
      return cal.updateEvent(eventId, patch);
    },
  }),
  defineTool({
    name: 'calendar_cancel_event',
    group: G,
    title: 'Cancel an event',
    description: 'Cancel a meeting (the event stays visible as cancelled but is excluded from availability and default listings). Only the organizer can cancel.',
    destructive: true,
    schema: z.object({ eventId: z.number().int(), actor: z.string().optional() }),
    handler: (a) => cal.cancelEvent(a.eventId, a.actor),
  }),
  defineTool({
    name: 'calendar_respond_invite',
    group: G,
    title: 'Respond to a meeting invitation (RSVP)',
    description: 'Accept, tentatively accept or decline a meeting invitation as the given attendee (defaults to the acting user).',
    schema: z.object({
      eventId: z.number().int(),
      response: z.enum(['accepted', 'tentative', 'declined']),
      email: z.string().optional().describe('Attendee email responding (defaults to the acting user)'),
    }),
    handler: (a) => cal.respondInvite({ eventId: a.eventId, email: a.email, response: a.response }),
  }),
  defineTool({
    name: 'calendar_list_invitations',
    group: G,
    title: 'List meeting invitations',
    description: 'List meetings a user was invited to (not organized by them) with their RSVP status. Use pendingOnly=true to see invitations still awaiting a response.',
    readOnly: true,
    schema: z.object({ email, pendingOnly: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() }),
    handler: (a) => cal.listInvitations({ email: a.email, pendingOnly: a.pendingOnly, limit: a.limit }),
  }),
  defineTool({
    name: 'calendar_check_availability',
    group: G,
    title: 'Check free/busy for several people',
    description: 'Check whether a list of people are free during a time window. Returns each person\'s busy events (declined invitations are ignored) and an allFree flag. Use this before scheduling a meeting.',
    readOnly: true,
    schema: z.object({
      emails: z.array(z.string()).min(1).describe('People to check'),
      start: z.string().describe('Window start (ISO 8601)'),
      end: z.string().describe('Window end (ISO 8601)'),
    }),
    handler: (a) => cal.checkAvailability(a),
  }),
  defineTool({
    name: 'teams_list_meeting_chat',
    group: GT,
    title: 'Read Teams meeting chat',
    description: 'List chat messages posted in a Teams online meeting.',
    readOnly: true,
    schema: z.object({ eventId: z.number().int() }),
    handler: (a) => cal.listMeetingChat(a.eventId),
  }),
  defineTool({
    name: 'teams_send_meeting_chat',
    group: GT,
    title: 'Post a message in a Teams meeting chat',
    description: 'Post a message to a Teams meeting chat as a participant (organizer or attendee).',
    schema: z.object({ eventId: z.number().int(), body: z.string().min(1), author: z.string().optional() }),
    handler: (a) => cal.sendMeetingChat(a.eventId, a.author, a.body),
  }),
];
