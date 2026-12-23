'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDate, fmtDateShort, fmtRelative, ymd } from '@/lib/format';

const STATUS_TONE: Record<string, 'amber' | 'green' | 'red' | 'gray'> = { pending: 'amber', approved: 'green', rejected: 'red', cancelled: 'gray' };
const TYPE_TONE: Record<string, 'blue' | 'red' | 'purple' | 'gray' | 'teal'> = { PTO: 'blue', Sick: 'red', Parental: 'purple', Unpaid: 'gray', Training: 'teal' };

function businessDays(start: string, end: string): number {
  if (!start || !end) return 0;
  const s = new Date(`${start}T00:00:00Z`), e = new Date(`${end}T00:00:00Z`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;
  let n = 0;
  for (let d = s; d <= e; d = new Date(d.getTime() + 864e5)) { const dow = d.getUTCDay(); if (dow !== 0 && dow !== 6) n++; }
  return n;
}

function WorkdayPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'directory' | 'timeoff' | 'out'>('directory');
  const [employees, setEmployees] = useState<any[]>([]);
  const [timeOff, setTimeOff] = useState<any[]>([]);
  const [whoOut, setWhoOut] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [empFilters, setEmpFilters] = useState({ q: '', department: '', location: '', status: '' });
  const [qInput, setQInput] = useState('');
  const [toScope, setToScope] = useState<'all' | 'mine' | 'approvals'>('all');
  const [toStatus, setToStatus] = useState('');
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const [requestOpen, setRequestOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setEmpFilters((f) => (f.q === qInput ? f : { ...f, q: qInput })), 250);
    return () => clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api(`/api/people/employees${qs(empFilters)}`),
      api('/api/people/time-off?limit=200'),
      api('/api/people/who-is-out'),
    ]).then(([emps, tos, out]) => { setEmployees(emps); setTimeOff(tos); setWhoOut(out); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [empFilters, tick]);

  const loadProfile = useCallback(async (empEmail: string) => {
    setProfileLoading(true);
    try {
      const p = await api(`/api/people/employees/${encodeURIComponent(empEmail)}`);
      setProfile(p);
      setEdit({ jobTitle: p.jobTitle, department: p.department, location: p.location, managerEmail: p.managerEmail || '', phone: p.phone || '', status: p.status, employmentType: p.employmentType });
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setProfileLoading(false); }
  }, [toast]);

  useEffect(() => {
    if (selectedEmail) loadProfile(selectedEmail);
    else { setProfile(null); setEdit(null); }
  }, [selectedEmail, loadProfile, tick]);

  async function saveProfile() {
    if (!profile || !edit) return;
    setBusy(true);
    try {
      await api(`/api/people/employees/${encodeURIComponent(profile.email)}`, { method: 'PATCH', body: { ...edit, managerEmail: edit.managerEmail || null, phone: edit.phone || null } });
      toast.push('Employee record updated', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }

  async function decide(id: number, decision: 'approve' | 'reject') {
    setBusy(true);
    try {
      await api(`/api/people/time-off/${id}/decision`, { method: 'POST', body: { decision, actor: email } });
      toast.push(decision === 'approve' ? 'Request approved' : 'Request rejected', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }

  const departments = useMemo(() => Array.from(new Set(users.map((u) => u.department).filter(Boolean))).sort(), [users]);
  const locations = useMemo(() => Array.from(new Set(users.map((u) => u.location).filter(Boolean))).sort(), [users]);

  const visibleTimeOff = useMemo(() => {
    let list = timeOff;
    if (toScope === 'mine') list = list.filter((t) => t.employeeEmail === email);
    if (toScope === 'approvals') list = list.filter((t) => t.approverEmail === email && t.status === 'pending');
    if (toStatus) list = list.filter((t) => t.status === toStatus);
    return list;
  }, [timeOff, toScope, toStatus, email]);

  const myPending = timeOff.filter((t) => t.approverEmail === email && t.status === 'pending');
  const today = ymd(new Date());

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#d35400', width: 30, height: 30, borderRadius: 8 }}><Icon name="briefcase" size={16} /></span> Workday</div>
          <div className="page-subtitle">People directory and absence management: employee records, org relationships, time-off requests and approvals. Signed in as <b>{email}</b>.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => setRequestOpen(true)}><Icon name="plus" /> Request time off</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="tabs">
        <button className={cn('tab', tab === 'directory' && 'active')} onClick={() => setTab('directory')}><Icon name="users" size={14} /> Directory <span className="count">{employees.length}</span></button>
        <button className={cn('tab', tab === 'timeoff' && 'active')} onClick={() => setTab('timeoff')}>Time off <span className="count">{timeOff.length}</span>{myPending.length > 0 && <Badge tone="amber">{myPending.length} to approve</Badge>}</button>
        <button className={cn('tab', tab === 'out' && 'active')} onClick={() => setTab('out')}>Who&apos;s out <span className="count">{whoOut?.people?.length ?? 0}</span></button>
      </div>

      {tab === 'directory' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 250 }}><Icon name="search" /><input className="input input-sm" placeholder="Search name, title, ID…" value={qInput} onChange={(e) => setQInput(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 160 }} value={empFilters.department} onChange={(e) => setEmpFilters({ ...empFilters, department: e.target.value })}><option value="">All departments</option>{departments.map((d) => <option key={d}>{d}</option>)}</select>
              <select className="select input-sm" style={{ width: 150 }} value={empFilters.location} onChange={(e) => setEmpFilters({ ...empFilters, location: e.target.value })}><option value="">All locations</option>{locations.map((l) => <option key={l}>{l}</option>)}</select>
              <select className="select input-sm" style={{ width: 135 }} value={empFilters.status} onChange={(e) => setEmpFilters({ ...empFilters, status: e.target.value })}><option value="">Any status</option><option value="active">Active</option><option value="on_leave">On leave</option><option value="suspended">Suspended</option></select>
              {(empFilters.q || empFilters.department || empFilters.location || empFilters.status) && <button className="btn btn-sm btn-ghost" onClick={() => { setEmpFilters({ q: '', department: '', location: '', status: '' }); setQInput(''); }}><Icon name="close" /> Clear</button>}
            </div>
          </div></div>
          <div className="card">
            {loading && employees.length === 0 ? <Loading /> : employees.length === 0 ? <EmptyState icon="users" title="No employees match" hint="Try clearing filters." /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Employee</th><th>Department</th><th>Location</th><th>Manager</th><th>Employee ID</th><th>Hire date</th><th>Tenure</th><th>Status</th></tr></thead>
                  <tbody>
                    {employees.map((e) => (
                      <tr key={e.email} className="clickable" onClick={() => setSelectedEmail(e.email)}>
                        <td><div className="row"><Avatar name={e.name} color={e.avatarColor} /><div><div className="cell-main">{e.name}{e.email === email ? ' (you)' : ''}</div><div className="cell-sub">{e.jobTitle} · {e.email}</div></div></div></td>
                        <td className="small">{e.department}</td>
                        <td className="small">{e.location}</td>
                        <td className="small">{e.managerName || <span className="muted">—</span>}</td>
                        <td className="small mono">{e.employeeId || '—'}</td>
                        <td className="small muted nowrap">{fmtDate(e.hireDate)}</td>
                        <td className="small">{e.tenureYears != null ? `${e.tenureYears} yrs` : '—'}</td>
                        <td><Badge tone={e.status === 'active' ? 'green' : e.status === 'on_leave' ? 'amber' : 'red'} dot>{e.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'timeoff' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="seg">
                <button className={toScope === 'all' ? 'active' : ''} onClick={() => setToScope('all')}>All requests</button>
                <button className={toScope === 'approvals' ? 'active' : ''} onClick={() => setToScope('approvals')}>Pending my approval {myPending.length > 0 && `(${myPending.length})`}</button>
                <button className={toScope === 'mine' ? 'active' : ''} onClick={() => setToScope('mine')}>My requests</button>
              </div>
              <select className="select input-sm" style={{ width: 140 }} value={toStatus} onChange={(e) => setToStatus(e.target.value)}><option value="">Any status</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select>
            </div>
          </div></div>
          <div className="card">
            {loading && timeOff.length === 0 ? <Loading /> : visibleTimeOff.length === 0 ? <EmptyState icon="calendar" title="No time-off requests" hint={toScope === 'approvals' ? 'Nothing is waiting for your approval.' : 'Submit a request to get started.'} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Employee</th><th>Type</th><th>Dates</th><th className="num">Days</th><th>Status</th><th>Approver</th><th>Reason</th><th /></tr></thead>
                  <tbody>
                    {visibleTimeOff.map((t) => {
                      const canDecide = t.status === 'pending' && (t.approverEmail === email || users.find((u) => u.email === email)?.department === 'People');
                      return (
                        <tr key={t.id}>
                          <td><div className="row"><Avatar name={t.employeeName} size="sm" color={users.find((u) => u.email === t.employeeEmail)?.avatarColor} /><div><div className="cell-main small">{t.employeeName}</div><div className="cell-sub">{t.employeeDepartment}</div></div></div></td>
                          <td><Badge tone={TYPE_TONE[t.type] || 'gray'}>{t.type}</Badge></td>
                          <td className="small nowrap">{fmtDateShort(t.startDate)} – {fmtDateShort(t.endDate)}</td>
                          <td className="num small">{t.days}</td>
                          <td><Badge tone={STATUS_TONE[t.status] || 'gray'} dot>{t.status}</Badge>{t.decisionNote && <div className="tiny muted" style={{ marginTop: 2, maxWidth: 180 }}>{t.decisionNote}</div>}</td>
                          <td className="small">{t.approverName || '—'}</td>
                          <td className="small muted" style={{ maxWidth: 240 }}>{t.reason || '—'}</td>
                          <td>
                            {canDecide ? (
                              <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                                <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide(t.id, 'approve')}>Approve</button>
                                <button className="btn btn-sm" disabled={busy} onClick={() => decide(t.id, 'reject')}>Reject</button>
                              </div>
                            ) : <span className="tiny muted">requested {fmtRelative(t.createdAt)}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'out' && (
        <div className="card">
          <div className="card-header"><div className="card-title">Out of office · {whoOut ? `${fmtDateShort(whoOut.start)} – ${fmtDateShort(whoOut.end)}` : 'next 14 days'}</div><span className="tiny muted">{whoOut?.people?.length ?? 0} people</span></div>
          <div className="card-body flush">
            {!whoOut ? <Loading /> : whoOut.people.length === 0 ? <EmptyState icon="check" title="Everyone is in this week" hint="No approved time off in the next 14 days." /> : whoOut.people.map((p: any) => (
              <div key={p.id} className="dash-item" style={{ alignItems: 'center' }}>
                <Avatar name={p.employeeName} color={users.find((u) => u.email === p.employeeEmail)?.avatarColor} />
                <div className="grow">
                  <div className="strong">{p.employeeName} <span className="muted" style={{ fontWeight: 400 }}>· {p.employeeDepartment}</span></div>
                  <div className="small muted">{p.reason || 'No reason provided'}</div>
                </div>
                <Badge tone={TYPE_TONE[p.type] || 'gray'}>{p.type}</Badge>
                <div className="small nowrap" style={{ width: 170, textAlign: 'right' }}>
                  {fmtDateShort(p.startDate)} – {fmtDateShort(p.endDate)}
                  {p.startDate <= today && p.endDate >= today && <div><Badge tone="amber">Out today</Badge></div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedEmail && (
        <Drawer
          onClose={() => setSelectedEmail(null)}
          header={profile ? (
            <div className="row grow" style={{ alignItems: 'flex-start' }}>
              <Avatar name={profile.name} color={profile.avatarColor} size="lg" />
              <div className="grow">
                <div style={{ fontSize: 18, fontWeight: 700 }}>{profile.name}</div>
                <div className="small muted">{profile.jobTitle} · {profile.department}</div>
                <div className="row wrap mt-4" style={{ gap: 6 }}>
                  <Badge tone={profile.status === 'active' ? 'green' : profile.status === 'on_leave' ? 'amber' : 'red'} dot>{profile.status}</Badge>
                  <Badge outline>{profile.employeeId}</Badge>
                  <Badge>{profile.employmentType}</Badge>
                </div>
              </div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={profile ? (<><span className="spacer" /><button className="btn" onClick={() => setSelectedEmail(null)}>Close</button></>) : undefined}
        >
          {profileLoading && !profile && <Loading />}
          {profile && edit && (
            <div className="col gap-16">
              <div className="card"><div className="card-body">
                <dl className="kv">
                  <dt>Email</dt><dd>{profile.email}</dd>
                  <dt>Manager</dt><dd>{profile.manager ? `${profile.manager.name} · ${profile.manager.jobTitle}` : '—'}</dd>
                  <dt>Location</dt><dd>{profile.location}</dd>
                  <dt>Phone</dt><dd>{profile.phone || '—'}</dd>
                  <dt>Hired</dt><dd>{fmtDate(profile.hireDate)} · {profile.tenureYears} years</dd>
                  <dt>Timezone</dt><dd>{profile.timezone}</dd>
                  <dt>Direct reports</dt><dd>{profile.directReportsList.length === 0 ? 'None' : profile.directReportsList.map((r: any) => <div key={r.email}>{r.name} <span className="muted small">· {r.jobTitle}</span></div>)}</dd>
                </dl>
              </div></div>

              <div className="card"><div className="card-body">
                <div className="section-title" style={{ fontSize: 13 }}>Edit worker record</div>
                <div className="form-grid">
                  <div className="field-row">
                    <div className="field"><label className="field-label">Job title</label><input className="input" value={edit.jobTitle} onChange={(e) => setEdit({ ...edit, jobTitle: e.target.value })} /></div>
                    <div className="field"><label className="field-label">Department</label><input className="input" list="departments-list" value={edit.department} onChange={(e) => setEdit({ ...edit, department: e.target.value })} /><datalist id="departments-list">{departments.map((d) => <option key={d} value={d} />)}</datalist></div>
                  </div>
                  <div className="field-row">
                    <div className="field"><label className="field-label">Location</label><input className="input" value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })} /></div>
                    <div className="field"><label className="field-label">Manager</label>
                      <select className="select" value={edit.managerEmail} onChange={(e) => setEdit({ ...edit, managerEmail: e.target.value })}><option value="">No manager</option>{users.filter((u) => u.email !== profile.email).map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}</select>
                    </div>
                  </div>
                  <div className="field-row-3">
                    <div className="field"><label className="field-label">Phone</label><input className="input" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></div>
                    <div className="field"><label className="field-label">Employment type</label><select className="select" value={edit.employmentType} onChange={(e) => setEdit({ ...edit, employmentType: e.target.value })}><option>Full-time</option><option>Part-time</option><option>Contractor</option><option>Intern</option></select></div>
                    <div className="field"><label className="field-label">Status</label><select className="select" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="active">Active</option><option value="on_leave">On leave</option><option value="suspended">Suspended</option><option value="terminated">Terminated</option></select></div>
                  </div>
                  <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-primary" onClick={saveProfile} disabled={busy}><Icon name="check" /> {busy ? 'Saving…' : 'Save changes'}</button></div>
                </div>
              </div></div>

              <div>
                <div className="section-title" style={{ fontSize: 13 }}>Recent time off</div>
                {profile.timeOff.length === 0 && <div className="small muted">No time-off history.</div>}
                {profile.timeOff.map((t: any) => (
                  <div key={t.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                    <Badge tone={TYPE_TONE[t.type] || 'gray'}>{t.type}</Badge>
                    <span className="small grow">{fmtDateShort(t.startDate)} – {fmtDateShort(t.endDate)} · {t.days} day{t.days === 1 ? '' : 's'}</span>
                    <Badge tone={STATUS_TONE[t.status] || 'gray'}>{t.status}</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Drawer>
      )}

      {requestOpen && (
        <TimeOffModal
          users={users} email={email}
          onClose={() => setRequestOpen(false)}
          onCreated={() => { setRequestOpen(false); refresh(); setTab('timeoff'); toast.push('Time-off request submitted', 'success'); }}
        />
      )}
    </div>
  );
}

function TimeOffModal({ users, email, onClose, onCreated }: any) {
  const me = users.find((u: any) => u.email === email);
  const [form, setForm] = useState({ employeeEmail: email, type: 'PTO', startDate: '', endDate: '', reason: '', approverEmail: me?.managerEmail || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const days = businessDays(form.startDate, form.endDate);

  async function submit() {
    if (!form.startDate || !form.endDate) { setErr('Start and end dates are required'); return; }
    setBusy(true); setErr(null);
    try {
      await api('/api/people/time-off', { method: 'POST', body: { ...form, approverEmail: form.approverEmail || undefined } });
      onCreated();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Request time off" onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !form.startDate || !form.endDate}>{busy ? 'Submitting…' : 'Submit request'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Employee</label>
            <select className="select" value={form.employeeEmail} onChange={(e) => { const emp = users.find((u: any) => u.email === e.target.value); setForm({ ...form, employeeEmail: e.target.value, approverEmail: emp?.managerEmail || form.approverEmail }); }}>
              {users.map((u: any) => <option key={u.email} value={u.email}>{u.name}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Type</label>
            <select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option>PTO</option><option>Sick</option><option>Parental</option><option>Unpaid</option><option>Training</option></select>
          </div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Start date *</label><input type="date" className="input" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value, endDate: form.endDate && form.endDate < e.target.value ? e.target.value : form.endDate })} /></div>
          <div className="field"><label className="field-label">End date *</label><input type="date" className="input" value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></div>
        </div>
        {days > 0 && <div className="alert alert-info"><Icon name="info" size={15} /><div>This request covers <b>{days} business day{days === 1 ? '' : 's'}</b> (Mon–Fri).</div></div>}
        <div className="field"><label className="field-label">Approver</label>
          <select className="select" value={form.approverEmail} onChange={(e) => setForm({ ...form, approverEmail: e.target.value })}><option value="">No approver</option>{users.filter((u: any) => u.email !== form.employeeEmail).map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}</select>
        </div>
        <div className="field"><label className="field-label">Reason / notes</label><textarea className="textarea" style={{ minHeight: 70 }} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Optional context for your approver" /></div>
      </div>
    </Modal>
  );
}

export default WorkdayPage;
