import { defineTool, toolJsonSchema, type McpTool } from './define';
import { hasScope } from '../auth/context';
import { directoryTools } from './tools/directory';
import { mailTools } from './tools/mail';
import { jiraTools } from './tools/jira';
import { sharepointTools } from './tools/sharepoint';
import { calendarTools } from './tools/calendar';
import { chatTools } from './tools/chat';
import { docsTools } from './tools/docs';
import { itsmTools } from './tools/itsm';
import { peopleTools } from './tools/people';
import { crmTools } from './tools/crm';
import { identityTools } from './tools/identity';
import { trainingTools } from './tools/training';
import { roomsTools } from './tools/rooms';
import { competencyTools } from './tools/competency';
import { devicesTools } from './tools/devices';
import { telegramTools } from './tools/telegram';

export const SERVER_NAME = 'acme-enterprise-mock';
export const SERVER_TITLE = 'Acme Enterprise Mock Suite';
export const SERVER_VERSION = '1.4.0';

export const GROUP_ORDER = [
  'Workspace', 'Directory', 'Mail', 'Jira', 'SharePoint', 'Calendar', 'Teams', 'Rooms',
  'Slack', 'Telegram', 'Confluence', 'ServiceNow', 'Workday', 'Devices', 'Training', 'Competency', 'Salesforce', 'Okta',
];

export const GROUP_META: Record<string, { route: string; blurb: string }> = {
  Workspace: { route: '/', blurb: 'Cross-system search and daily digest' },
  Directory: { route: '/', blurb: 'Company directory and user lookup' },
  Mail: { route: '/mail', blurb: 'Outlook-style mailbox' },
  Jira: { route: '/jira', blurb: 'Project and issue tracking' },
  SharePoint: { route: '/sharepoint', blurb: 'Sites, document libraries and versions' },
  Calendar: { route: '/calendar', blurb: 'Calendar, invitations and availability' },
  Teams: { route: '/calendar', blurb: 'Teams online meetings and meeting chat' },
  Slack: { route: '/slack', blurb: 'Channels, threads, DMs, reactions, read state and conversation polling' },
  Telegram: { route: '/telegram', blurb: 'Mock Telegram bots, chats and Bot API updates for human ↔ agent conversations' },
  Confluence: { route: '/confluence', blurb: 'Spaces and documentation pages' },
  ServiceNow: { route: '/servicenow', blurb: 'Incidents, requests and changes' },
  Workday: { route: '/workday', blurb: 'Employees, org data and time off' },
  Devices: { route: '/devices', blurb: 'Employee device registry, quotas and provisioning tickets with email notifications' },
  Salesforce: { route: '/salesforce', blurb: 'Accounts, leads and pipeline' },
  Okta: { route: '/identity', blurb: 'Groups, SSO apps and audit events' },
  Training: { route: '/training', blurb: 'Courses for freshers, OJT and employees · exams · classes · trainers' },
  Rooms: { route: '/rooms', blurb: 'Meeting rooms with 30-minute block booking and participants' },
  Competency: { route: '/competency', blurb: 'Employee competency framework, assessments and development' },
};

export const TOOLS: McpTool[] = [
  ...directoryTools,
  ...mailTools,
  ...jiraTools,
  ...sharepointTools,
  ...calendarTools,
  ...chatTools,
  ...docsTools,
  ...itsmTools,
  ...peopleTools,
  ...crmTools,
  ...identityTools,
  ...trainingTools,
  ...roomsTools,
  ...competencyTools,
  ...devicesTools,
  ...telegramTools,
].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));

export const TOOL_MAP: Map<string, McpTool> = new Map(TOOLS.map((t) => [t.name, t]));

/** MCP tool group → REST/auth system name used in API-key scopes. */
export const SYSTEM_BY_GROUP: Record<string, string> = {
  Workspace: 'workspace', Directory: 'directory', Mail: 'mail', Jira: 'jira', SharePoint: 'sharepoint',
  Calendar: 'calendar', Teams: 'teams', Slack: 'chat', Confluence: 'docs', ServiceNow: 'itsm',
  Workday: 'people', Salesforce: 'crm', Okta: 'identity',
  Training: 'training', Rooms: 'rooms', Competency: 'competency', Devices: 'devices', Telegram: 'telegram',
};

/** Required API-key scope for a tool: read-only tools need <system>:read, mutating tools need <system>:write. */
export function scopeForTool(tool: McpTool): string {
  return `${SYSTEM_BY_GROUP[tool.group] || 'workspace'}:${tool.readOnly ? 'read' : 'write'}`;
}

/** tools/list payload, optionally filtered to the scopes granted to the calling API key. */
export function mcpToolList(scopes?: string[]) {
  return TOOLS.filter((t) => !scopes || hasScope(scopes, scopeForTool(t))).map((t) => ({
    name: t.name,
    title: `${t.group}: ${t.title}`,
    description: t.description,
    inputSchema: toolJsonSchema(t.schema),
    annotations: {
      title: `${t.group}: ${t.title}`,
      readOnlyHint: t.readOnly,
      destructiveHint: t.destructive,
      idempotentHint: t.readOnly,
      openWorldHint: false,
    },
  }));
}

export function toolCatalog() {
  return GROUP_ORDER.map((group) => ({
    group,
    ...GROUP_META[group],
    tools: TOOLS.filter((t) => t.group === group).map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      readOnly: t.readOnly,
      destructive: t.destructive,
      scope: scopeForTool(t),
      inputSchema: toolJsonSchema(t.schema),
    })),
  }));
}

export { defineTool };
export type { McpTool };
