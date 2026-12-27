'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDate, fmtDateShort, fmtDateTime, fmtRelative, ymd } from '@/lib/format';

const DEVICE_TYPES = [
  { value: 'case_pc', label: 'Case PC', limit: 1 },
  { value: 'laptop', label: 'Laptop', limit: 1 },
  { value: 'monitor', label: 'Monitor', limit: 2 },
  { value: 'thinclient', label: 'ThinClient', limit: 1 },
];
const TYPE_LABEL: Record<string, string> = { case_pc: 'Case PC', laptop: 'Laptop', monitor: 'Monitor', thinclient: 'ThinClient' };
const TICKET_STATUSES = ['created', 'checked', 'approved', 'assigned', 'provisioned', 'closed', 'cancelled'];
const TICKET_TONE: Record<string, any> = { created: 'amber', checked: 'blue', approved: 'purple', assigned: 'teal', provisioned: 'blue', closed: 'green', cancelled: 'gray' };
const TICKET_LABEL: Record<string, string> = {
  created: 'Created', checked: 'Checked', approved: 'Approved', assigned: 'Assigned', provisioned: 'Provisioned', closed: 'Closed', cancelled: 'Cancelled',
};
const ASSET_STATUSES = ['in_stock', 'reserved', 'assigned', 'maintenance', 'retired'];
const ASSET_TONE: Record<string, any> = { in_stock: 'green', reserved: 'amber', assigned: 'blue', maintenance: 'amber', retired: 'gray' };
const ASSET_LABEL: Record<string, string> = { in_stock: 'In stock', reserved: 'Reserved', assigned: 'Assigned', maintenance: 'Maintenance', retired: 'Retired' };
const ACTION_LABEL: Record<string, string> = {
  created: 'Ticket created', check_failed: 'Check failed', checked: 'Stock & quota checked', approved: 'Approved',
  assigned: 'Asset codes assigned', provisioned: 'Provisioned / handed over', closed: 'Ticket closed', cancelled: 'Cancelled', email_sent: 'Email sent',
};
const WORKFLOW = ['created', 'checked', 'approved', 'assigned', 'provisioned', 'closed'];
const STEP_LABEL: Record<string, { label: string; desc: string }> = {
  created: { label: 'Created', desc: 'Provisioning ticket' },
  checked: { label: 'Checked', desc: 'Stock + quota' },
  approved: { label: 'Approved', desc: 'Approver sign-off' },
  assigned: { label: 'Assigned', desc: 'Asset codes → account' },
  provisioned: { label: 'Provisioned', desc: 'Handed over' },
  closed: { label: 'Closed', desc: 'Ticket complete' },
};

function nextAction(status: string): { action: string; label: string } | null {
  if (status === 'created') return { action: 'check', label: 'Check stock & quota' };
  if (status === 'checked') return { action: 'approve', label: 'Approve ticket' };
  if (status === 'approved') return { action: 'assign', label: 'Assign asset codes' };
  if (status === 'assigned') return { action: 'provision', label: 'Provision / hand over' };
  if (status === 'provisioned') return { action: 'close', label: 'Close ticket' };
  return null;
}

function typeTone(type: string): any {
  return type === 'laptop' ? 'blue' : type === 'case_pc' ? 'purple' : type === 'monitor' ? 'teal' : 'amber';
}

