'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateTime, fmtRelative } from '@/lib/format';

const STATES = ['New', 'In Progress', 'On Hold', 'Resolved', 'Closed', 'Canceled'];
const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
const CATEGORIES = ['Application', 'Network', 'Email', 'Security', 'Access', 'Hardware', 'Software', 'Maintenance', 'General'];
const STATE_TONE: Record<string, 'gray' | 'blue' | 'amber' | 'green' | 'red' | 'purple'> = { New: 'blue', 'In Progress': 'amber', 'On Hold': 'purple', Resolved: 'green', Closed: 'gray', Canceled: 'gray' };
const PRIO_TONE: Record<string, 'red' | 'amber' | 'blue' | 'gray'> = { P1: 'red', P2: 'amber', P3: 'blue', P4: 'gray' };
const TYPE_LABEL: Record<string, string> = { incident: 'Incident', request: 'Request', change: 'Change' };
const TYPE_TONE: Record<string, 'red' | 'green' | 'purple'> = { incident: 'red', request: 'green', change: 'purple' };

function ServiceNowPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const [summary, setSummary] = useState<any>(null);
  const [groups, setGroups] = useState<any[]>([]);
  const [data, setData] = useState<{ total: number; tickets: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<'all' | 'incident' | 'request' | 'change'>('all');
  const [filters, setFilters] = useState({ state: '', priority: '', group: '', assignee: '', q: '', openOnly: false });
  const [qInput, setQInput] = useState('');
  const [openNumber, setOpenNumber] = useState<string | null>(null);
  const [ticket, setTicket] = useState<any>(null);
  const [ticketLoading, setTicketLoading] = useState(false);
  const [comment, setComment] = useState('');
  const [workNote, setWorkNote] = useState(false);
  const [resolution, setResolution] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const n = sp.get('ticket');
    if (n) setOpenNumber(n.toUpperCase());
  }, [sp]);

  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === qInput ? f : { ...f, q: qInput })), 250);
    return () => clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    api('/api/itsm/summary').then(setSummary).catch((e) => setError(e.message));
    api('/api/itsm/groups').then(setGroups).catch(() => {});
  }, [tick]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api(`/api/itsm/tickets${qs({ ...filters, type: tab === 'all' ? '' : tab, limit: 100 })}`)
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filters, tab, tick]);

  const loadTicket = useCallback(async (number: string) => {
    setTicketLoading(true);
    try {
      const t = await api(`/api/itsm/tickets/${number}`);
      setTicket(t);
      setResolution('');
    } catch (e: any) {
      toast.push(e.message, 'error');
      setTicket(null);
    } finally {
      setTicketLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (openNumber) loadTicket(openNumber);
    else setTicket(null);
  }, [openNumber, loadTicket, tick]);

  async function patch(p: Record<string, unknown>, msg = 'Ticket updated') {
    if (!ticket) return;
    try {
      await api(`/api/itsm/tickets/${ticket.number}`, { method: 'PATCH', body: { ...p, actor: email } });
      toast.push(msg, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function addComment() {
    if (!ticket || !comment.trim()) return;
    try {
      await api(`/api/itsm/tickets/${ticket.number}/comments`, { method: 'POST', body: { body: comment, author: email, isWorkNote: workNote } });
      setComment('');
      toast.push(workNote ? 'Work note added' : 'Comment added', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function resolve() {
    if (!ticket || !resolution.trim()) return;
    try {
      await api(`/api/itsm/tickets/${ticket.number}/resolve`, { method: 'POST', body: { resolutionNotes: resolution, actor: email } });
      toast.push(`${ticket.number} resolved`, 'success');
      setResolution('');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#0b7a80', width: 30, height: 30, borderRadius: 8 }}><Icon name="headset" size={16} /></span> ServiceNow</div>
          <div className="page-subtitle">IT service management: incidents, service requests and changes with priority-based SLAs, assignment groups and work notes.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" /> New ticket</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12">
          <div className="card-body">
            <div className="stat-tiles">
              <div className="stat-tile"><div className="v">{summary.open}</div><div className="l">Open tickets</div></div>
              <div className="stat-tile"><div className="v" style={{ color: summary.slaBreachedCount ? 'var(--red-600)' : undefined }}>{summary.slaBreachedCount}</div><div className="l">SLA breached</div></div>
              <div className="stat-tile"><div className="v">{summary.resolvedLast7Days}</div><div className="l">Resolved in last 7 days</div></div>
              <div className="stat-tile"><div className="v">{summary.avgResolutionHours != null ? `${summary.avgResolutionHours}h` : '—'}</div><div className="l">Avg. resolution time</div></div>
            </div>
            <div className="row wrap mt-12" style={{ gap: 6 }}>
              <span className="tiny strong muted" style={{ textTransform: 'uppercase', letterSpacing: '.05em', marginRight: 4 }}>Open by priority</span>
              {PRIORITIES.map((p) => <Badge key={p} tone={PRIO_TONE[p]}>{p}: {summary.openByPriority[p] || 0}</Badge>)}
              <span className="spacer" />
              <span className="tiny strong muted" style={{ textTransform: 'uppercase', letterSpacing: '.05em', marginRight: 4 }}>By type</span>
              {['incident', 'request', 'change'].map((t) => <Badge key={t} tone={TYPE_TONE[t]}>{TYPE_LABEL[t]}: {summary.openByType[t] || 0}</Badge>)}
            </div>
          </div>
        </div>
      )}

      <div className="tabs">
        {([['all', 'All tickets'], ['incident', 'Incidents'], ['request', 'Requests'], ['change', 'Changes']] as const).map(([key, label]) => (
          <button key={key} className={cn('tab', tab === key && 'active')} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      <div className="card mb-12">
        <div className="card-body" style={{ padding: '10px 12px' }}>
          <div className="toolbar">
            <div className="search-box" style={{ width: 250 }}>
              <Icon name="search" />
              <input className="input input-sm" placeholder="Search number or description…" value={qInput} onChange={(e) => setQInput(e.target.value)} />
            </div>
            <select className="select input-sm" style={{ width: 140 }} value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })}>
              <option value="">Any state</option>{STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select className="select input-sm" style={{ width: 120 }} value={filters.priority} onChange={(e) => setFilters({ ...filters, priority: e.target.value })}>
              <option value="">Any priority</option>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select className="select input-sm" style={{ width: 190 }} value={filters.group} onChange={(e) => setFilters({ ...filters, group: e.target.value })}>
              <option value="">Any assignment group</option>{groups.map((g) => <option key={g.name} value={g.name}>{g.name}</option>)}
            </select>
            <select className="select input-sm" style={{ width: 165 }} value={filters.assignee} onChange={(e) => setFilters({ ...filters, assignee: e.target.value })}>
              <option value="">Any assignee</option>
              <option value={email}>Assigned to me</option>
              {users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
            </select>
            <label className="checkbox-row small"><input type="checkbox" checked={filters.openOnly} onChange={(e) => setFilters({ ...filters, openOnly: e.target.checked })} /> Open only</label>
            {(filters.state || filters.priority || filters.group || filters.assignee || filters.q || filters.openOnly) && (
              <button className="btn btn-sm btn-ghost" onClick={() => { setFilters({ state: '', priority: '', group: '', assignee: '', q: '', openOnly: false }); setQInput(''); }}><Icon name="close" /> Clear</button>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        {loading && !data ? <Loading /> : !data || data.tickets.length === 0 ? (
          <EmptyState icon="headset" title="No tickets match these filters" hint="Try clearing filters or create a new ticket." action={<button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" /> New ticket</button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th style={{ width: 118 }}>Number</th><th style={{ width: 86 }}>Type</th><th>Short description</th><th style={{ width: 78 }}>Priority</th><th style={{ width: 118 }}>State</th><th style={{ width: 160 }}>Assignee</th><th style={{ width: 150 }}>Group</th><th style={{ width: 130 }}>SLA due</th></tr></thead>
              <tbody>
                {data.tickets.map((t: any) => (
                  <tr key={t.number} className={cn('clickable', openNumber === t.number && 'selected')} onClick={() => setOpenNumber(t.number)}>
                    <td><span className="id-chip">{t.number}</span></td>
                    <td><Badge tone={TYPE_TONE[t.type]}>{TYPE_LABEL[t.type]}</Badge></td>
                    <td>
                      <div className="cell-main">{t.shortDescription}</div>
                      <div className="cell-sub">{t.category} · requested by {t.requester?.name || '—'}</div>
                    </td>
                    <td><Badge tone={PRIO_TONE[t.priority]}>{t.priority}</Badge></td>
                    <td><Badge tone={STATE_TONE[t.state] || 'gray'} dot>{t.state}</Badge></td>
                    <td>{t.assignee ? <div className="row" style={{ gap: 7 }}><Avatar name={t.assignee.name} color={users.find((u) => u.email === t.assignee.email)?.avatarColor} size="sm" /><span className="small truncate">{t.assignee.name}</span></div> : <span className="small muted">Unassigned</span>}</td>
                    <td className="small muted">{t.assignmentGroup || '—'}</td>
                    <td className="small nowrap">{['Resolved', 'Closed', 'Canceled'].includes(t.state) ? <span className="muted">—</span> : t.slaBreached ? <Badge tone="red" dot>SLA breached</Badge> : <span title={fmtDateTime(t.slaDueAt)}>{fmtRelative(t.slaDueAt).replace(' ago', ' overdue')}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {openNumber && (
        <Drawer
          onClose={() => setOpenNumber(null)}
          header={ticket ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="id-chip">{ticket.number}</span>
                <Badge tone={TYPE_TONE[ticket.type]}>{TYPE_LABEL[ticket.type]}</Badge>
                <Badge tone={STATE_TONE[ticket.state] || 'gray'} dot>{ticket.state}</Badge>
                <Badge tone={PRIO_TONE[ticket.priority]}>{ticket.priority}</Badge>
                {ticket.slaBreached && <Badge tone="red" dot>SLA breached</Badge>}
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{ticket.shortDescription}</div>
              <div className="small muted mt-4">Opened {fmtDateTime(ticket.createdAt)} · Updated {fmtRelative(ticket.updatedAt)}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={<><span className="spacer" /><button className="btn" onClick={() => setOpenNumber(null)}>Close</button></>}
        >
          {ticketLoading && !ticket && <Loading />}
          {ticket && (
            <div className="col gap-16">
              <div className="card"><div className="card-body">
                <div className="section-title" style={{ fontSize: 13 }}>Description</div>
                <div className="desc-block">{ticket.description || <span className="muted">No description provided.</span>}</div>
              </div></div>

              <div className="card"><div className="card-body">
                <div className="section-title" style={{ fontSize: 13 }}>Ticket details</div>
                <div className="field-row-3">
                  <div className="field"><label className="field-label">State</label>
                    <select className="select" value={ticket.state} onChange={(e) => patch({ state: e.target.value }, `State changed to ${e.target.value}`)}>{STATES.map((s) => <option key={s}>{s}</option>)}</select>
                  </div>
                  <div className="field"><label className="field-label">Priority</label>
                    <select className="select" value={ticket.priority} onChange={(e) => patch({ priority: e.target.value }, 'Priority updated (SLA recalculated)')}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
                  </div>
                  <div className="field"><label className="field-label">Category</label>
                    <select className="select" value={ticket.category} onChange={(e) => patch({ category: e.target.value })}>{Array.from(new Set([ticket.category, ...CATEGORIES])).map((c) => <option key={c}>{c}</option>)}</select>
                  </div>
                </div>
                <div className="field-row mt-12">
                  <div className="field"><label className="field-label">Assignee</label>
                    <select className="select" value={ticket.assigneeEmail || ''} onChange={(e) => patch({ assigneeEmail: e.target.value || null }, 'Assignee updated')}>
                      <option value="">Unassigned</option>{users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
                    </select>
                  </div>
                  <div className="field"><label className="field-label">Assignment group</label>
                    <select className="select" value={ticket.assignmentGroup || ''} onChange={(e) => patch({ assignmentGroup: e.target.value || null }, 'Assignment group updated')}>
                      <option value="">Unassigned</option>{groups.map((g) => <option key={g.name} value={g.name}>{g.name}</option>)}
                    </select>
                  </div>
                </div>
                <dl className="kv mt-12">
                  <dt>Requester</dt><dd>{ticket.requester?.name} · {ticket.requesterEmail}</dd>
                  <dt>SLA due</dt><dd>{fmtDateTime(ticket.slaDueAt)} {ticket.slaBreached && <Badge tone="red">breached</Badge>}</dd>
                  {ticket.resolvedAt && (<><dt>Resolved at</dt><dd>{fmtDateTime(ticket.resolvedAt)}</dd></>)}
                  {ticket.resolutionNotes && (<><dt>Resolution</dt><dd>{ticket.resolutionNotes}</dd></>)}
                </dl>
              </div></div>

              {!['Resolved', 'Closed', 'Canceled'].includes(ticket.state) && (
                <div className="card" style={{ borderColor: '#b7e0c0', background: '#f6fbf7' }}><div className="card-body">
                  <div className="section-title" style={{ fontSize: 13 }}>Resolve ticket</div>
                  <textarea className="textarea" style={{ minHeight: 60 }} placeholder="Resolution notes (required)…" value={resolution} onChange={(e) => setResolution(e.target.value)} />
                  <div className="row mt-8" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm btn-primary" onClick={resolve} disabled={!resolution.trim()}><Icon name="check" /> Resolve</button>
                  </div>
                </div></div>
              )}

              <div>
                <div className="section-title" style={{ fontSize: 13 }}><Icon name="chat" size={14} /> Activity ({ticket.comments.length})</div>
                {ticket.comments.length === 0 && <div className="small muted">No comments or work notes yet.</div>}
                {ticket.comments.map((c: any) => (
                  <div key={c.id} className="comment">
                    <Avatar name={c.authorName} size="sm" color={users.find((u) => u.email === c.authorEmail)?.avatarColor} />
                    <div className="grow">
                      <div className="row wrap" style={{ gap: 6 }}>
                        <span className="strong small">{c.authorName}</span>
                        {c.isWorkNote && <Badge tone="amber">Work note</Badge>}
                        <span className="tiny muted">{fmtRelative(c.createdAt)}</span>
                      </div>
                      <div className="comment-body">{c.body}</div>
                    </div>
                  </div>
                ))}
                <div className="mt-8">
                  <textarea className="textarea" style={{ minHeight: 64 }} placeholder={workNote ? 'Internal work note (not visible to requester)…' : 'Public comment to the requester…'} value={comment} onChange={(e) => setComment(e.target.value)} />
                  <div className="row-between mt-8">
                    <label className="checkbox-row small"><input type="checkbox" checked={workNote} onChange={(e) => setWorkNote(e.target.checked)} /> Work note (internal)</label>
                    <button className="btn btn-sm btn-primary" onClick={addComment} disabled={!comment.trim()}><Icon name="send" /> Post</button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </Drawer>
      )}

      {createOpen && (
        <CreateTicketModal
          users={users} groups={groups} email={email}
          onClose={() => setCreateOpen(false)}
          onCreated={(number: string) => { setCreateOpen(false); refresh(); setOpenNumber(number); toast.push(`Created ${number}`, 'success'); }}
        />
      )}
    </div>
  );
}

function CreateTicketModal({ users, groups, email, onClose, onCreated }: any) {
  const [form, setForm] = useState({ type: 'incident', priority: 'P3', shortDescription: '', description: '', category: 'General', requesterEmail: email, assigneeEmail: '', assignmentGroup: '', impact: 'Moderate', urgency: 'Moderate' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    if (!form.shortDescription.trim()) { setErr('Short description is required'); return; }
    setBusy(true); setErr(null);
    try {
      const t = await api('/api/itsm/tickets', { method: 'POST', body: { ...form, assigneeEmail: form.assigneeEmail || null, assignmentGroup: form.assignmentGroup || null } });
      onCreated(t.number);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="New ticket" size="lg" onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create ticket'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field"><label className="field-label">Type</label>
            <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="incident">Incident</option><option value="request">Service request</option><option value="change">Change</option></select>
          </div>
          <div className="field"><label className="field-label">Priority (SLA)</label>
            <select className="select" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              <option value="P1">P1 — Critical (4h SLA)</option><option value="P2">P2 — High (8h SLA)</option><option value="P3">P3 — Moderate (24h SLA)</option><option value="P4">P4 — Low (72h SLA)</option>
            </select>
          </div>
          <div className="field"><label className="field-label">Category</label>
            <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
        </div>
        <div className="field"><label className="field-label">Short description *</label><input className="input" value={form.shortDescription} onChange={(e) => setForm({ ...form, shortDescription: e.target.value })} placeholder="Summarize the issue or request" autoFocus /></div>
        <div className="field"><label className="field-label">Description</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Impact, symptoms, steps to reproduce, business justification…" /></div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Requester</label>
            <select className="select" value={form.requesterEmail} onChange={(e) => setForm({ ...form, requesterEmail: e.target.value })}>{users.map((u: any) => <option key={u.email} value={u.email}>{u.name}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Assignee</label>
            <select className="select" value={form.assigneeEmail} onChange={(e) => setForm({ ...form, assigneeEmail: e.target.value })}><option value="">Unassigned</option>{users.map((u: any) => <option key={u.email} value={u.email}>{u.name}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Assignment group</label>
            <select className="select" value={form.assignmentGroup} onChange={(e) => setForm({ ...form, assignmentGroup: e.target.value })}><option value="">Unassigned</option>{groups.map((g: any) => <option key={g.name} value={g.name}>{g.name}</option>)}</select>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export default function ServiceNowPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <ServiceNowPage />
    </Suspense>
  );
}
