'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDate, fmtDateShort, fmtMoney, fmtMoneyExact, fmtRelative } from '@/lib/format';

const STAGES = ['Prospecting', 'Qualification', 'Needs Analysis', 'Value Proposition', 'Id. Decision Makers', 'Perception Analysis', 'Proposal/Price Quote', 'Negotiation/Review', 'Closed Won', 'Closed Lost'];
const OPEN_STAGES = STAGES.filter((s) => !s.startsWith('Closed'));
const STAGE_TONE: Record<string, 'gray' | 'blue' | 'purple' | 'amber' | 'green' | 'red' | 'teal'> = {
  Prospecting: 'gray', Qualification: 'gray', 'Needs Analysis': 'blue', 'Value Proposition': 'blue', 'Id. Decision Makers': 'purple', 'Perception Analysis': 'purple',
  'Proposal/Price Quote': 'amber', 'Negotiation/Review': 'amber', 'Closed Won': 'green', 'Closed Lost': 'red',
};
const LEAD_TONE: Record<string, 'gray' | 'blue' | 'green' | 'red' | 'teal'> = { New: 'blue', Contacted: 'amber' as any, Qualified: 'green', Unqualified: 'red', Converted: 'teal' };
const RATING_TONE: Record<string, 'red' | 'amber' | 'gray'> = { Hot: 'red', Warm: 'amber', Cold: 'gray' };