export default function DevicesPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'tickets' | 'assets' | 'employees'>('tickets');
  const [summary, setSummary] = useState<any>(null);
  const [tickets, setTickets] = useState<any[]>([]);
  const [assets, setAssets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [tStatus, setTStatus] = useState('');
  const [tQ, setTQ] = useState('');
  const [aType, setAType] = useState('');
  const [aStatus, setAStatus] = useState('');
  const [aQ, setAQ] = useState('');
  const [ticketRef, setTicketRef] = useState<string | number | null>(null);
  const [ticket, setTicket] = useState<any>(null);
  const [ticketBusy, setTicketBusy] = useState<string | null>(null);
  const [assetRef, setAssetRef] = useState<string | number | null>(null);
  const [assetDetail, setAssetDetail] = useState<any>(null);
  const [employeeEmail, setEmployeeEmail] = useState(email || 'alex.chen@acme.com');
  const [profile, setProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [ticketModal, setTicketModal] = useState<any | null>(null);
  const [assetModal, setAssetModal] = useState<any | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => { if (email) setEmployeeEmail((e) => e || email); }, [email]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/devices/summary'),
      api(`/api/devices/tickets${qs({ status: tStatus, q: tQ, limit: 200 })}`),
    ]).then(([s, t]) => { if (!cancelled) { setSummary(s); setTickets(t); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tStatus, tQ, tick]);

  useEffect(() => {
    let cancelled = false;
    setAssetsLoading(true);
    api(`/api/devices/assets${qs({ deviceType: aType, status: aStatus, q: aQ, limit: 500 })}`)
      .then((a) => { if (!cancelled) setAssets(a); })
      .catch((e) => { if (!cancelled) toast.push(e.message, 'error'); })
      .finally(() => { if (!cancelled) setAssetsLoading(false); });
    return () => { cancelled = true; };
  }, [aType, aStatus, aQ, tick, toast]);

  useEffect(() => {
    if (assetRef == null) { setAssetDetail(null); return; }
    let cancelled = false;
    api(`/api/devices/assets/${encodeURIComponent(String(assetRef))}`)
      .then((a) => { if (!cancelled) setAssetDetail(a); })
      .catch((e) => { if (!cancelled) toast.push(e.message, 'error'); });
    return () => { cancelled = true; };
  }, [assetRef, tick, toast]);

  useEffect(() => {
    if (ticketRef == null) { setTicket(null); return; }
    let cancelled = false;
    api(`/api/devices/tickets/${encodeURIComponent(String(ticketRef))}`)
      .then((t) => { if (!cancelled) setTicket(t); })
      .catch((e) => { if (!cancelled) toast.push(e.message, 'error'); });
    return () => { cancelled = true; };
  }, [ticketRef, tick, toast]);

  useEffect(() => {
    if (!employeeEmail) return;
    let cancelled = false;
    setProfileLoading(true);
    api(`/api/devices/employees/${encodeURIComponent(employeeEmail)}/profile`)
      .then((p) => { if (!cancelled) setProfile(p); })
      .catch((e) => { if (!cancelled) { toast.push(e.message, 'error'); setProfile(null); } })
      .finally(() => { if (!cancelled) setProfileLoading(false); });
    return () => { cancelled = true; };
  }, [employeeEmail, tick, toast]);

  async function ticketAction(action: string) {
    if (!ticket) return;
    setTicketBusy(action);
    try {
      const res = await api(`/api/devices/tickets/${encodeURIComponent(ticket.ticketNo)}/${action}`, { method: 'POST', body: { actor: email } });
      setTicket(res);
      const activeCodes = (res.assignedAssets || []).filter((a: any) => a.active).map((a: any) => a.assetCode);
      let msg = `${res.ticketNo}: ${TICKET_LABEL[res.status] || res.status}`;
      if (action === 'check') msg = `${res.ticketNo} passed stock & quota check — awaiting approval`;
      if (action === 'approve') msg = `${res.ticketNo} approved — ready to assign asset codes`;
      if (action === 'assign') msg = `Assigned ${activeCodes.join(', ')} to ${res.employeeName}`;
      if (action === 'provision') msg = `${res.ticketNo} provisioned / handed over (${activeCodes.join(', ')})`;
      if (action === 'close') msg = `${res.ticketNo} closed`;
      toast.push(msg, 'success');
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
      refresh();
    } finally {
      setTicketBusy(null);
    }
  }

  async function cancelTicket(t: any) {
    const reason = window.prompt(`Reason for cancelling ${t.ticketNo}? (optional)`, '');
    if (reason === null) return;
    setTicketBusy('cancel');
    try {
      const res = await api(`/api/devices/tickets/${encodeURIComponent(t.ticketNo)}/cancel`, { method: 'POST', body: { actor: email, reason } });
      setTicket(res);
      toast.push(`${res.ticketNo} cancelled — released assets return to stock`, 'success');
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
      refresh();
    } finally {
      setTicketBusy(null);
    }
  }

  async function retireAsset(asset: any) {
    if (!window.confirm(`Retire asset ${asset.assetCode}? It will no longer be available for provisioning.`)) return;
    try {
      const res = await api(`/api/devices/assets/${encodeURIComponent(asset.assetCode)}/retire`, { method: 'POST', body: { actor: email } });
      setAssetDetail(res);
      toast.push(`Asset ${res.assetCode} retired`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function deleteAsset(asset: any) {
    if (!window.confirm(`Delete asset ${asset.assetCode} permanently? Assets with ticket history can only be retired.`)) return;
    try {
      await api(`/api/devices/assets/${encodeURIComponent(asset.assetCode)}`, { method: 'DELETE' });
      toast.push(`Asset ${asset.assetCode} deleted`, 'success');
      setAssetRef(null);
      setAssetDetail(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const counts = summary?.tickets?.byStatus || {};
  const actionCount = (summary?.tickets?.awaitingApproval ?? 0) + (summary?.tickets?.awaitingHandover ?? 0);
  const canCancel = ticket && ticket.status !== 'closed' && ticket.status !== 'cancelled';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#1f6f8b', width: 30, height: 30, borderRadius: 8 }}><Icon name="monitor" size={16} /></span> IT Devices</div>
          <div className="page-subtitle">Employee device registration, inventory and provisioning workflow on the shared directory: <b>create ticket → check stock &amp; quota → approve → assign asset codes to account → provision/hand over → close ticket</b>. Tickets can be cancelled at any stage; every step sends an <b>email notification</b>. Quotas: <b>Case PC 1</b>, <b>Laptop 1</b>, <b>Monitor 2</b> (plus <b>+1 monitor</b> when a <b>ThinClient</b> is held — max 3 monitors), <b>ThinClient 1</b>.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setAssetModal({ mode: 'create' })}><Icon name="plus" /> Register asset</button>
          <button className="btn btn-primary" onClick={() => setTicketModal({ employeeEmail: tab === 'employees' ? employeeEmail : '' })}><Icon name="plus" /> New ticket</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12"><div className="card-body">
          <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <div className="stat-tile"><div className="v">{summary.assets.total}</div><div className="l">Device assets · {summary.assets.inStock} in stock · {summary.assets.assigned} assigned</div></div>
            <div className="stat-tile"><div className="v">{summary.assets.reserved} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>reserved</span></div><div className="l">{summary.assets.maintenance} maintenance · {summary.assets.retired} retired</div></div>
            <div className="stat-tile"><div className="v">{summary.tickets.active} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/ {summary.tickets.total} tickets</span></div><div className="l">Open provisioning tickets · {counts.closed || 0} closed · {counts.cancelled || 0} cancelled</div></div>
            <div className="stat-tile"><div className="v" style={{ color: actionCount ? 'var(--amber-700)' : undefined }}>{actionCount}</div><div className="l">Need action · {summary.tickets.awaitingApproval} awaiting approval · {summary.tickets.awaitingHandover} awaiting handover</div></div>
            <div className="stat-tile"><div className="v">{summary.employees.withDevices}</div><div className="l">Employees with devices</div></div>
          </div>
        </div></div>
      )}

      <div className="tabs">
        <button className={cn('tab', tab === 'tickets' && 'active')} onClick={() => setTab('tickets')}><Icon name="list" size={14} /> Tickets <span className="count">{tickets.length}</span></button>
        <button className={cn('tab', tab === 'assets' && 'active')} onClick={() => setTab('assets')}><Icon name="box" size={14} /> Inventory <span className="count">{assets.length}</span></button>
        <button className={cn('tab', tab === 'employees' && 'active')} onClick={() => setTab('employees')}><Icon name="users" size={14} /> Employees</button>
      </div>

      {tab === 'tickets' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 250 }}><Icon name="search" /><input className="input input-sm" placeholder="Search ticket, employee, reason…" value={tQ} onChange={(e) => setTQ(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 170 }} value={tStatus} onChange={(e) => setTStatus(e.target.value)}>
                <option value="">Any status</option>{TICKET_STATUSES.map((s) => <option key={s} value={s}>{TICKET_LABEL[s]}</option>)}
              </select>
              {(tStatus || tQ) && <button className="btn btn-sm btn-ghost" onClick={() => { setTStatus(''); setTQ(''); }}><Icon name="close" /> Clear</button>}
              <span className="spacer" />
              <span className="tiny muted">Workflow: Created → Checked → Approved → Assigned → Provisioned → Closed (or Cancelled) · emails sent at every step</span>
              {loading && <span className="spinner" />}
            </div>
          </div></div>
          <div className="card">
            {loading && !summary ? <Loading label="Loading provisioning tickets…" /> : tickets.length === 0 ? <EmptyState icon="monitor" title="No provisioning tickets match" hint="Create a new ticket to provision devices for an employee." action={<button className="btn btn-primary" onClick={() => setTicketModal({ employeeEmail: '' })}><Icon name="plus" /> New ticket</button>} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Ticket</th><th>Employee</th><th>Requested devices</th><th>Requested by</th><th>Status</th><th>Created</th><th>Updated</th></tr></thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id} className="clickable" onClick={() => setTicketRef(t.ticketNo)}>
                        <td><span className="id-chip">{t.ticketNo}</span></td>
                        <td><div className="row" style={{ gap: 8 }}><Avatar name={t.employeeName} size="sm" color={t.employeeAvatarColor} /><div><div className="cell-main">{t.employeeName}</div><div className="cell-sub">{t.employeeJobTitle} · {t.employeeDepartment || '—'}</div></div></div></td>
                        <td><div className="row wrap" style={{ gap: 4 }}>{(t.items || []).map((it: any) => <Badge key={it.id} tone={typeTone(it.deviceType)}>{it.deviceTypeLabel} ×{it.quantity}</Badge>)}</div>{t.reason && <div className="cell-sub truncate" style={{ maxWidth: 240 }}>{t.reason}</div>}</td>
                        <td className="small">{t.requestedByName}</td>
                        <td><Badge tone={TICKET_TONE[t.status]} dot>{TICKET_LABEL[t.status] || t.status}</Badge></td>
                        <td className="small nowrap">{fmtDateShort(t.createdAt)}</td>
                        <td className="small nowrap">{fmtRelative(t.updatedAt || t.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'assets' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 250 }}><Icon name="search" /><input className="input input-sm" placeholder="Search asset code, serial, model, holder…" value={aQ} onChange={(e) => setAQ(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 150 }} value={aType} onChange={(e) => setAType(e.target.value)}>
                <option value="">All types</option>{DEVICE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 160 }} value={aStatus} onChange={(e) => setAStatus(e.target.value)}>
                <option value="">Any status</option>{ASSET_STATUSES.map((s) => <option key={s} value={s}>{ASSET_LABEL[s]}</option>)}
              </select>
              {(aType || aStatus || aQ) && <button className="btn btn-sm btn-ghost" onClick={() => { setAType(''); setAStatus(''); setAQ(''); }}><Icon name="close" /> Clear</button>}
              <span className="spacer" />
              <button className="btn btn-sm btn-primary" onClick={() => setAssetModal({ mode: 'create' })}><Icon name="plus" /> Register asset</button>
              {assetsLoading && <span className="spinner" />}
            </div>
          </div></div>
          <div className="card">
            {assets.length === 0 && !assetsLoading ? <EmptyState icon="box" title="No device assets match" hint="Adjust filters or register a new asset in inventory." /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Asset code</th><th>Type</th><th>Brand / model</th><th>Serial number</th><th>Status</th><th>Holder (account)</th><th>Location</th><th>Warranty until</th></tr></thead>
                  <tbody>
                    {assets.map((a) => (
                      <tr key={a.id} className="clickable" onClick={() => setAssetRef(a.assetCode)}>
                        <td><span className="id-chip">{a.assetCode}</span></td>
                        <td><Badge tone={typeTone(a.deviceType)}>{a.deviceTypeLabel}</Badge></td>
                        <td className="small"><span className="cell-main">{[a.brand, a.model].filter(Boolean).join(' ') || '—'}</span></td>
                        <td className="small mono">{a.serialNumber}</td>
                        <td><Badge tone={ASSET_TONE[a.status]} dot>{ASSET_LABEL[a.status] || a.status}</Badge></td>
                        <td className="small">{a.holderEmail ? <div><div className="strong">{a.holderName}</div><div className="tiny muted">{a.holderEmail}</div></div> : <span className="muted">—</span>}</td>
                        <td className="small">{a.location || '—'}</td>
                        <td className="small nowrap">{a.warrantyUntil ? fmtDateShort(a.warrantyUntil) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'employees' && (
        <div className="col gap-16">
          <div className="card"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <span className="small strong">Employee (shared directory):</span>
              <select className="select input-sm" style={{ width: 380 }} value={employeeEmail} onChange={(e) => setEmployeeEmail(e.target.value)}>
                {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} · {u.department}</option>)}
              </select>
              <button className="btn btn-sm btn-primary" onClick={() => setTicketModal({ employeeEmail })}><Icon name="plus" /> New ticket for {profile?.employee?.name?.split(' ')[0] || 'employee'}</button>
              {profileLoading && <span className="spinner" />}
              <span className="spacer" />
              <span className="tiny muted">Quota applies per employee across assigned + reserved devices and pending ticket requests</span>
            </div>
          </div></div>

          {!profile && profileLoading && <div className="card"><Loading label="Loading employee devices…" /></div>}
          {profile && (
            <>
              <div className="card"><div className="card-body">
                <div className="row wrap" style={{ gap: 14 }}>
                  <Avatar name={profile.employee.name} color={profile.employee.avatarColor} size="lg" />
                  <div className="grow">
                    <div className="strong" style={{ fontSize: 16 }}>{profile.employee.name}</div>
                    <div className="small muted">{profile.employee.jobTitle} · {profile.employee.department} · {profile.employee.location}</div>
                    <div className="tiny muted">{profile.employee.email} · Manager: {profile.employee.managerEmail || '—'}</div>
                  </div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Badge tone={profile.quota.ok ? 'green' : 'red'} dot>{profile.quota.ok ? 'Within device quota' : 'Over quota / pending requests'}</Badge>
                    <Badge tone="blue">{profile.quota.totalHeld} device(s) held</Badge>
                    <Badge tone={profile.quota.totalPending ? 'amber' : 'gray'}>{profile.quota.totalPending} pending request(s)</Badge>
                    {profile.quota.thinClientBonus > 0 && <Badge tone="purple">ThinClient bonus: +{profile.quota.thinClientBonus} monitor</Badge>}
                  </div>
                </div>
              </div></div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="target" size={15} /> Device quota</div><span className="tiny muted">Monitor limit = 2 + 1 when ThinClient is held (max 3)</span></div>
                <div className="card-body">
                  <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                    {profile.quota.devices.map((q: any) => {
                      const pct = Math.min(100, q.limit ? (q.committed / q.limit) * 100 : 0);
                      const over = q.committed > q.limit || !q.withinLimit;
                      const color = over ? 'var(--red-600)' : q.remaining === 0 ? 'var(--amber-700)' : 'var(--green-600)';
                      return (
                        <div key={q.deviceType} className="stat-tile" style={{ borderColor: over ? '#f0b4b4' : undefined }}>
                          <div className="row-between" style={{ gap: 8 }}>
                            <span className="small strong"><Badge tone={typeTone(q.deviceType)}>{q.label}</Badge></span>
                            <Badge tone={q.withinLimit ? 'green' : 'red'} dot>{q.withinLimit ? 'Within limit' : 'Exceeded'}</Badge>
                          </div>
                          <div className="v" style={{ marginTop: 8 }}>{q.committed} <span style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink-500)' }}>/ {q.limit}</span> {q.pending > 0 && <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--amber-700)' }}>+{q.pending} pending</span>}</div>
                          <div style={{ height: 8, background: '#eef1f4', borderRadius: 4, marginTop: 6, overflow: 'hidden' }}>
                            <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 4 }} />
                          </div>
                          <div className="tiny muted" style={{ marginTop: 6 }}>
                            {q.assigned} assigned · {q.reserved} reserved · {q.pending} pending · {q.remaining} slot(s) left
                          </div>
                          {q.deviceType === 'monitor' && <div className="tiny muted" style={{ marginTop: 3 }}>Base 2 + {profile.quota.thinClientBonus > 0 ? '1 ThinClient bonus active' : 'no ThinClient bonus (request a ThinClient for +1)'}</div>}
                          {q.deviceType === 'thinclient' && <div className="tiny muted" style={{ marginTop: 3 }}>Each ThinClient adds +1 monitor allowance</div>}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="monitor" size={15} /> Devices held by {profile.employee.name}</div><span className="tiny muted">{profile.devices.length} assigned/reserved device(s)</span></div>
                <div className="card-body flush">
                  {profile.devices.length === 0 ? <EmptyState icon="monitor" title="No devices held" hint="Create a provisioning ticket to assign devices to this employee." action={<button className="btn btn-primary" onClick={() => setTicketModal({ employeeEmail })}><Icon name="plus" /> New ticket</button>} /> : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th>Asset code</th><th>Type</th><th>Model</th><th>Serial</th><th>Status</th><th>Assigned</th><th>Provisioned</th></tr></thead>
                        <tbody>
                          {profile.devices.map((d: any) => (
                            <tr key={d.id} className="clickable" onClick={() => setAssetRef(d.assetCode)}>
                              <td><span className="id-chip">{d.assetCode}</span></td>
                              <td><Badge tone={typeTone(d.deviceType)}>{d.deviceTypeLabel}</Badge></td>
                              <td className="small">{[d.brand, d.model].filter(Boolean).join(' ') || '—'}</td>
                              <td className="small mono">{d.serialNumber}</td>
                              <td><Badge tone={ASSET_TONE[d.status]} dot>{ASSET_LABEL[d.status] || d.status}</Badge></td>
                              <td className="small nowrap">{d.assignedAt ? fmtDateShort(d.assignedAt) : '—'}</td>
                              <td className="small nowrap">{d.provisionedAt ? fmtDateShort(d.provisionedAt) : <span className="muted">awaiting handover</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="list" size={15} /> Provisioning tickets ({profile.tickets.length})</div></div>
                <div className="card-body flush">
                  {profile.tickets.length === 0 ? <EmptyState icon="list" title="No tickets for this employee" /> : profile.tickets.map((t: any) => (
                    <div key={t.id} className="dash-item clickable" style={{ alignItems: 'center', cursor: 'pointer' }} onClick={() => setTicketRef(t.ticketNo)}>
                      <span className="id-chip">{t.ticketNo}</span>
                      <div className="grow">
                        <div className="strong" style={{ fontSize: 13 }}>{t.itemSummary || '—'}</div>
                        <div className="tiny muted">{t.reason || 'No reason provided'} · requested by {t.requestedByName} · {fmtRelative(t.createdAt)}</div>
                      </div>
                      <Badge tone={TICKET_TONE[t.status]} dot>{TICKET_LABEL[t.status] || t.status}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {summary?.quotaRules && (
            <div className="card">
              <div className="card-header"><div className="card-title"><Icon name="info" size={15} /> Device quota policy</div></div>
              <div className="card-body flush">
                {(summary.quotaRules || []).map((r: any) => (
                  <div key={r.deviceType} className="dash-item" style={{ alignItems: 'center' }}>
                    <Badge tone={typeTone(r.deviceType)}>{r.label}</Badge>
                    <div className="grow"><div className="small strong">Maximum {r.limit}{r.bonus ? ` + ${r.bonus} bonus` : ''} per employee</div><div className="tiny muted">{r.description}</div></div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Ticket drawer ── */}
      {ticketRef != null && (
        <Drawer
          onClose={() => setTicketRef(null)}
          header={ticket ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="id-chip">{ticket.ticketNo}</span>
                <Badge tone={TICKET_TONE[ticket.status]} dot>{TICKET_LABEL[ticket.status] || ticket.status}</Badge>
                <Badge outline>{ticket.itemSummary || '—'}</Badge>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{ticket.employeeName}</div>
              <div className="small muted mt-4">{ticket.employee?.jobTitle} · {ticket.employee?.department} · requested by {ticket.requestedByName} · {fmtDateTime(ticket.createdAt)}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={ticket ? (
            <>
              {canCancel && <button className="btn btn-danger" onClick={() => cancelTicket(ticket)} disabled={!!ticketBusy}><Icon name="ban" /> Cancel ticket</button>}
              <span className="spacer" />
              <button className="btn" onClick={() => setTicketRef(null)}>Close</button>
              {nextAction(ticket.status) && (
                <button className="btn btn-primary" onClick={() => ticketAction(nextAction(ticket.status)!.action)} disabled={!!ticketBusy}>
                  <Icon name="check" /> {ticketBusy === nextAction(ticket.status)!.action ? 'Working…' : nextAction(ticket.status)!.label}
                </button>
              )}
            </>
          ) : undefined}
        >
          {!ticket ? <Loading label="Loading ticket…" /> : (
            <div className="col gap-16">
              {ticket.status === 'cancelled' && (
                <div className="alert alert-warn">
                  <Icon name="ban" size={16} style={{ flex: 'none', marginTop: 1 }} />
                  <div><b>Ticket cancelled</b> by {ticket.cancelledByName || ticket.cancelledBy || '—'}{ticket.cancelledAt ? ` · ${fmtDateTime(ticket.cancelledAt)}` : ''}{ticket.cancelReason ? ` — ${ticket.cancelReason}` : ''}. Any assigned/reserved assets were released back to inventory; the employee received a cancellation email.</div>
                </div>
              )}

              <WorkflowSteps ticket={ticket} />

              {ticket.status === 'closed' && (
                <div className="alert alert-info">
                  <Icon name="check" size={16} style={{ flex: 'none', marginTop: 1 }} />
                  <div><b>Provisioning complete</b> — closed by {ticket.closedByName || ticket.closedBy || '—'}{ticket.closedAt ? ` · ${fmtDateTime(ticket.closedAt)}` : ''}. Devices remain assigned to {ticket.employee?.email}.</div>
                </div>
              )}

              <div className="card"><div className="card-body">
                <dl className="kv" style={{ gridTemplateColumns: '140px 1fr' }}>
                  <dt>Ticket</dt><dd><span className="id-chip">{ticket.ticketNo}</span> <Badge tone={TICKET_TONE[ticket.status]} dot>{TICKET_LABEL[ticket.status]}</Badge></dd>
                  <dt>Employee (account)</dt><dd>{ticket.employee?.name} · {ticket.employee?.email} <span className="muted">({ticket.employee?.jobTitle})</span></dd>
                  <dt>Requested by</dt><dd>{ticket.requestedByName} · {ticket.requestedBy}</dd>
                  <dt>Reason</dt><dd>{ticket.reason || '—'}</dd>
                  <dt>Created</dt><dd>{fmtDateTime(ticket.createdAt)}</dd>
                  {ticket.checkedAt && <><dt>Checked</dt><dd>{fmtDateTime(ticket.checkedAt)} by {ticket.checkedByName || ticket.checkedBy}</dd></>}
                  {ticket.approvedAt && <><dt>Approved</dt><dd>{fmtDateTime(ticket.approvedAt)} by {ticket.approvedByName || ticket.approvedBy}{ticket.approvalNote ? ` — ${ticket.approvalNote}` : ''}</dd></>}
                  {ticket.assignedAt && <><dt>Asset codes assigned</dt><dd>{fmtDateTime(ticket.assignedAt)} by {ticket.assignedByName || ticket.assignedBy}</dd></>}
                  {ticket.provisionedAt && <><dt>Provisioned</dt><dd>{fmtDateTime(ticket.provisionedAt)} by {ticket.provisionedByName || ticket.provisionedBy}</dd></>}
                  {ticket.closedAt && <><dt>Closed</dt><dd>{fmtDateTime(ticket.closedAt)} by {ticket.closedByName || ticket.closedBy}</dd></>}
                  {ticket.cancelledAt && <><dt>Cancelled</dt><dd>{fmtDateTime(ticket.cancelledAt)} by {ticket.cancelledByName || ticket.cancelledBy}{ticket.cancelReason ? ` — ${ticket.cancelReason}` : ''}</dd></>}
                </dl>
              </div></div>

              {ticket.checkResult && (
                <div className="card">
                  <div className="card-header"><div className="card-title"><Icon name="check" size={15} /> Stock &amp; quota check result</div><Badge tone={ticket.checkResult.ok ? 'green' : 'red'} dot>{ticket.checkResult.ok ? 'Passed' : 'Failed'}</Badge></div>
                  <div className="card-body">
                    {(ticket.checkResult.issues || []).length > 0 && <div className="alert alert-warn mb-12"><Icon name="alert" size={15} /><div>{ticket.checkResult.issues.join(' · ')}</div></div>}
                    {(ticket.checkResult.stock || []).length > 0 && (
                      <div className="table-wrap mb-12">
                        <table className="table table-compact">
                          <thead><tr><th>Stock check</th><th className="num">Requested</th><th className="num">In stock</th><th className="num">Held by other tickets</th><th className="num">Available</th><th>Result</th></tr></thead>
                          <tbody>
                            {ticket.checkResult.stock.map((s: any) => (
                              <tr key={s.deviceType}><td><Badge tone={typeTone(s.deviceType)}>{s.label}</Badge></td><td className="num small">{s.requested}</td><td className="num small">{s.inStock}</td><td className="num small">{s.heldByOtherTickets}</td><td className="num small strong">{s.available}</td><td><Badge tone={s.ok ? 'green' : 'red'} dot>{s.ok ? 'OK' : 'Insufficient'}</Badge></td></tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {(ticket.checkResult.quota || []).length > 0 && (
                      <div className="table-wrap">
                        <table className="table table-compact">
                          <thead><tr><th>Quota check</th><th className="num">Assigned</th><th className="num">Reserved</th><th className="num">Pending</th><th className="num">Requested</th><th className="num">Projected / limit</th><th>Result</th></tr></thead>
                          <tbody>
                            {ticket.checkResult.quota.map((q: any) => (
                              <tr key={q.deviceType}><td><Badge tone={typeTone(q.deviceType)}>{q.label}</Badge></td><td className="num small">{q.assigned}</td><td className="num small">{q.reserved}</td><td className="num small">{q.pending}</td><td className="num small">{q.requested}</td><td className="num small strong">{q.projected} / {q.limit}</td><td><Badge tone={q.withinLimit ? 'green' : 'red'} dot>{q.withinLimit ? 'OK' : 'Exceeded'}</Badge></td></tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {(ticket.checkResult.stock || []).length === 0 && (ticket.checkResult.quota || []).length === 0 && <div className="small muted">{ticket.checkResult.note || 'Stock availability and employee device quota verified.'}</div>}
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="box" size={15} /> Requested devices</div><span className="tiny muted">{ticket.itemSummary}</span></div>
                <div className="card-body flush">
                  <div className="table-wrap">
                    <table className="table table-compact">
                      <thead><tr><th>Device type</th><th className="num">Quantity</th><th>Note</th></tr></thead>
                      <tbody>
                        {(ticket.items || []).map((it: any) => (
                          <tr key={it.id}><td><Badge tone={typeTone(it.deviceType)}>{it.deviceTypeLabel}</Badge></td><td className="num small strong">×{it.quantity}</td><td className="small">{it.note || <span className="muted">—</span>}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="monitor" size={15} /> Assigned devices &amp; asset codes</div><span className="tiny muted">{(ticket.assignedAssets || []).filter((a: any) => a.active).length} active / {(ticket.assignedAssets || []).length} total</span></div>
                <div className="card-body flush">
                  {(ticket.assignedAssets || []).length === 0 ? <div className="small muted" style={{ padding: 12 }}>No asset codes assigned yet — this happens at the <b>Assign asset codes</b> step after approval.</div> : (
                    <div className="table-wrap">
                      <table className="table">
                        <thead><tr><th>Asset code</th><th>Type</th><th>Model</th><th>Serial</th><th>Asset status</th><th>Assigned</th><th>Released</th></tr></thead>
                        <tbody>
                          {ticket.assignedAssets.map((a: any) => (
                            <tr key={a.id} className={cn(!a.active && 'muted')}>
                              <td><span className="id-chip">{a.assetCode}</span></td>
                              <td><Badge tone={typeTone(a.deviceType)}>{a.deviceTypeLabel}</Badge></td>
                              <td className="small">{[a.brand, a.model].filter(Boolean).join(' ') || '—'}</td>
                              <td className="small mono">{a.serialNumber}</td>
                              <td><Badge tone={a.active ? ASSET_TONE[a.assetStatus] || 'gray' : 'gray'} dot>{a.active ? ASSET_LABEL[a.assetStatus] || a.assetStatus : 'Released'}</Badge></td>
                              <td className="small nowrap">{fmtDateShort(a.assignedAt)}</td>
                              <td className="small nowrap">{a.releasedAt ? fmtDateShort(a.releasedAt) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="mail" size={15} /> Email notifications ({(ticket.notifications || []).length})</div><span className="tiny muted">sent via the mock Mail system from IT Asset Desk</span></div>
                <div className="card-body flush">
                  {(ticket.notifications || []).length === 0 ? <div className="small muted" style={{ padding: 12 }}>No notification emails recorded for this ticket (historical seed ticket).</div> : ticket.notifications.map((n: any) => (
                    <div key={n.id} className="dash-item" style={{ alignItems: 'flex-start' }}>
                      <span className="service-icon" style={{ background: '#0972d3', width: 28, height: 28, borderRadius: 7 }}><Icon name="mail" size={14} /></span>
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="small strong">{n.subject}</div>
                        <div className="tiny muted">To: {(n.to || []).join(', ')} · {fmtRelative(n.sentAt)}{n.emailId ? ` · email #${n.emailId}` : ''}</div>
                        <details style={{ marginTop: 4 }}>
                          <summary className="tiny" style={{ cursor: 'pointer', color: 'var(--blue-700)' }}>Show email body</summary>
                          <div className="tiny" style={{ whiteSpace: 'pre-wrap', marginTop: 5, color: 'var(--ink-600)', lineHeight: 1.5 }}>{n.body}</div>
                        </details>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="history" size={15} /> Workflow timeline</div><span className="tiny muted">{(ticket.events || []).length} event(s)</span></div>
                <div className="card-body flush">
                  {(ticket.events || []).map((e: any) => (
                    <div key={e.id} className="dash-item" style={{ alignItems: 'flex-start' }}>
                      <Badge tone={e.action === 'cancelled' ? 'gray' : e.action === 'check_failed' ? 'red' : e.action === 'email_sent' ? 'blue' : 'green'} dot>{ACTION_LABEL[e.action] || e.action}</Badge>
                      <div className="grow">
                        <div className="small">{e.note || ACTION_LABEL[e.action] || e.action}</div>
                        <div className="tiny muted">{e.actorName || e.actorEmail || 'system'} · {fmtDateTime(e.createdAt)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Drawer>
      )}

      {/* ── Asset drawer ── */}
      {assetRef != null && (
        <Drawer
          onClose={() => { setAssetRef(null); setAssetDetail(null); }}
          header={assetDetail ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="id-chip">{assetDetail.assetCode}</span>
                <Badge tone={typeTone(assetDetail.deviceType)}>{assetDetail.deviceTypeLabel}</Badge>
                <Badge tone={ASSET_TONE[assetDetail.status]} dot>{ASSET_LABEL[assetDetail.status] || assetDetail.status}</Badge>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{[assetDetail.brand, assetDetail.model].filter(Boolean).join(' ') || assetDetail.deviceTypeLabel}</div>
              <div className="small muted mt-4">Serial {assetDetail.serialNumber}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={assetDetail ? (
            <>
              {(assetDetail.status === 'in_stock' || assetDetail.status === 'maintenance' || assetDetail.status === 'retired') && (
                <button className="btn btn-danger" onClick={() => deleteAsset(assetDetail)}><Icon name="trash" /> Delete</button>
              )}
              <span className="spacer" />
              <button className="btn" onClick={() => { setAssetRef(null); setAssetDetail(null); }}>Close</button>
              {assetDetail.status !== 'retired' && <button className="btn" onClick={() => retireAsset(assetDetail)}><Icon name="ban" /> Retire</button>}
              <button className="btn btn-primary" onClick={() => setAssetModal({ mode: 'edit', asset: assetDetail })}><Icon name="edit" /> Edit asset</button>
            </>
          ) : undefined}
        >
          {!assetDetail ? <Loading label="Loading asset…" /> : (
            <div className="col gap-16">
              <div className="card"><div className="card-body">
                <dl className="kv" style={{ gridTemplateColumns: '140px 1fr' }}>
                  <dt>Asset code</dt><dd><span className="id-chip">{assetDetail.assetCode}</span></dd>
                  <dt>Device type</dt><dd>{assetDetail.deviceTypeLabel}</dd>
                  <dt>Brand / model</dt><dd>{[assetDetail.brand, assetDetail.model].filter(Boolean).join(' ') || '—'}</dd>
                  <dt>Serial number</dt><dd className="mono">{assetDetail.serialNumber}</dd>
                  <dt>Status</dt><dd><Badge tone={ASSET_TONE[assetDetail.status]} dot>{ASSET_LABEL[assetDetail.status] || assetDetail.status}</Badge></dd>
                  <dt>Holder (account)</dt><dd>{assetDetail.holderEmail ? `${assetDetail.holderName} · ${assetDetail.holderEmail}` : '—'}</dd>
                  <dt>Location</dt><dd>{assetDetail.location || '—'}</dd>
                  <dt>Purchase date</dt><dd>{assetDetail.purchaseDate ? fmtDate(assetDetail.purchaseDate) : '—'}</dd>
                  <dt>Warranty until</dt><dd>{assetDetail.warrantyUntil ? fmtDate(assetDetail.warrantyUntil) : '—'}</dd>
                  <dt>Assigned at</dt><dd>{assetDetail.assignedAt ? fmtDateTime(assetDetail.assignedAt) : '—'}</dd>
                  <dt>Provisioned at</dt><dd>{assetDetail.provisionedAt ? fmtDateTime(assetDetail.provisionedAt) : '—'}</dd>
                  {assetDetail.retiredAt && <><dt>Retired at</dt><dd>{fmtDateTime(assetDetail.retiredAt)}</dd></>}
                  <dt>Notes</dt><dd>{assetDetail.notes || '—'}</dd>
                </dl>
              </div></div>

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="history" size={15} /> Provisioning ticket history</div><span className="tiny muted">{(assetDetail.ticketHistory || []).length} record(s)</span></div>
                <div className="card-body flush">
                  {(assetDetail.ticketHistory || []).length === 0 ? <div className="small muted" style={{ padding: 12 }}>This asset has never been assigned through a provisioning ticket.</div> : (
                    <div className="table-wrap">
                      <table className="table table-compact">
                        <thead><tr><th>Ticket</th><th>Employee</th><th>Ticket status</th><th>Assigned</th><th>Released</th></tr></thead>
                        <tbody>
                          {assetDetail.ticketHistory.map((h: any) => (
                            <tr key={h.id} className="clickable" onClick={() => { setAssetRef(null); setAssetDetail(null); setTicketRef(h.ticketNo); }}>
                              <td><span className="id-chip">{h.ticketNo}</span></td>
                              <td className="small">{h.employeeName || h.employeeEmail}</td>
                              <td><Badge tone={TICKET_TONE[h.ticketStatus] || 'gray'} dot>{TICKET_LABEL[h.ticketStatus] || h.ticketStatus}</Badge></td>
                              <td className="small nowrap">{fmtDateShort(h.assignedAt)}</td>
                              <td className="small nowrap">{h.releasedAt ? fmtDateShort(h.releasedAt) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </Drawer>
      )}

      {ticketModal && (
        <NewTicketModal
          users={users} defaultEmployee={ticketModal.employeeEmail} actor={email}
          onClose={() => setTicketModal(null)}
          onSaved={(t: any) => { setTicketModal(null); toast.push(`Ticket ${t.ticketNo} created — notification email sent to ${t.employee?.name}`, 'success'); refresh(); setTicketRef(t.ticketNo); }}
        />
      )}
      {assetModal && (
        <AssetModal
          mode={assetModal.mode} asset={assetModal.asset} actor={email}
          onClose={() => setAssetModal(null)}
          onSaved={(a: any) => { setAssetModal(null); toast.push(assetModal.mode === 'edit' ? `Asset ${a.assetCode} updated` : `Asset ${a.assetCode} registered in inventory`, 'success'); refresh(); }}
        />
      )}
    </div>
  );
}

/* ───────────────────────────── Workflow steps ───────────────────────────── */

function WorkflowSteps({ ticket }: { ticket: any }) {
  const done = new Set<string>((ticket.events || []).map((e: any) => e.action));
  const cancelled = ticket.status === 'cancelled';
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {WORKFLOW.map((step, i) => {
        const isDone = done.has(step);
        const active = ticket.status === step;
        return (
          <div key={step} className="card" style={{ flex: 1, minWidth: 112, borderColor: active ? 'var(--blue-500)' : undefined, background: active ? 'var(--blue-050)' : isDone ? '#f3fbf5' : '#fff', opacity: cancelled && !isDone ? 0.6 : 1 }}>
            <div className="card-body" style={{ padding: '8px 9px' }}>
              <div className="row" style={{ gap: 5 }}>
                <span style={{ width: 18, height: 18, borderRadius: '50%', display: 'inline-grid', placeItems: 'center', fontSize: 10, fontWeight: 700, background: isDone ? 'var(--green-600)' : active ? 'var(--blue-600)' : '#d5dbe2', color: isDone || active ? '#fff' : 'var(--ink-500)' }}>{isDone ? '✓' : i + 1}</span>
                <span className="small strong">{STEP_LABEL[step].label}</span>
              </div>
              <div className="tiny muted" style={{ marginTop: 3 }}>{STEP_LABEL[step].desc}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────────────────────── New ticket modal ───────────────────────────── */

function NewTicketModal({ users, defaultEmployee, actor, onClose, onSaved }: any) {
  const [employeeEmail, setEmployeeEmail] = useState(defaultEmployee || '');
  const [reason, setReason] = useState('');
  const [items, setItems] = useState<any[]>([{ deviceType: 'laptop', quantity: 1, note: '' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const selected = users.find((u: any) => u.email === employeeEmail);

  function updateItem(idx: number, patch: any) {
    setItems((list) => list.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function addItem() {
    setItems((list) => [...list, { deviceType: list.some((i) => i.deviceType === 'monitor') ? 'thinclient' : 'monitor', quantity: 1, note: '' }]);
  }
  function removeItem(idx: number) {
    setItems((list) => list.filter((_, i) => i !== idx));
  }

  async function submit() {
    if (!employeeEmail) { setErr('Select an employee from the shared directory'); return; }
    if (!items.length) { setErr('Add at least one requested device'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api('/api/devices/tickets', {
        method: 'POST',
        body: {
          employeeEmail,
          reason,
          actor,
          items: items.map((it) => ({ deviceType: it.deviceType, quantity: Number(it.quantity) || 1, note: it.note || '' })),
        },
      });
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title="New device provisioning ticket" subtitle="Step 1: create the ticket — the employee receives a confirmation email immediately. Next step is the stock & quota check." size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Creating…' : 'Create ticket'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field">
          <label className="field-label">Employee (shared directory account) *</label>
          <select className="select" value={employeeEmail} onChange={(e) => setEmployeeEmail(e.target.value)}>
            <option value="">Select employee…</option>
            {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} · {u.department}</option>)}
          </select>
          {selected && <div className="field-hint">Employee: <b>{selected.name}</b> · {selected.jobTitle} · {selected.email}. Devices assigned through this ticket are bound to this account.</div>}
        </div>

        <div>
          <div className="row-between mb-8">
            <label className="field-label" style={{ marginBottom: 0 }}>Requested devices *</label>
            <button type="button" className="btn btn-sm" onClick={addItem}><Icon name="plus" /> Add device</button>
          </div>
          {items.map((it, idx) => (
            <div key={idx} className="row mb-8" style={{ gap: 8, alignItems: 'flex-end' }} data-item-row>
              <div className="field" style={{ width: 160 }}>
                {idx === 0 && <label className="field-label">Device type</label>}
                <select className="select" value={it.deviceType} onChange={(e) => updateItem(idx, { deviceType: e.target.value })}>
                  {DEVICE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </select>
              </div>
              <div className="field" style={{ width: 90 }}>
                {idx === 0 && <label className="field-label">Quantity</label>}
                <input type="number" min={1} max={10} className="input" value={it.quantity} onChange={(e) => updateItem(idx, { quantity: e.target.value })} />
              </div>
              <div className="field grow">
                {idx === 0 && <label className="field-label">Note</label>}
                <input className="input" value={it.note} placeholder="e.g. for development / second screen" onChange={(e) => updateItem(idx, { note: e.target.value })} />
              </div>
              <button type="button" className="btn btn-sm btn-icon btn-ghost" title="Remove item" onClick={() => removeItem(idx)} disabled={items.length === 1}><Icon name="trash" style={{ color: 'var(--red-600)' }} /></button>
            </div>
          ))}
        </div>

        <div className="field"><label className="field-label">Reason / business justification</label><textarea className="textarea" style={{ minHeight: 64 }} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. New joiner setup, replacement, second monitor for development…" /></div>

        <div className="alert alert-info" style={{ padding: '8px 10px' }}>
          <Icon name="info" size={15} style={{ flex: 'none', marginTop: 1 }} />
          <div><b>Quota rules checked at the next step:</b> Case PC max 1 · Laptop max 1 · Monitor max 2 (plus +1 monitor when a ThinClient is held, max 3) · ThinClient max 1. A ticket can still be created if stock or quota is insufficient — the check step will report every issue. The ticket can be cancelled at any stage.</div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Asset modal ───────────────────────────── */

function AssetModal({ mode, asset, actor, onClose, onSaved }: any) {
  const [form, setForm] = useState<any>(asset ? {
    assetCode: asset.assetCode, deviceType: asset.deviceType, brand: asset.brand || '', model: asset.model || '',
    serialNumber: asset.serialNumber || '', location: asset.location || '', purchaseDate: asset.purchaseDate ? String(asset.purchaseDate).slice(0, 10) : '',
    warrantyUntil: asset.warrantyUntil ? String(asset.warrantyUntil).slice(0, 10) : '', notes: asset.notes || '',
    status: asset.status === 'reserved' || asset.status === 'assigned' ? asset.status : asset.status,
  } : {
    assetCode: '', deviceType: 'laptop', brand: '', model: '', serialNumber: '', location: 'Singapore HQ — IT Store',
    purchaseDate: '', warrantyUntil: '', notes: '', status: 'in_stock',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lockedStatus = asset && (asset.status === 'reserved' || asset.status === 'assigned');

  async function submit() {
    if (!form.serialNumber.trim()) { setErr('Serial number is required'); return; }
    setBusy(true); setErr(null);
    try {
      const body: any = {
        deviceType: form.deviceType, brand: form.brand, model: form.model, serialNumber: form.serialNumber,
        location: form.location, purchaseDate: form.purchaseDate || null, warrantyUntil: form.warrantyUntil || null,
        notes: form.notes, actor,
      };
      let res;
      if (mode === 'edit') {
        if (!lockedStatus) body.status = form.status;
        res = await api(`/api/devices/assets/${encodeURIComponent(asset.assetCode)}`, { method: 'PATCH', body });
      } else {
        body.assetCode = form.assetCode || undefined;
        body.status = form.status;
        res = await api('/api/devices/assets', { method: 'POST', body });
      }
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title={mode === 'edit' ? `Edit asset — ${asset.assetCode}` : 'Register device asset'} size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Register asset'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field">
            <label className="field-label">Asset code {mode === 'create' ? '(optional — auto if blank)' : ''}</label>
            <input className="input mono" value={form.assetCode} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, assetCode: e.target.value.toUpperCase() })} placeholder="ACME-LT-0042" />
          </div>
          <div className="field">
            <label className="field-label">Device type *</label>
            <select className="select" value={form.deviceType} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, deviceType: e.target.value })}>
              {DEVICE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="field-label">Status</label>
            <select className="select" value={form.status} disabled={!!lockedStatus} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {mode === 'create' ? <><option value="in_stock">In stock</option><option value="maintenance">Maintenance</option></> : lockedStatus ? <option value={form.status}>{ASSET_LABEL[form.status] || form.status} (managed by ticket)</option> : ASSET_STATUSES.map((s) => <option key={s} value={s}>{ASSET_LABEL[s]}</option>)}
            </select>
            {lockedStatus && <div className="field-hint">Held by a provisioning ticket — status is managed by the workflow.</div>}
          </div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Brand</label><input className="input" value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Dell, Lenovo, HP…" /></div>
          <div className="field"><label className="field-label">Model</label><input className="input" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Latitude 5440" /></div>
          <div className="field"><label className="field-label">Serial number *</label><input className="input mono" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="Unique serial number" /></div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Location</label><input className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Store / office" /></div>
          <div className="field"><label className="field-label">Purchase date</label><input type="date" className="input" value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} /></div>
          <div className="field"><label className="field-label">Warranty until</label><input type="date" className="input" value={form.warrantyUntil} onChange={(e) => setForm({ ...form, warrantyUntil: e.target.value })} /></div>
        </div>
        <div className="field"><label className="field-label">Notes</label><textarea className="textarea" style={{ minHeight: 60 }} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Condition, accessories, asset notes…" /></div>
        {mode === 'create' && <div className="field-hint">Asset code auto-generation: Case PC → <span className="mono">ACME-PC-####</span>, Laptop → <span className="mono">ACME-LT-####</span>, Monitor → <span className="mono">ACME-MN-####</span>, ThinClient → <span className="mono">ACME-TC-####</span>. New assets start in stock or maintenance.</div>}
      </div>
    </Modal>
  );
}
