'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { fmtDateShort, fmtDuration, fmtMoney, fmtRelative, fmtTime } from '@/lib/format';

const SYSTEM_CARDS = [
  { key: 'mail', name: 'Mail', desc: 'Outlook-style mailbox with folders, threads, drafts and attachments.', href: '/mail', icon: 'mail', color: '#0972d3', tag: 'Outlook' },
  { key: 'jira', name: 'Jira', desc: 'Projects, sprints, issues, workflow transitions and comments.', href: '/jira', icon: 'ticket', color: '#0052cc', tag: 'Issues' },
  { key: 'sharepoint', name: 'SharePoint', desc: 'Sites, folders, versioned files, sharing and search.', href: '/sharepoint', icon: 'folder', color: '#03787c', tag: 'Files' },
  { key: 'calendar', name: 'Calendar & Teams', desc: 'Events, invitations, RSVP, free/busy and Teams meeting links.', href: '/calendar', icon: 'calendar', color: '#6b4fd8', tag: 'Meetings' },
  { key: 'rooms', name: 'Room Booking', desc: 'Meeting rooms with max seats, 30-minute opening blocks and participant lists.', href: '/rooms', icon: 'door', color: '#0e7490', tag: 'Rooms' },
  { key: 'slack', name: 'Slack', desc: 'Channels, threads, direct messages and search.', href: '/slack', icon: 'chat', color: '#4a154b', tag: 'Chat' },
  { key: 'telegram', name: 'Telegram', desc: 'Mock Telegram bots, chats, updates and Bot API endpoint for human ↔ agent conversations.', href: '/telegram', icon: 'send', color: '#229ed9', tag: 'Bots' },
  { key: 'docs', name: 'Confluence', desc: 'Spaces, Markdown pages, versions and comments.', href: '/confluence', icon: 'doc', color: '#1868db', tag: 'Docs' },
  { key: 'itsm', name: 'ServiceNow', desc: 'Incidents, requests and changes with SLA tracking.', href: '/servicenow', icon: 'headset', color: '#0b7a80', tag: 'ITSM' },
  { key: 'people', name: 'Workday', desc: 'Employee directory, org data and time-off approvals.', href: '/workday', icon: 'briefcase', color: '#d35400', tag: 'HR' },
  { key: 'devices', name: 'IT Devices', desc: 'Device registry, per-employee quotas and provisioning tickets with email notifications.', href: '/devices', icon: 'monitor', color: '#1f6f8b', tag: 'Assets' },
  { key: 'training', name: 'Training', desc: 'Courses for freshers, OJT and employees · exams, classes, trainers and certificates.', href: '/training', icon: 'award', color: '#b45309', tag: 'LMS' },
  { key: 'competency', name: 'Competency', desc: 'Skill framework, self & manager assessments, calibration and development plans.', href: '/competency', icon: 'target', color: '#7c3aed', tag: 'Skills' },
  { key: 'crm', name: 'Salesforce', desc: 'Accounts, contacts, leads, opportunities and pipeline.', href: '/salesforce', icon: 'dollar', color: '#0b8bd6', tag: 'CRM' },
  { key: 'identity', name: 'Okta Identity', desc: 'Groups, SSO apps, assignments and audit events.', href: '/identity', icon: 'shield', color: '#2c3e50', tag: 'SSO' },
];

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function OverviewPage() {
  const { email, user } = useUser();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api(`/api/dashboard${qs({ email })}`).then(setData).catch((e) => setError(e.message));
  }, [email]);

  useEffect(() => { load(); }, [load]);

  async function respond(eventId: number, response: 'accepted' | 'declined') {
    setBusy(`inv-${eventId}`);
    try {
      await api(`/api/calendar/events/${eventId}/respond`, { method: 'POST', body: { email, response } });
      toast.push(`Invitation ${response}`, 'success');
      load();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function decide(id: number, decision: 'approve' | 'reject') {
    setBusy(`pto-${id}`);
    try {
      await api(`/api/people/time-off/${id}/decision`, { method: 'POST', body: { actor: email, decision } });
      toast.push(`Time-off request ${decision === 'approve' ? 'approved' : 'rejected'}`, 'success');
      load();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setBusy(null);
    }
  }

  if (error) return <div className="page"><ErrorBox message={error} /></div>;
  if (!data) return <div className="page"><Loading label="Building your overview…" /></div>;

  const todayStr = new Date().toISOString().slice(0, 10);
  const metrics: Record<string, { value: string; label: string; tone?: 'red' | 'amber' }> = {
    mail: { value: `${data.mail.unread} unread`, label: `${data.mail.inboxTotal} messages in inbox`, tone: data.mail.unread > 0 ? 'amber' : undefined },
    jira: { value: `${data.jira.totalOpen} open`, label: `${data.jira.assignedOpen} assigned to you${data.jira.overdue ? ` · ${data.jira.overdue} overdue` : ''}`, tone: data.jira.overdue ? 'red' : undefined },
    sharepoint: { value: `${data.sharepoint.fileCount} files`, label: `${data.sharepoint.siteCount} sites` },
    calendar: { value: `${data.calendar.todayCount} today`, label: `${data.calendar.pendingInvitations} pending invitation${data.calendar.pendingInvitations === 1 ? '' : 's'}` },
    slack: { value: `${data.chat.channels} channels`, label: `${data.chat.messagesLast24h} messages in 24h` },
    docs: { value: `${data.docs.pageCount} pages`, label: 'across 4 spaces' },
    itsm: { value: `${data.itsm.summary.open} open`, label: `${data.itsm.summary.slaBreachedCount} SLA breach${data.itsm.summary.slaBreachedCount === 1 ? '' : 'es'} · ${data.itsm.myOpenTickets.length} assigned to you`, tone: data.itsm.summary.slaBreached ? 'red' : undefined },
    people: { value: `${data.people.pendingApprovals.length} approvals`, label: `${data.people.outToday.length} out of office today`, tone: data.people.pendingApprovals.length ? 'amber' : undefined },
    devices: { value: `${data.devices?.tickets?.active ?? 0} open`, label: `${data.devices?.assets?.assigned ?? 0} devices assigned · ${data.devices?.assets?.inStock ?? 0} in stock`, tone: (data.devices?.tickets?.awaitingApproval || data.devices?.tickets?.awaitingHandover) ? 'amber' : undefined },
    telegram: { value: `${data.telegram?.messages?.active ?? 0} messages`, label: `${data.telegram?.bots?.active ?? 0} bots · ${data.telegram?.chats?.total ?? 0} chats · ${data.telegram?.updates?.pending ?? 0} pending updates`, tone: data.telegram?.updates?.pending ? 'amber' : undefined },
    training: { value: `${data.training?.courses?.total ?? 0} courses`, label: `${data.training?.enrollments?.completed ?? 0} completed · ${data.training?.enrollments?.completionRate ?? 0}% completion` },
    rooms: { value: `${data.rooms?.rooms?.active ?? 0} rooms`, label: `${data.rooms?.today?.bookings ?? 0} bookings today · ${data.rooms?.today?.utilization ?? 0}% slots used` },
    competency: { value: `${data.competency?.assessments?.finalized ?? 0}/${data.competency?.assessments?.total ?? 0} finalized`, label: `avg score ${data.competency?.assessments?.avgOverallScore ?? '—'} · ${data.competency?.competencies?.active ?? 0} competencies` },
    crm: { value: fmtMoney(data.crm.openPipeline.totalAmount), label: `open pipeline · ${data.crm.openPipeline.count} deals` },
    identity: { value: `${data.identity.activeUsers} active`, label: `${data.identity.groups} groups · ${data.identity.apps} apps` },
  };

  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  return (
    <div className="page">
      <div className="hero">
        <div>
          <div className="tiny" style={{ color: '#ffb84d', fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase' }}>{dateLabel}</div>
          <h2 style={{ marginTop: 6 }}>{greeting()}, {user?.name?.split(' ')[0] || 'there'}</h2>
          <p>{user?.jobTitle} · {user?.department} — here is what is happening across your enterprise systems. Switch the acting user in the top bar to see another employee&apos;s world.</p>
        </div>
        <div className="hero-stats">
          <div className="hero-stat"><div className="v">{data.mail.unread}</div><div className="l">Unread emails</div></div>
          <div className="hero-stat"><div className="v">{data.calendar.todayCount}</div><div className="l">Meetings today</div></div>
          <div className="hero-stat"><div className="v">{data.jira.assignedOpen}</div><div className="l">Issues assigned</div></div>
          <div className="hero-stat"><div className="v">{data.itsm.myOpenTickets.length}</div><div className="l">Open tickets</div></div>
        </div>
      </div>

      <div className="section-title">Enterprise systems</div>
      <div className="service-grid">
        {SYSTEM_CARDS.map((s) => {
          const m = metrics[s.key];
          return (
            <Link key={s.key} href={s.href} className="service-card">
              <div className="service-card-top">
                <span className="service-icon" style={{ background: s.color }}><Icon name={s.icon} size={17} /></span>
                <div className="grow">
                  <div className="service-name">{s.name}</div>
                  <div className="tiny muted">{s.tag}</div>
                </div>
                <Icon name="arrowUpRight" size={15} style={{ color: 'var(--ink-400)' }} />
              </div>
              <div className="service-desc">{s.desc}</div>
              <div className="service-metric">
                <b style={{ color: m.tone === 'red' ? 'var(--red-600)' : undefined }}>{m.value}</b>
                <span style={{ color: m.tone === 'amber' ? 'var(--amber-700)' : undefined }}>{m.label}</span>
              </div>
            </Link>
          );
        })}
      </div>

      <div className="dash-grid mt-16">
        <div className="col gap-16">
          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="clock" size={16} style={{ color: 'var(--blue-600)' }} /> Needs your attention</div>
              <span className="tiny muted">{data.calendar.pendingInvitations} invitations · {data.people.pendingApprovals.length} approvals</span>
            </div>
            <div className="card-body" style={{ padding: '6px 0' }}>
              {data.calendar.invitations.length === 0 && data.people.pendingApprovals.length === 0 && (
                <EmptyState icon="check" title="You're all caught up" hint="No pending invitations or approvals." />
              )}
              {data.calendar.invitations.map((inv: any) => (
                <div key={`i-${inv.id}`} className="dash-item" style={{ alignItems: 'center' }}>
                  <span className="evt-stripe" style={{ background: inv.isOnline ? '#6b4fd8' : 'var(--blue-600)', minHeight: 34 }} />
                  <div className="grow">
                    <div className="strong">{inv.title}</div>
                    <div className="small muted">
                      {fmtDateShort(inv.startAt)} {fmtTime(inv.startAt)}–{fmtTime(inv.endAt)} · organized by {inv.organizerName}
                      {inv.isOnline && <> · <span style={{ color: '#5b3fc4', fontWeight: 600 }}>Teams meeting</span></>}
                    </div>
                  </div>
                  <Badge tone={inv.myResponse === 'tentative' ? 'amber' : 'gray'}>Awaiting RSVP</Badge>
                  <button className="btn btn-sm btn-primary" disabled={busy === `inv-${inv.id}`} onClick={() => respond(inv.id, 'accepted')}>Accept</button>
                  <button className="btn btn-sm" disabled={busy === `inv-${inv.id}`} onClick={() => respond(inv.id, 'declined')}>Decline</button>
                </div>
              ))}
              {data.people.pendingApprovals.map((p: any) => (
                <div key={`p-${p.id}`} className="dash-item" style={{ alignItems: 'center' }}>
                  <Avatar name={p.employeeName} size="sm" color="#d35400" />
                  <div className="grow">
                    <div className="strong">{p.employeeName} · {p.type}</div>
                    <div className="small muted">{fmtDateShort(p.startDate)} – {fmtDateShort(p.endDate)} · {p.days} day{p.days === 1 ? '' : 's'} · {p.reason}</div>
                  </div>
                  <button className="btn btn-sm btn-primary" disabled={busy === `pto-${p.id}`} onClick={() => decide(p.id, 'approve')}>Approve</button>
                  <button className="btn btn-sm" disabled={busy === `pto-${p.id}`} onClick={() => decide(p.id, 'reject')}>Reject</button>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="calendar" size={16} style={{ color: '#6b4fd8' }} /> Upcoming meetings</div>
              <Link href="/calendar" className="small strong">Open calendar</Link>
            </div>
            <div className="card-body flush">
              {data.calendar.upcoming.length === 0 && <EmptyState icon="calendar" title="No meetings in the next 7 days" />}
              {data.calendar.upcoming.map((e: any) => (
                <Link key={e.id} href="/calendar" className="dash-item" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className="evt-stripe" style={{ background: e.isOnline ? '#6b4fd8' : 'var(--blue-600)', minHeight: 34 }} />
                  <div className="grow">
                    <div className="strong">{e.title}</div>
                    <div className="small muted">{fmtDateShort(e.startAt)} · {fmtTime(e.startAt)}–{fmtTime(e.endAt)} ({fmtDuration(e.startAt, e.endAt)}) · {e.attendeeCount} attendees</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {e.isOnline && <Badge tone="purple"><Icon name="video" size={11} /> Teams</Badge>}
                    {e.myResponse && e.myResponse !== 'needsAction' && <Badge tone={e.myResponse === 'accepted' ? 'green' : e.myResponse === 'tentative' ? 'amber' : 'red'}>{e.myResponse}</Badge>}
                    {e.isOrganizer && <Badge tone="blue">Organizer</Badge>}
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="mail" size={16} style={{ color: 'var(--blue-600)' }} /> Unread mail</div>
              <Link href="/mail" className="small strong">Open mailbox</Link>
            </div>
            <div className="card-body flush">
              {data.mail.unreadMessages.length === 0 && <EmptyState icon="inbox" title="Inbox zero" hint="No unread messages." />}
              {data.mail.unreadMessages.map((m: any) => (
                <Link key={m.id} href={`/mail?message=${m.id}`} className="dash-item" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className="mail-dot" style={{ marginTop: 6, background: m.importance === 'high' ? 'var(--red-600)' : undefined }} />
                  <div className="grow">
                    <div className="row-between" style={{ gap: 8 }}>
                      <span className="strong truncate">{m.from.name}</span>
                      <span className="tiny muted nowrap">{fmtRelative(m.receivedAt)}</span>
                    </div>
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{m.subject}</div>
                    <div className="small muted truncate">{m.preview}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="col gap-16">
          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="ticket" size={16} style={{ color: '#0052cc' }} /> My open issues</div>
              <Link href="/jira" className="small strong">Open Jira</Link>
            </div>
            <div className="card-body flush">
              {data.jira.myIssues.length === 0 && <EmptyState icon="ticket" title="No issues assigned to you" hint="Try switching the acting user." />}
              {data.jira.myIssues.map((i: any) => (
                <Link key={i.key} href={`/jira?issue=${i.key}`} className="dash-item" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className="id-chip">{i.key}</span>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{i.summary}</div>
                    <div className="small muted">{i.projectKey} · {i.issueType} · <span className={`priority prio-${i.priority}`}>{i.priority}</span>{i.dueDate && <> · due {fmtDateShort(i.dueDate)}{i.dueDate < todayStr && <span style={{ color: 'var(--red-600)', fontWeight: 700 }}> (overdue)</span>}</>}</div>
                  </div>
                  <Badge tone={i.status === 'In Progress' ? 'blue' : i.status === 'Blocked' ? 'red' : i.status === 'In Review' ? 'purple' : 'gray'}>{i.status}</Badge>
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="headset" size={16} style={{ color: '#0b7a80' }} /> ServiceNow tickets</div>
              <Link href="/servicenow" className="small strong">Open ServiceNow</Link>
            </div>
            <div className="card-body flush">
              {data.itsm.myOpenTickets.length === 0 && <EmptyState icon="check" title="No open tickets assigned to you" />}
              {data.itsm.myOpenTickets.map((t: any) => (
                <Link key={t.number} href={`/servicenow?ticket=${t.number}`} className="dash-item" style={{ color: 'inherit', textDecoration: 'none' }}>
                  <span className="id-chip">{t.number}</span>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{t.shortDescription}</div>
                    <div className="small muted">{t.priority} · {t.assignmentGroup || 'Unassigned group'} · {t.state}</div>
                  </div>
                  {t.slaBreached ? <Badge tone="red" dot>SLA breached</Badge> : <Badge tone={t.priority === 'P1' ? 'red' : t.priority === 'P2' ? 'amber' : 'gray'}>{t.priority}</Badge>}
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="plug" size={16} style={{ color: '#ec7211' }} /> AI agents & MCP</div>
              <Link href="/mcp" className="small strong">MCP Console</Link>
            </div>
            <div className="card-body">
              <p className="small muted" style={{ marginBottom: 10 }}>Every system on this page is exposed to AI agents through one MCP endpoint (Streamable HTTP, JSON-RPC 2.0) with 204 tools, plus a matching REST API.</p>
              <div className="endpoint-box"><span style={{ color: '#ffb84d' }}>POST</span> {typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp</div>
              <div className="row wrap mt-12" style={{ gap: 6 }}>
                <Badge tone="green" dot>Stateless Streamable HTTP</Badge>
                <Badge tone="blue">tools/list · tools/call</Badge>
                <Badge tone="purple">stdio bridge included</Badge>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="dollar" size={16} style={{ color: '#0b8bd6' }} /> Sales snapshot</div><Link href="/salesforce" className="small strong">Open Salesforce</Link></div>
            <div className="card-body">
              <div className="stat-tiles" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="stat-tile"><div className="v">{fmtMoney(data.crm.openPipeline.totalAmount)}</div><div className="l">Open pipeline ({data.crm.openPipeline.count})</div></div>
                <div className="stat-tile"><div className="v">{fmtMoney(data.crm.openPipeline.weightedAmount)}</div><div className="l">Weighted pipeline</div></div>
                <div className="stat-tile"><div className="v">{fmtMoney(data.crm.closedWon.thisQuarterAmount)}</div><div className="l">Won this quarter</div></div>
                <div className="stat-tile"><div className="v">{data.crm.leadsByStatus.Qualified || 0} / {data.crm.leadsByStatus.New || 0}</div><div className="l">Qualified / new leads</div></div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="folder" size={16} style={{ color: '#03787c' }} /> Recently updated files</div><Link href="/sharepoint" className="small strong">Open SharePoint</Link></div>
            <div className="card-body flush">
              {data.sharepoint.recentFiles.map((f: any) => (
                <Link key={f.id} href={`/sharepoint?site=${encodeURIComponent(f.siteName)}`} className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <span className="file-glyph md">{f.name.split('.').pop()}</span>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{f.name}</div>
                    <div className="small muted">{f.siteName} · {fmtRelative(f.updatedAt)}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="doc" size={16} style={{ color: '#1868db' }} /> Latest documentation</div><Link href="/confluence" className="small strong">Open Confluence</Link></div>
            <div className="card-body flush">
              {data.docs.recentPages.map((p: any) => (
                <Link key={p.id} href={`/confluence?page=${p.id}`} className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <span className="pill">{p.spaceKey}</span>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{p.title}</div>
                    <div className="small muted">{p.spaceName} · updated {fmtRelative(p.updatedAt)}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="award" size={16} style={{ color: '#b45309' }} /> Learning &amp; growth</div><Link href="/training" className="small strong">Open Training</Link></div>
            <div className="card-body flush">
              {(data.training?.upcomingClasses || []).slice(0, 4).map((c: any) => (
                <Link key={c.id} href="/training" className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <Badge tone={c.status === 'ongoing' ? 'blue' : c.status === 'completed' ? 'green' : 'gray'}>{c.status}</Badge>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{c.name}</div>
                    <div className="small muted">{c.courseCode} · {c.traineeCount}/{c.maxSeats} trainees · {c.masterTrainerName} &amp; {c.trainerOfficerName}</div>
                  </div>
                </Link>
              ))}
              {(data.competency?.recentFinalized || []).slice(0, 3).map((a: any) => (
                <Link key={`cp-${a.id}`} href="/competency" className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <span className="pill">{a.period}</span>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{a.employeeName} — {a.overallLevel}</div>
                    <div className="small muted">{a.department} · score {a.overallScore}/5 · {a.reviewType}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="monitor" size={16} style={{ color: '#1f6f8b' }} /> Device provisioning</div><Link href="/devices" className="small strong">Open IT Devices</Link></div>
            <div className="card-body flush">
              {(data.devices?.recentTickets || []).slice(0, 5).map((t: any) => (
                <Link key={t.id} href="/devices" className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <Badge tone={t.status === 'closed' ? 'green' : t.status === 'cancelled' ? 'gray' : t.status === 'created' ? 'amber' : 'blue'}>{t.status}</Badge>
                  <div className="grow">
                    <div className="strong" style={{ fontWeight: 600, fontSize: 13 }}>{t.ticketNo} — {t.employeeName}</div>
                    <div className="small muted">{t.itemSummary || '—'}</div>
                  </div>
                </Link>
              ))}
              {(data.devices?.recentTickets || []).length === 0 && <div className="small muted" style={{ padding: 12 }}>No provisioning tickets yet.</div>}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="send" size={16} style={{ color: '#229ed9' }} /> Telegram chats</div><Link href="/telegram" className="small strong">Open Telegram</Link></div>
            <div className="card-body flush">
              {(data.telegram?.recentChats || []).slice(0, 5).map((c: any) => (
                <Link key={c.chatId} href="/telegram" className="dash-item" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
                  <span className="service-icon" style={{ background: '#229ed9', width: 26, height: 26, borderRadius: c.type === 'private' ? '50%' : 7 }}><Icon name={c.type === 'private' ? 'send' : 'users'} size={13} /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="strong truncate" style={{ fontWeight: 600, fontSize: 13 }}>{c.title || `Chat ${c.chatId}`}</div>
                    <div className="small muted truncate">{c.lastMessage ? `${c.lastMessage.senderName}: ${c.lastMessage.text}` : 'No messages yet'}</div>
                  </div>
                </Link>
              ))}
              {(data.telegram?.recentChats || []).length === 0 && <div className="small muted" style={{ padding: 12 }}>No Telegram chats yet.</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
