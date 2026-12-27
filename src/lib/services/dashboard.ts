import { query, one } from '../db';
import { requireUser } from './directory';
import * as mail from './mail';
import * as jira from './jira';
import * as sp from './sharepoint';
import * as cal from './calendar';
import * as chat from './chat';
import * as docs from './docs';
import * as itsm from './itsm';
import * as people from './people';
import * as crm from './crm';
import * as identity from './identity';
import * as training from './training';
import * as rooms from './rooms';
import * as competency from './competency';
import * as devices from './devices';
import * as telegram from './telegram';

export async function dashboard(email?: string) {
  const user = await requireUser(email);
  const today = new Date();
  const dayStart = new Date(today); dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 864e5);

  const [
    mailFolders, unreadMail, todayEvents, invitations, jiraMine, jiraOpen, jiraOverdue, spSites, spFiles, spRecent,
    chatCount, chatMemberships, docsCount, itsmSummary, itsmMine, timeOffPending, outToday, crmSummary, idnStats, recentJira, recentDocs,
    trainingSummary, roomsSummary, competencySummary, devicesSummary, telegramSummary,
  ] = await Promise.all([
    mail.listFolders(user.email),
    mail.listMessages({ mailbox: user.email, folder: 'inbox', unread: true, limit: 6 }),
    cal.listEvents({ email: user.email, start: dayStart.toISOString(), end: dayEnd.toISOString() }),
    cal.listInvitations({ email: user.email, pendingOnly: true }),
    jira.searchIssues({ assignee: user.email, status: 'To Do,In Progress,In Review,Blocked', limit: 8, orderBy: 'priority' }),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM jira_issues WHERE status <> 'Done'`),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM jira_issues WHERE lower(assignee_email) = lower($1) AND status <> 'Done' AND due_date < current_date`, [user.email]),
    sp.listSites(),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM sp_items WHERE kind='file' AND NOT is_deleted`),
    query<any>(
      `SELECT i.id, i.name, i.mime_type AS "mimeType", i.size, i.modified_by AS "modifiedBy", i.updated_at AS "updatedAt", s.name AS "siteName"
       FROM sp_items i JOIN sp_sites s ON s.id = i.site_id WHERE i.kind='file' AND NOT i.is_deleted ORDER BY i.updated_at DESC LIMIT 5`,
    ),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM chat_messages m JOIN chat_members cm ON cm.channel_id = m.channel_id WHERE lower(cm.email) = lower($1) AND m.created_at >= now() - interval '24 hours'`, [user.email]),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM chat_members WHERE lower(email) = lower($1)`, [user.email]),
    one<{ count: number }>(`SELECT count(*)::int AS count FROM doc_pages`),
    itsm.summary(),
    itsm.listTickets({ assignee: user.email, openOnly: true, limit: 5 }),
    people.listTimeOff({ approver: user.email, status: 'pending', limit: 10 }),
    people.whoIsOut({ start: dayStart.toISOString().slice(0, 10), end: dayStart.toISOString().slice(0, 10) }),
    crm.pipelineSummary(),
    one<any>(
      `SELECT count(*) FILTER (WHERE status = 'active')::int AS "activeUsers",
         count(*) FILTER (WHERE status = 'suspended')::int AS "suspendedUsers",
         (SELECT count(*)::int FROM idn_groups) AS "groups",
         (SELECT count(*)::int FROM idn_apps) AS "apps" FROM users`,
    ),
    jira.searchIssues({ q: '', limit: 5 }),
    query<any>(
      `SELECT p.id, p.title, p.updated_at AS "updatedAt", s.key AS "spaceKey", s.name AS "spaceName" FROM doc_pages p JOIN doc_spaces s ON s.id = p.space_id ORDER BY p.updated_at DESC LIMIT 5`,
    ),
    training.summary(),
    rooms.summary(),
    competency.summary(),
    devices.summary(),
    telegram.summary(),
  ]);

  const upcomingEvents = await cal.listEvents({ email: user.email, start: today.toISOString(), end: new Date(today.getTime() + 7 * 864e5).toISOString(), limit: 5 });

  return {
    user,
    generatedAt: new Date().toISOString(),
    mail: { unread: mailFolders.find((f) => f.folder === 'inbox')?.unread ?? 0, inboxTotal: mailFolders.find((f) => f.folder === 'inbox')?.total ?? 0, unreadMessages: unreadMail.messages },
    calendar: { todayCount: todayEvents.length, todayEvents, upcoming: upcomingEvents, pendingInvitations: invitations.length, invitations: invitations.slice(0, 5) },
    jira: { assignedOpen: jiraMine.total, overdue: jiraOverdue?.count ?? 0, totalOpen: jiraOpen?.count ?? 0, myIssues: jiraMine.issues, recent: recentJira.issues },
    sharepoint: { sites: spSites, siteCount: spSites.length, fileCount: spFiles?.count ?? 0, recentFiles: spRecent },
    chat: { channels: chatMemberships?.count ?? 0, messagesLast24h: chatCount?.count ?? 0 },
    docs: { pageCount: docsCount?.count ?? 0, recentPages: recentDocs },
    itsm: { summary: itsmSummary, myOpenTickets: itsmMine.tickets },
    people: { pendingApprovals: timeOffPending, outToday: outToday.people },
    crm: { openPipeline: crmSummary.openPipeline, closedWon: crmSummary.closedWon, leadsByStatus: crmSummary.leadsByStatus, topOpportunities: crmSummary.topOpenOpportunities },
    identity: idnStats,
    training: trainingSummary,
    rooms: roomsSummary,
    competency: competencySummary,
    devices: devicesSummary,
    telegram: telegramSummary,
  };
}

export async function searchEverything(opts: { q: string; email?: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return { query: q, total: 0, results: {} };
  const user = await requireUser(opts.email);
  const limit = Math.min(Math.max(opts.limit ?? 5, 1), 25);
  const settled = await Promise.allSettled([
    mail.listMessages({ mailbox: user.email, folder: 'inbox', q, limit }),
    jira.searchIssues({ q, limit }),
    sp.searchFiles({ q, limit }),
    docs.searchPages({ q, limit }),
    chat.searchMessages({ q, limit }),
    itsm.listTickets({ q, limit }),
    crm.listAccounts({ q, limit }),
    crm.listLeads({ q, limit }),
    training.searchCourses({ q, limit }),
    rooms.searchRooms({ q, limit }),
    competency.searchCompetencies({ q, limit }),
    devices.searchAssets({ q, limit }),
    devices.searchTickets({ q, limit }),
    telegram.searchMessages({ q, limit: Math.min(limit, 10) }),
  ]);
  const pick = (i: number) => (settled[i].status === 'fulfilled' ? (settled[i] as PromiseFulfilledResult<any>).value : null);
  const results: Record<string, unknown> = {
    mail: pick(0)?.messages ?? [],
    jira: pick(1)?.issues ?? [],
    sharepoint: pick(2)?.files ?? [],
    docs: pick(3)?.pages ?? [],
    chat: pick(4)?.messages ?? [],
    itsm: pick(5)?.tickets ?? [],
    crm: { accounts: pick(6) ?? [], leads: pick(7) ?? [] },
    training: pick(8) ?? [],
    rooms: pick(9) ?? [],
    competencies: pick(10) ?? [],
    devices: { assets: pick(11) ?? [], tickets: pick(12) ?? [] },
    telegram: pick(13)?.messages ?? [],
  };
  const total = Object.values(results).reduce((n: number, v: any) => {
    if (Array.isArray(v)) return n + v.length;
    if (v && typeof v === 'object') return n + Object.values(v).reduce((m: number, x: any) => m + (Array.isArray(x) ? x.length : 0), 0);
    return n;
  }, 0);
  return { query: q, total, results };
}

export async function workspaceDigest(email?: string) {
  const user = await requireUser(email);
  const now = new Date();
  const next7 = new Date(now.getTime() + 7 * 864e5);
  const [unread, upcoming, invitations, myIssues, myTickets, approvals, outToday] = await Promise.all([
    mail.listMessages({ mailbox: user.email, folder: 'inbox', unread: true, limit: 10 }),
    cal.listEvents({ email: user.email, start: now.toISOString(), end: next7.toISOString(), limit: 10 }),
    cal.listInvitations({ email: user.email, pendingOnly: true }),
    jira.searchIssues({ assignee: user.email, status: 'To Do,In Progress,In Review,Blocked', limit: 20, orderBy: 'priority' }),
    itsm.listTickets({ assignee: user.email, openOnly: true, limit: 10 }),
    people.listTimeOff({ approver: user.email, status: 'pending', limit: 10 }),
    people.whoIsOut({ start: now.toISOString().slice(0, 10), end: now.toISOString().slice(0, 10) }),
  ]);
  const todayStr = now.toISOString().slice(0, 10);
  return {
    user: { name: user.name, email: user.email, jobTitle: user.jobTitle },
    generatedAt: now.toISOString(),
    summary: {
      unreadEmails: unread.total,
      meetingsNext7Days: upcoming.length,
      pendingInvitations: invitations.length,
      openIssuesAssigned: myIssues.total,
      overdueIssues: myIssues.issues.filter((i: any) => i.dueDate && i.dueDate < todayStr).length,
      openItsmTicketsAssigned: myTickets.total,
      pendingTimeOffApprovals: approvals.length,
      colleaguesOutToday: outToday.people.length,
    },
    unreadEmails: unread.messages.map((m: any) => ({ id: m.id, from: m.from, subject: m.subject, preview: m.preview, receivedAt: m.receivedAt, importance: m.importance })),
    upcomingMeetings: upcoming.map((e: any) => ({ id: e.id, title: e.title, startAt: e.startAt, endAt: e.endAt, isOnline: e.isOnline, joinUrl: e.joinUrl, myResponse: e.myResponse, organizer: e.organizerEmail, attendees: e.attendees.map((a: any) => a.email) })),
    pendingInvitations: invitations.map((i: any) => ({ eventId: i.id, title: i.title, startAt: i.startAt, endAt: i.endAt, organizer: i.organizerEmail, isOnline: i.isOnline, joinUrl: i.joinUrl })),
    issues: myIssues.issues.map((i: any) => ({ key: i.key, summary: i.summary, status: i.status, priority: i.priority, type: i.issueType, dueDate: i.dueDate, overdue: Boolean(i.dueDate && i.dueDate < todayStr) })),
    tickets: myTickets.tickets.map((t: any) => ({ number: t.number, shortDescription: t.shortDescription, priority: t.priority, state: t.state, slaBreached: t.slaBreached, slaDueAt: t.slaDueAt })),
    pendingTimeOffApprovals: approvals,
    colleaguesOutToday: outToday.people.map((p: any) => ({ name: p.employeeName, department: p.employeeDepartment, type: p.type, endDate: p.endDate })),
  };
}
