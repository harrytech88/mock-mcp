import { z } from 'zod';
import { defineTool } from '../define';
import * as directory from '../../services/directory';
import * as dashboard from '../../services/dashboard';

const G = 'Directory';

export const directoryTools = [
  defineTool({
    name: 'directory_list_users',
    group: G,
    title: 'List directory users',
    description: 'List employees in the company directory (name, email, job title, department, location, manager). Use this to resolve names to email addresses before sending mail, assigning tickets, inviting attendees, etc.',
    readOnly: true,
    schema: z.object({
      q: z.string().optional().describe('Optional text filter on name, email, job title or department'),
      department: z.string().optional().describe('Exact department name, e.g. "Engineering"'),
      status: z.string().optional().describe('Employment status filter: active, on_leave, suspended, terminated'),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    handler: (a) => directory.listUsers(a),
  }),
  defineTool({
    name: 'directory_find_user',
    group: G,
    title: 'Find a user by email or name',
    description: 'Resolve a person to their directory entry by email address or fuzzy name (e.g. "Priya" or "priya.sharma@acme.com"). Returns the best match plus alternatives when the name is ambiguous.',
    readOnly: true,
    schema: z.object({ query: z.string().min(1).describe('Email address or name to look up') }),
    handler: (a) => directory.findUser(a.query),
  }),
  defineTool({
    name: 'directory_get_current_user',
    group: G,
    title: 'Get the default acting user',
    description: 'Returns the user that MCP tools act as when no actor/mailbox/organizer/email parameter is supplied: the owner of the API key used for this request (or MCP_DEFAULT_ACTOR when no key owner applies).',
    readOnly: true,
    schema: z.object({}),
    handler: async () => directory.requireUser(),
  }),
  defineTool({
    name: 'workspace_digest',
    group: 'Workspace',
    title: 'Daily briefing for a user',
    description: 'One-call daily briefing: unread email summary, upcoming meetings and pending Teams invitations, open Jira issues (with overdue flags), open ITSM tickets, pending time-off approvals, and colleagues out today. Ideal first call for an executive assistant or daily-briefing agent.',
    readOnly: true,
    schema: z.object({ email: z.string().optional().describe('User to build the digest for (defaults to the acting user)') }),
    handler: (a) => dashboard.workspaceDigest(a.email),
  }),
  defineTool({
    name: 'search_everything',
    group: 'Workspace',
    title: 'Search across all systems',
    description: 'Search mail, Jira issues, SharePoint files, Confluence pages, Slack messages, ServiceNow tickets, CRM accounts and leads in one call. Returns up to `limit` matches per system.',
    readOnly: true,
    schema: z.object({
      query: z.string().min(1).describe('Keyword or phrase to search for'),
      email: z.string().optional().describe('Whose mailbox to search (defaults to the acting user)'),
      limit: z.number().int().min(1).max(25).optional().describe('Max results per system (default 5)'),
    }),
    handler: (a) => dashboard.searchEverything({ q: a.query, email: a.email, limit: a.limit }),
  }),
];