function SalesforcePage() {
  const { email, users } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'pipeline' | 'accounts' | 'leads' | 'activities'>('pipeline');
  const [summary, setSummary] = useState<any>(null);
  const [opps, setOpps] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [leads, setLeads] = useState<any[]>([]);
  const [activities, setActivities] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [oppFilter, setOppFilter] = useState({ stage: '', owner: '', q: '' });
  const [leadFilter, setLeadFilter] = useState({ status: '', q: '' });
  const [selectedOpp, setSelectedOpp] = useState<number | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<number | null>(null);
  const [selectedLead, setSelectedLead] = useState<number | null>(null);
  const [modal, setModal] = useState<null | 'opp' | 'account' | 'lead' | 'contact' | 'activity'>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api('/api/crm/summary'),
      api(`/api/crm/opportunities${qs({ limit: 200 })}`),
      api('/api/crm/accounts?limit=200'),
      api('/api/crm/leads?limit=200'),
      api('/api/crm/activities?limit=200'),
    ]).then(([s, o, a, l, act]) => { setSummary(s); setOpps(o); setAccounts(a); setLeads(l); setActivities(act); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [tick]);

  const filteredOpps = useMemo(() => opps.filter((o) => (!oppFilter.stage || o.stage === oppFilter.stage) && (!oppFilter.owner || o.ownerEmail === oppFilter.owner) && (!oppFilter.q || `${o.name} ${o.accountName || ''}`.toLowerCase().includes(oppFilter.q.toLowerCase()))), [opps, oppFilter]);
  const filteredLeads = useMemo(() => leads.filter((l) => (!leadFilter.status || l.status === leadFilter.status) && (!leadFilter.q || `${l.name} ${l.company || ''} ${l.email || ''}`.toLowerCase().includes(leadFilter.q.toLowerCase()))), [leads, leadFilter]);
  const maxStageAmount = Math.max(1, ...(summary?.byStage || []).map((s: any) => s.totalAmount));

  async function moveStage(o: any, stage: string) {
    try {
      await api(`/api/crm/opportunities/${o.id}`, { method: 'PATCH', body: { stage } });
      toast.push(`${o.name} moved to ${stage}`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function setLeadStatus(l: any, status: string) {
    try {
      await api(`/api/crm/leads/${l.id}`, { method: 'PATCH', body: { status } });
      toast.push(`Lead marked ${status}`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function toggleActivity(a: any) {
    try {
      await api(`/api/crm/activities/${a.id}`, { method: 'PATCH', body: { status: a.status === 'Open' ? 'Completed' : 'Open' } });
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#0b8bd6', width: 30, height: 30, borderRadius: 8 }}><Icon name="dollar" size={16} /></span> Salesforce</div>
          <div className="page-subtitle">CRM pipeline: accounts, contacts, leads, opportunities with stage-weighted forecasting, and activities. Signed in as <b>{email}</b>.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setModal('lead')}><Icon name="plus" /> New lead</button>
          <button className="btn btn-primary" onClick={() => setModal('opp')}><Icon name="plus" /> New opportunity</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12"><div className="card-body">
          <div className="stat-tiles">
            <div className="stat-tile"><div className="v">{fmtMoney(summary.openPipeline.totalAmount)}</div><div className="l">Open pipeline ({summary.openPipeline.count} deals)</div></div>
            <div className="stat-tile"><div className="v">{fmtMoney(summary.openPipeline.weightedAmount)}</div><div className="l">Weighted forecast</div></div>
            <div className="stat-tile"><div className="v" style={{ color: 'var(--green-600)' }}>{fmtMoney(summary.closedWon.thisQuarterAmount)}</div><div className="l">Closed won this quarter ({summary.closedWon.thisQuarterCount})</div></div>
            <div className="stat-tile"><div className="v">{summary.openActivities}</div><div className="l">Open activities</div></div>
          </div>
        </div></div>
      )}

      <div className="tabs">
        <button className={cn('tab', tab === 'pipeline' && 'active')} onClick={() => setTab('pipeline')}><Icon name="dollar" size={14} /> Pipeline <span className="count">{opps.length}</span></button>
        <button className={cn('tab', tab === 'accounts' && 'active')} onClick={() => setTab('accounts')}><Icon name="briefcase" size={14} /> Accounts <span className="count">{accounts.length}</span></button>
        <button className={cn('tab', tab === 'leads' && 'active')} onClick={() => setTab('leads')}><Icon name="user" size={14} /> Leads <span className="count">{leads.length}</span></button>
        <button className={cn('tab', tab === 'activities' && 'active')} onClick={() => setTab('activities')}><Icon name="check" size={14} /> Activities <span className="count">{activities.length}</span></button>
      </div>

      {loading && !summary ? <Loading /> : (
        <>
          {tab === 'pipeline' && summary && (
            <>
              <div className="card mb-12">
                <div className="card-header"><div className="card-title">Stage funnel</div><span className="tiny muted">Total vs weighted value by stage</span></div>
                <div className="card-body" style={{ padding: '10px 16px' }}>
                  {summary.byStage.map((s: any) => (
                    <div key={s.stage} className="row" style={{ padding: '3px 0', gap: 10 }}>
                      <span className="small truncate" style={{ width: 160, color: 'var(--ink-600)' }}>{s.stage}</span>
                      <div className="grow" style={{ background: '#eef1f5', borderRadius: 4, height: 16, position: 'relative', overflow: 'hidden' }}>
                        <div style={{ width: `${(s.totalAmount / maxStageAmount) * 100}%`, height: '100%', background: s.stage === 'Closed Won' ? '#2ea043' : s.stage === 'Closed Lost' ? '#d9534f' : '#0972d3', borderRadius: 4, opacity: 0.9 }} />
                        <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: `${(s.weightedAmount / maxStageAmount) * 100}%`, background: 'repeating-linear-gradient(45deg, rgba(255,255,255,.35) 0 4px, transparent 4px 8px)' }} />
                      </div>
                      <span className="small strong nowrap" style={{ width: 86, textAlign: 'right' }}>{fmtMoney(s.totalAmount)}</span>
                      <span className="tiny muted nowrap" style={{ width: 120, textAlign: 'right' }}>{s.count} deal{s.count === 1 ? '' : 's'} · wtd {fmtMoney(s.weightedAmount)}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
                <div className="toolbar">
                  <div className="search-box" style={{ width: 230 }}><Icon name="search" /><input className="input input-sm" placeholder="Search opportunities…" value={oppFilter.q} onChange={(e) => setOppFilter({ ...oppFilter, q: e.target.value })} /></div>
                  <select className="select input-sm" style={{ width: 190 }} value={oppFilter.stage} onChange={(e) => setOppFilter({ ...oppFilter, stage: e.target.value })}><option value="">All stages</option>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
                  <select className="select input-sm" style={{ width: 170 }} value={oppFilter.owner} onChange={(e) => setOppFilter({ ...oppFilter, owner: e.target.value })}><option value="">All owners</option>{users.filter((u) => ['Sales', 'Executive'].includes(u.department)).map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}</select>
                  {(oppFilter.stage || oppFilter.owner || oppFilter.q) && <button className="btn btn-sm btn-ghost" onClick={() => setOppFilter({ stage: '', owner: '', q: '' })}><Icon name="close" /> Clear</button>}
                </div>
              </div></div>

              <div className="card">
                {filteredOpps.length === 0 ? <EmptyState icon="dollar" title="No opportunities match" hint="Adjust filters or create a new opportunity." /> : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Opportunity</th><th>Stage</th><th className="num">Amount</th><th className="num">Prob.</th><th className="num">Weighted</th><th>Close date</th><th>Owner</th></tr></thead>
                      <tbody>
                        {filteredOpps.map((o) => (
                          <tr key={o.id} className="clickable" onClick={() => setSelectedOpp(o.id)}>
                            <td><div className="cell-main">{o.name}</div><div className="cell-sub">{o.accountName || 'No account'}{o.nextStep ? ` · ${o.nextStep}` : ''}</div></td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <select className="select input-sm" style={{ width: 170, borderColor: 'transparent', background: 'transparent', fontWeight: 600 }} value={o.stage} onChange={(e) => moveStage(o, e.target.value)} title="Change stage">
                                {STAGES.map((s) => <option key={s}>{s}</option>)}
                              </select>
                            </td>
                            <td className="num strong">{fmtMoneyExact(o.amount)}</td>
                            <td className="num">{o.probability}%</td>
                            <td className="num muted">{fmtMoneyExact(o.weightedAmount)}</td>
                            <td className="small nowrap">{fmtDateShort(o.closeDate)}{o.closeDate && o.closeDate < new Date().toISOString().slice(0, 10) && !o.stage.startsWith('Closed') && <span style={{ color: 'var(--red-600)', fontWeight: 700 }}> · overdue</span>}</td>
                            <td className="small">{o.ownerName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'accounts' && (
            <>
              <div className="row-between mb-12">
                <span className="small muted">{accounts.length} accounts · {fmtMoney(accounts.reduce((s, a) => s + Number(a.openPipeline || 0), 0))} open pipeline</span>
                <button className="btn btn-sm btn-primary" onClick={() => setModal('account')}><Icon name="plus" /> New account</button>
              </div>
              <div className="card">
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Account</th><th>Industry</th><th className="num">Employees</th><th className="num">Annual revenue</th><th>Owner</th><th className="num">Contacts</th><th className="num">Open pipeline</th><th>Type</th></tr></thead>
                    <tbody>
                      {accounts.map((a) => (
                        <tr key={a.id} className="clickable" onClick={() => setSelectedAccount(a.id)}>
                          <td><div className="cell-main">{a.name}</div><div className="cell-sub">{a.billingCountry} · {a.website?.replace(/^https?:\/\//, '')}</div></td>
                          <td className="small">{a.industry}</td>
                          <td className="num small">{a.employees?.toLocaleString()}</td>
                          <td className="num small">{fmtMoney(a.annualRevenue)}</td>
                          <td className="small">{a.ownerName}</td>
                          <td className="num small">{a.contactCount}</td>
                          <td className="num strong">{fmtMoney(a.openPipeline)}</td>
                          <td><Badge tone={a.type === 'Customer' ? 'green' : 'blue'}>{a.type}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'leads' && (
            <>
              <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
                <div className="toolbar">
                  <div className="search-box" style={{ width: 240 }}><Icon name="search" /><input className="input input-sm" placeholder="Search leads…" value={leadFilter.q} onChange={(e) => setLeadFilter({ ...leadFilter, q: e.target.value })} /></div>
                  <select className="select input-sm" style={{ width: 150 }} value={leadFilter.status} onChange={(e) => setLeadFilter({ ...leadFilter, status: e.target.value })}><option value="">Any status</option>{['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'].map((s) => <option key={s}>{s}</option>)}</select>
                  {summary && <div className="row wrap" style={{ gap: 5 }}>{Object.entries(summary.leadsByStatus).map(([k, v]) => <Badge key={k} tone={LEAD_TONE[k] || 'gray'}>{k}: {v as number}</Badge>)}</div>}
                </div>
              </div></div>
              <div className="card">
                {filteredLeads.length === 0 ? <EmptyState icon="user" title="No leads match" hint="Adjust filters or create a new lead." /> : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Lead</th><th>Company</th><th>Source</th><th>Status</th><th>Rating</th><th>Owner</th><th>Updated</th></tr></thead>
                      <tbody>
                        {filteredLeads.map((l) => (
                          <tr key={l.id} className="clickable" onClick={() => setSelectedLead(l.id)}>
                            <td><div className="cell-main">{l.name}</div><div className="cell-sub">{l.title} · {l.email}</div></td>
                            <td className="small">{l.company}</td>
                            <td className="small muted">{l.source}</td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <select className="select input-sm" style={{ width: 130, borderColor: 'transparent', background: 'transparent', fontWeight: 600 }} value={l.status} onChange={(e) => setLeadStatus(l, e.target.value)}>
                                {['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'].map((s) => <option key={s}>{s}</option>)}
                              </select>
                            </td>
                            <td>{l.rating ? <Badge tone={RATING_TONE[l.rating] || 'gray'}>{l.rating}</Badge> : <span className="muted">—</span>}</td>
                            <td className="small">{l.ownerName}</td>
                            <td className="small muted nowrap">{fmtRelative(l.updatedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'activities' && (
            <>
              <div className="row-between mb-12">
                <span className="small muted">{activities.filter((a) => a.status === 'Open').length} open · {activities.filter((a) => a.status === 'Completed').length} completed</span>
                <button className="btn btn-sm btn-primary" onClick={() => setModal('activity')}><Icon name="plus" /> New activity</button>
              </div>
              <div className="card">
                <div className="card-body flush">
                  {activities.length === 0 && <EmptyState icon="check" title="No activities yet" />}
                  {activities.map((a) => {
                    const overdue = a.status === 'Open' && a.dueDate && a.dueDate < new Date().toISOString().slice(0, 10);
                    return (
                      <div key={a.id} className="dash-item" style={{ alignItems: 'center', opacity: a.status === 'Completed' ? 0.65 : 1 }}>
                        <input type="checkbox" checked={a.status === 'Completed'} onChange={() => toggleActivity(a)} style={{ width: 16, height: 16, accentColor: 'var(--blue-600)', cursor: 'pointer' }} title="Mark complete" />
                        <div className="grow">
                          <div className="strong" style={{ textDecoration: a.status === 'Completed' ? 'line-through' : undefined }}>{a.subject}</div>
                          <div className="small muted">{a.type} · {a.relatedToType ? `${a.relatedToType} #${a.relatedToId}` : 'No related record'} · owner {a.ownerName}{a.notes ? ` · ${a.notes}` : ''}</div>
                        </div>
                        {a.dueDate && <Badge tone={overdue ? 'red' : a.status === 'Completed' ? 'gray' : 'blue'}>{overdue ? 'Overdue ' : 'Due '}{fmtDateShort(a.dueDate)}</Badge>}
                        <Badge tone={a.status === 'Completed' ? 'green' : 'amber'} dot>{a.status}</Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {selectedOpp != null && <OpportunityDrawer id={selectedOpp} users={users} onClose={() => setSelectedOpp(null)} onChanged={refresh} />}
      {selectedAccount != null && <AccountDrawer id={selectedAccount} users={users} onClose={() => setSelectedAccount(null)} onNewContact={() => setModal('contact')} />}
      {selectedLead != null && <LeadDrawer id={selectedLead} users={users} onClose={() => setSelectedLead(null)} onChanged={refresh} />}

      {modal && (
        <CrmModal
          type={modal} users={users} accounts={accounts} email={email}
          defaultAccountId={selectedAccount ?? undefined}
          onClose={() => setModal(null)}
          onCreated={(kind: string, id: number) => {
            setModal(null); refresh();
            if (kind === 'opp') { setTab('pipeline'); setSelectedOpp(id); }
            if (kind === 'account') { setTab('accounts'); setSelectedAccount(id); }
            if (kind === 'lead') { setTab('leads'); setSelectedLead(id); }
            if (kind === 'activity') setTab('activities');
          }}
        />
      )}
    </div>
  );
}

function OpportunityDrawer({ id, users, onClose, onChanged }: any) {
  const toast = useToast();
  const [opp, setOpp] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/api/crm/opportunities${qs({ limit: 200 })}`).then((list) => {
      const found = list.find((o: any) => o.id === id);
      if (found) { setOpp(found); setForm({ stage: found.stage, amount: found.amount, probability: found.probability, closeDate: found.closeDate || '', nextStep: found.nextStep || '', name: found.name }); }
    }).catch((e) => toast.push(e.message, 'error'));
  }, [id, toast]);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/crm/opportunities/${id}`, { method: 'PATCH', body: { ...form, amount: Number(form.amount), probability: Number(form.probability), closeDate: form.closeDate || null } });
      toast.push('Opportunity updated', 'success'); onChanged(); onClose();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <Drawer onClose={onClose} header={opp ? (<div><div className="tiny muted">Opportunity #{opp.id}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{opp.name}</div><div className="small muted">{opp.accountName} · Owner {opp.ownerName}</div></div>) : <div className="strong">Loading…</div>}
      footer={form ? (<><button className="btn btn-danger" onClick={() => setForm({ ...form, stage: 'Closed Lost' })}>Mark Closed Lost</button><span className="spacer" /><button className="btn" onClick={onClose}>Close</button><button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></>) : undefined}>
      {!opp || !form ? <Loading /> : (
        <div className="col gap-16">
          <div className="card"><div className="card-body">
            <div className="stat-tiles" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
              <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{fmtMoneyExact(opp.amount)}</div><div className="l">Amount</div></div>
              <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{opp.probability}%</div><div className="l">Probability</div></div>
              <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{fmtMoneyExact(opp.weightedAmount)}</div><div className="l">Weighted</div></div>
            </div>
          </div></div>
          <div className="card"><div className="card-body"><div className="form-grid">
            <div className="field"><label className="field-label">Name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="field-row">
              <div className="field"><label className="field-label">Stage</label><select className="select" value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select></div>
              <div className="field"><label className="field-label">Close date</label><input type="date" className="input" value={form.closeDate} onChange={(e) => setForm({ ...form, closeDate: e.target.value })} /></div>
            </div>
            <div className="field-row">
              <div className="field"><label className="field-label">Amount (USD)</label><input type="number" className="input" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
              <div className="field"><label className="field-label">Probability (%)</label><input type="number" min={0} max={100} className="input" value={form.probability} onChange={(e) => setForm({ ...form, probability: e.target.value })} /></div>
            </div>
            <div className="field"><label className="field-label">Next step</label><input className="input" value={form.nextStep} onChange={(e) => setForm({ ...form, nextStep: e.target.value })} /></div>
            <div className="field-hint">Changing the stage via MCP updates probability automatically; here you can override it explicitly.</div>
          </div></div></div>
          <div className="row"><button className="btn btn-primary grow" onClick={() => setForm({ ...form, stage: 'Closed Won', probability: 100 })}><Icon name="check" /> Mark Closed Won</button></div>
          <dl className="kv"><dt>Lead source</dt><dd>{opp.leadSource || '—'}</dd><dt>Created</dt><dd>{fmtDate(opp.createdAt)}</dd><dt>Updated</dt><dd>{fmtRelative(opp.updatedAt)}</dd></dl>
        </div>
      )}
    </Drawer>
  );
}

function AccountDrawer({ id, users, onClose, onNewContact }: any) {
  const toast = useToast();
  const [acc, setAcc] = useState<any>(null);
  useEffect(() => {
    api(`/api/crm/accounts/${id}`).then(setAcc).catch((e) => toast.push(e.message, 'error'));
  }, [id, toast]);
  return (
    <Drawer onClose={onClose} header={acc ? (<div><div className="tiny muted">Account #{acc.id}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{acc.name}</div><div className="small muted">{acc.industry} · {acc.billingCountry} · Owner {acc.ownerName}</div></div>) : <div className="strong">Loading…</div>}
      footer={acc ? (<><button className="btn" onClick={onNewContact}><Icon name="plus" /> New contact</button><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></>) : undefined}>
      {!acc ? <Loading /> : (
        <div className="col gap-16">
          <div className="stat-tiles" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{fmtMoney(acc.annualRevenue)}</div><div className="l">Annual revenue</div></div>
            <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{acc.employees?.toLocaleString()}</div><div className="l">Employees</div></div>
            <div className="stat-tile"><div className="v" style={{ fontSize: 17 }}>{fmtMoney(acc.openPipeline)}</div><div className="l">Open pipeline</div></div>
          </div>
          <div>
            <div className="section-title" style={{ fontSize: 13 }}>Contacts ({acc.contacts.length})</div>
            <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
              {acc.contacts.length === 0 && <div className="small muted" style={{ padding: '8px 0' }}>No contacts yet.</div>}
              {acc.contacts.map((c: any) => (
                <div key={c.id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line-100)' }}>
                  <Avatar name={c.name} size="sm" color="#0b8bd6" />
                  <div className="grow"><div className="strong small">{c.name}</div><div className="tiny muted">{c.title} · {c.email} · {c.phone}</div></div>
                </div>
              ))}
            </div></div>
          </div>
          <div>
            <div className="section-title" style={{ fontSize: 13 }}>Opportunities ({acc.opportunities.length})</div>
            <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
              {acc.opportunities.map((o: any) => (
                <div key={o.id} className="row" style={{ padding: '8px 0', borderBottom: '1px solid var(--line-100)' }}>
                  <div className="grow"><div className="strong small">{o.name}</div><div className="tiny muted">Close {fmtDateShort(o.closeDate)} · {o.probability}% · {o.ownerName}</div></div>
                  <div style={{ textAlign: 'right' }}><div className="strong small">{fmtMoneyExact(o.amount)}</div><Badge tone={STAGE_TONE[o.stage] || 'gray'}>{o.stage}</Badge></div>
                </div>
              ))}
            </div></div>
          </div>
          <dl className="kv"><dt>Website</dt><dd>{acc.website || '—'}</dd><dt>Phone</dt><dd>{acc.phone || '—'}</dd><dt>Type</dt><dd>{acc.type}</dd><dt>Created</dt><dd>{fmtDate(acc.createdAt)}</dd></dl>
        </div>
      )}
    </Drawer>
  );
}

function LeadDrawer({ id, users, onClose, onChanged }: any) {
  const toast = useToast();
  const [lead, setLead] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/api/crm/leads${qs({ limit: 200 })}`).then((list) => {
      const found = list.find((l: any) => l.id === id);
      if (found) { setLead(found); setForm({ status: found.status, rating: found.rating || '', ownerEmail: found.ownerEmail || '', notes: found.notes || '' }); }
    }).catch((e) => toast.push(e.message, 'error'));
  }, [id, toast]);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/crm/leads/${id}`, { method: 'PATCH', body: form });
      toast.push('Lead updated', 'success'); onChanged(); onClose();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }
  return (
    <Drawer onClose={onClose} width="sm" header={lead ? (<div><div className="tiny muted">Lead #{lead.id}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{lead.name}</div><div className="small muted">{lead.title} · {lead.company}</div></div>) : <div className="strong">Loading…</div>}
      footer={form ? (<><span className="spacer" /><button className="btn" onClick={onClose}>Close</button><button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>) : undefined}>
      {!lead || !form ? <Loading /> : (
        <div className="col gap-16">
          <dl className="kv"><dt>Email</dt><dd>{lead.email || '—'}</dd><dt>Phone</dt><dd>{lead.phone || '—'}</dd><dt>Source</dt><dd>{lead.source || '—'}</dd><dt>Created</dt><dd>{fmtDate(lead.createdAt)}</dd></dl>
          <div className="card"><div className="card-body"><div className="form-grid">
            <div className="field-row">
              <div className="field"><label className="field-label">Status</label><select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{['New', 'Contacted', 'Qualified', 'Unqualified', 'Converted'].map((s) => <option key={s}>{s}</option>)}</select></div>
              <div className="field"><label className="field-label">Rating</label><select className="select" value={form.rating} onChange={(e) => setForm({ ...form, rating: e.target.value })}><option value="">—</option><option>Hot</option><option>Warm</option><option>Cold</option></select></div>
            </div>
            <div className="field"><label className="field-label">Owner</label><select className="select" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })}>{users.filter((u: any) => ['Sales', 'Executive'].includes(u.department)).map((u: any) => <option key={u.email} value={u.email}>{u.name}</option>)}</select></div>
            <div className="field"><label className="field-label">Notes</label><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div></div></div>
        </div>
      )}
    </Drawer>
  );
}

function CrmModal({ type, users, accounts, email, defaultAccountId, onClose, onCreated }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>({
    name: '', industry: 'Technology', website: '', employees: '', annualRevenue: '', type: 'Customer', billingCountry: 'United States', phone: '',
    company: '', title: '', leadEmail: '', source: 'Web', status: 'New', rating: 'Warm', notes: '',
    accountId: defaultAccountId || '', stage: 'Prospecting', amount: '50000', closeDate: '', probability: '', leadSource: 'Outbound', nextStep: '',
    subject: '', dueDate: '', relatedToType: 'Account', relatedToId: defaultAccountId || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titles: Record<string, string> = { opp: 'New opportunity', account: 'New account', lead: 'New lead', contact: 'New contact', activity: 'New activity' };

  async function submit() {
    setBusy(true); setErr(null);
    try {
      if (type === 'opp') {
        const o = await api('/api/crm/opportunities', { method: 'POST', body: { name: form.name, accountId: form.accountId ? Number(form.accountId) : undefined, stage: form.stage, amount: Number(form.amount || 0), closeDate: form.closeDate || undefined, probability: form.probability !== '' ? Number(form.probability) : undefined, leadSource: form.leadSource || undefined, nextStep: form.nextStep || undefined, ownerEmail: email } });
        toast.push('Opportunity created', 'success'); onCreated('opp', o.id);
      } else if (type === 'account') {
        const a = await api('/api/crm/accounts', { method: 'POST', body: { name: form.name, industry: form.industry, website: form.website, employees: form.employees ? Number(form.employees) : undefined, annualRevenue: form.annualRevenue ? Number(form.annualRevenue) : undefined, type: form.type, billingCountry: form.billingCountry, phone: form.phone, ownerEmail: email } });
        toast.push('Account created', 'success'); onCreated('account', a.id);
      } else if (type === 'lead') {
        const l = await api('/api/crm/leads', { method: 'POST', body: { name: form.name, company: form.company, title: form.title, email: form.leadEmail, source: form.source, status: form.status, rating: form.rating || undefined, notes: form.notes, ownerEmail: email } });
        toast.push('Lead created', 'success'); onCreated('lead', l.id);
      } else if (type === 'contact') {
        await api('/api/crm/contacts', { method: 'POST', body: { accountId: form.accountId ? Number(form.accountId) : undefined, name: form.name, title: form.title, email: form.leadEmail, phone: form.phone, ownerEmail: email } });
        toast.push('Contact created', 'success'); onCreated('contact', 0);
      } else {
        await api('/api/crm/activities', { method: 'POST', body: { subject: form.subject, type: 'Task', dueDate: form.dueDate || undefined, relatedToType: form.relatedToId ? form.relatedToType : undefined, relatedToId: form.relatedToId ? Number(form.relatedToId) : undefined, notes: form.notes, ownerEmail: email } });
        toast.push('Activity created', 'success'); onCreated('activity', 0);
      }
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={titles[type]} onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !(type === 'activity' ? form.subject : form.name).trim()}>{busy ? 'Saving…' : 'Create'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        {(type === 'opp' || type === 'account' || type === 'lead' || type === 'contact') && <div className="field"><label className="field-label">{type === 'opp' ? 'Opportunity name' : type === 'account' ? 'Account name' : 'Full name'} *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></div>}
        {type === 'opp' && (
          <>
            <div className="field-row">
              <div className="field"><label className="field-label">Account</label><select className="select" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}><option value="">No account</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
              <div className="field"><label className="field-label">Stage</label><select className="select" value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })}>{OPEN_STAGES.map((s) => <option key={s}>{s}</option>)}</select></div>
            </div>
            <div className="field-row-3">
              <div className="field"><label className="field-label">Amount (USD)</label><input type="number" className="input" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
              <div className="field"><label className="field-label">Close date</label><input type="date" className="input" value={form.closeDate} onChange={(e) => setForm({ ...form, closeDate: e.target.value })} /></div>
              <div className="field"><label className="field-label">Probability %</label><input type="number" min={0} max={100} className="input" placeholder="auto" value={form.probability} onChange={(e) => setForm({ ...form, probability: e.target.value })} /></div>
            </div>
            <div className="field"><label className="field-label">Next step</label><input className="input" value={form.nextStep} onChange={(e) => setForm({ ...form, nextStep: e.target.value })} placeholder="e.g. Schedule technical discovery" /></div>
          </>
        )}
        {type === 'account' && (
          <>
            <div className="field-row"><div className="field"><label className="field-label">Industry</label><input className="input" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} /></div><div className="field"><label className="field-label">Type</label><select className="select" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option>Customer</option><option>Prospect</option><option>Partner</option></select></div></div>
            <div className="field-row"><div className="field"><label className="field-label">Website</label><input className="input" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://" /></div><div className="field"><label className="field-label">Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div></div>
            <div className="field-row-3"><div className="field"><label className="field-label">Employees</label><input type="number" className="input" value={form.employees} onChange={(e) => setForm({ ...form, employees: e.target.value })} /></div><div className="field"><label className="field-label">Annual revenue</label><input type="number" className="input" value={form.annualRevenue} onChange={(e) => setForm({ ...form, annualRevenue: e.target.value })} /></div><div className="field"><label className="field-label">Country</label><input className="input" value={form.billingCountry} onChange={(e) => setForm({ ...form, billingCountry: e.target.value })} /></div></div>
          </>
        )}
        {type === 'lead' && (
          <>
            <div className="field-row"><div className="field"><label className="field-label">Company</label><input className="input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></div><div className="field"><label className="field-label">Job title</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div></div>
            <div className="field-row"><div className="field"><label className="field-label">Email</label><input className="input" value={form.leadEmail} onChange={(e) => setForm({ ...form, leadEmail: e.target.value })} placeholder="name@company.com" /></div><div className="field"><label className="field-label">Source</label><select className="select" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}><option>Web</option><option>Referral</option><option>Event</option><option>Partner</option><option>Outbound</option></select></div></div>
            <div className="field-row"><div className="field"><label className="field-label">Rating</label><select className="select" value={form.rating} onChange={(e) => setForm({ ...form, rating: e.target.value })}><option>Hot</option><option>Warm</option><option>Cold</option></select></div><div className="field"><label className="field-label">Status</label><select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{['New', 'Contacted', 'Qualified'].map((s) => <option key={s}>{s}</option>)}</select></div></div>
            <div className="field"><label className="field-label">Notes</label><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </>
        )}
        {type === 'contact' && (
          <>
            <div className="field-row"><div className="field"><label className="field-label">Account</label><select className="select" value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}><option value="">No account</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div><div className="field"><label className="field-label">Job title</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div></div>
            <div className="field-row"><div className="field"><label className="field-label">Email</label><input className="input" value={form.leadEmail} onChange={(e) => setForm({ ...form, leadEmail: e.target.value })} /></div><div className="field"><label className="field-label">Phone</label><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div></div>
          </>
        )}
        {type === 'activity' && (
          <>
            <div className="field"><label className="field-label">Subject *</label><input className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} autoFocus placeholder="e.g. Follow up on proposal" /></div>
            <div className="field-row"><div className="field"><label className="field-label">Due date</label><input type="date" className="input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div><div className="field"><label className="field-label">Related to</label><select className="select" value={form.relatedToType} onChange={(e) => setForm({ ...form, relatedToType: e.target.value })}><option>Account</option><option>Opportunity</option><option>Lead</option></select></div></div>
            <div className="field"><label className="field-label">Related record ID</label><input type="number" className="input" value={form.relatedToId} onChange={(e) => setForm({ ...form, relatedToId: e.target.value })} placeholder="Optional" /></div>
            <div className="field"><label className="field-label">Notes</label><textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </>
        )}
      </div>
    </Modal>
  );
}

export default SalesforcePage;
