import { z } from 'zod';
import { defineTool } from '../define';
import * as itsm from '../../services/itsm';

const G = 'ServiceNow';
const priority = z.enum(['P1', 'P2', 'P3', 'P4']);
const state = z.enum(['New', 'In Progress', 'On Hold', 'Resolved', 'Closed', 'Canceled']);
const ticketType = z.enum(['incident', 'request', 'change']);

export const itsmTools = [
  defineTool({
    name: 'itsm_list_groups',
    group: G,
    title: 'List assignment groups',
    description: 'List ServiceNow-style assignment groups (Service Desk, Network Operations, Application Support, Security Operations, HR Services) with open ticket counts.',
    readOnly: true,
    schema: z.object({}),
    handler: () => itsm.listGroups(),
  }),
  defineTool({
    name: 'itsm_list_tickets',
    group: G,
    title: 'List or search ITSM tickets',
    description: 'List incidents, service requests and changes with filters. state accepts comma-separated values. Tickets include SLA due time and a slaBreached flag.',
    readOnly: true,
    schema: z.object({
      type: ticketType.optional(),
      state: z.string().optional().describe('State or comma-separated states: New, In Progress, On Hold, Resolved, Closed, Canceled'),
      priority: priority.optional(),
      assignee: z.string().optional().describe('Assignee email'),
      requester: z.string().optional().describe('Requester email'),
      group: z.string().optional().describe('Assignment group name'),
      q: z.string().optional().describe('Text search in number, short description and description'),
      openOnly: z.boolean().optional().describe('Only tickets not yet Resolved/Closed/Canceled'),
      limit: z.number().int().min(1).max(100).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    handler: (a) => itsm.listTickets(a),
  }),
  defineTool({
    name: 'itsm_get_ticket',
    group: G,
    title: 'Get a ticket with comments',
    description: 'Get full ticket details (requester, assignee, group, SLA, resolution notes) and its comments/work notes.',
    readOnly: true,
    schema: z.object({ number: z.string().describe('Ticket number, e.g. "INC0000001"') }),
    handler: (a) => itsm.getTicket(a.number),
  }),
  defineTool({
    name: 'itsm_create_ticket',
    group: G,
    title: 'Create an incident, request or change',
    description: 'Create a ServiceNow-style ticket. The number (INC/REQ/CHG + 7 digits) is generated automatically and an SLA due time is derived from priority (P1 4h, P2 8h, P3 24h, P4 72h).',
    schema: z.object({
      type: ticketType.optional().describe('Defaults to incident'),
      shortDescription: z.string().min(1),
      description: z.string().optional(),
      category: z.string().optional().describe('e.g. Application, Network, Email, Security, Access, Hardware, Software, General'),
      priority: priority.optional().describe('Defaults to P3'),
      impact: z.string().optional(),
      urgency: z.string().optional(),
      requesterEmail: z.string().optional().describe('Defaults to the acting user'),
      assigneeEmail: z.string().optional(),
      assignmentGroup: z.string().optional().describe('Must be an existing group name (see itsm_list_groups)'),
    }),
    handler: (a) => itsm.createTicket(a),
  }),
  defineTool({
    name: 'itsm_update_ticket',
    group: G,
    title: 'Update a ticket',
    description: 'Update fields on a ticket: description, category, priority, impact, urgency, state, assignee, assignment group, resolution notes. Setting state to Resolved/Closed records resolved_at.',
    schema: z.object({
      number: z.string(),
      shortDescription: z.string().optional(),
      description: z.string().optional(),
      category: z.string().optional(),
      priority: priority.optional(),
      impact: z.string().optional(),
      urgency: z.string().optional(),
      state: state.optional(),
      assigneeEmail: z.string().nullable().optional(),
      assignmentGroup: z.string().nullable().optional(),
      resolutionNotes: z.string().nullable().optional(),
      actor: z.string().optional(),
    }),
    handler: (a) => {
      const { number, ...patch } = a;
      return itsm.updateTicket(number, patch);
    },
  }),
  defineTool({
    name: 'itsm_add_comment',
    group: G,
    title: 'Add a comment or work note to a ticket',
    description: 'Add a customer-visible comment or an internal work note (isWorkNote=true) to a ticket.',
    schema: z.object({ number: z.string(), body: z.string().min(1), author: z.string().optional(), isWorkNote: z.boolean().optional() }),
    handler: (a) => itsm.addTicketComment(a.number, a.body, a.author, a.isWorkNote),
  }),
  defineTool({
    name: 'itsm_resolve_ticket',
    group: G,
    title: 'Resolve a ticket',
    description: 'Mark a ticket as Resolved with mandatory resolution notes.',
    schema: z.object({ number: z.string(), resolutionNotes: z.string().min(1), actor: z.string().optional() }),
    handler: (a) => itsm.resolveTicket(a.number, a.resolutionNotes, a.actor),
  }),
  defineTool({
    name: 'itsm_summary',
    group: G,
    title: 'ITSM dashboard summary',
    description: 'Ticket statistics: open counts, SLA breaches, resolved last 7 days, average resolution hours, and breakdowns by state, priority and type.',
    readOnly: true,
    schema: z.object({}),
    handler: () => itsm.summary(),
  }),
];
