'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtRelative } from '@/lib/format';

const STATUS_TONE: Record<string, 'green' | 'red' | 'gray'> = { active: 'green', suspended: 'red', deprovisioned: 'gray' };

function IdentityPage() {
  const { email, users: directory } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'users' | 'groups' | 'apps' | 'events'>('users');
  const [users, setUsers] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [apps, setApps] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [userFilter, setUserFilter] = useState({ q: '', status: '' });
  const [eventFilter, setEventFilter] = useState('');
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<any>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [groupDetail, setGroupDetail] = useState<any>(null);
  const [selectedApp, setSelectedApp] = useState<string | null>(null);
  const [appDetail, setAppDetail] = useState<any>(null);
  const [addGroup, setAddGroup] = useState('');
  const [addUserApp, setAddUserApp] = useState('');
  const [addMember, setAddMember] = useState('');
  const [assignType, setAssignType] = useState<'user' | 'group'>('user');
  const [assignTarget, setAssignTarget] = useState('');
  const [groupModal, setGroupModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      api(`/api/identity/users${qs({ q: userFilter.q, status: userFilter.status, limit: 300 })}`),
      api('/api/identity/groups'),
      api('/api/identity/apps'),
      api(`/api/identity/events${qs({ limit: 100, eventType: eventFilter })}`),
    ]).then(([u, g, a, e]) => { setUsers(u); setGroups(g); setApps(a); setEvents(e); setError(null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [userFilter, eventFilter, tick]);

  const loadUser = useCallback(async (em: string) => {
    try { setUserDetail(await api(`/api/identity/users/${encodeURIComponent(em)}`)); } catch (e: any) { toast.push(e.message, 'error'); }
  }, [toast]);
  const loadGroup = useCallback(async (name: string) => {
    try { setGroupDetail(await api(`/api/identity/groups/${encodeURIComponent(name)}`)); } catch (e: any) { toast.push(e.message, 'error'); }
  }, [toast]);
  const loadApp = useCallback(async (name: string) => {
    try { setAppDetail(await api(`/api/identity/apps/${encodeURIComponent(name)}/assignments`)); } catch (e: any) { toast.push(e.message, 'error'); }
  }, [toast]);

  useEffect(() => { if (selectedUser) { loadUser(selectedUser); setAddGroup(''); setAddUserApp(''); } else setUserDetail(null); }, [selectedUser, loadUser, tick]);
  useEffect(() => { if (selectedGroup) { loadGroup(selectedGroup); setAddMember(''); } else setGroupDetail(null); }, [selectedGroup, loadGroup, tick]);
  useEffect(() => { if (selectedApp) { loadApp(selectedApp); setAssignTarget(''); } else setAppDetail(null); }, [selectedApp, loadApp, tick]);

  async function act(fn: () => Promise<any>, msg: string) {
    setBusy(true);
    try { await fn(); toast.push(msg, 'success'); refresh(); } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }

  const filteredEvents = useMemo(() => events, [events]);
  const deptColor = (em: string) => directory.find((u) => u.email === em)?.avatarColor;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#2c3e50', width: 30, height: 30, borderRadius: 8 }}><Icon name="shield" size={16} /></span> Okta Identity</div>
          <div className="page-subtitle">Identity provider mock: user lifecycle, groups, SSO application assignments (direct and via groups) and an audit event log. Actions are recorded as audit events.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => setGroupModal(true)}><Icon name="plus" /> New group</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="tabs">
        <button className={cn('tab', tab === 'users' && 'active')} onClick={() => setTab('users')}><Icon name="users" size={14} /> Users <span className="count">{users.length}</span></button>
        <button className={cn('tab', tab === 'groups' && 'active')} onClick={() => setTab('groups')}>Groups <span className="count">{groups.length}</span></button>
        <button className={cn('tab', tab === 'apps' && 'active')} onClick={() => setTab('apps')}>Applications <span className="count">{apps.length}</span></button>
        <button className={cn('tab', tab === 'events' && 'active')} onClick={() => setTab('events')}><Icon name="history" size={14} /> System log <span className="count">{events.length}</span></button>
      </div>

      {tab === 'users' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 250 }}><Icon name="search" /><input className="input input-sm" placeholder="Search users…" value={userFilter.q} onChange={(e) => setUserFilter({ ...userFilter, q: e.target.value })} /></div>
              <select className="select input-sm" style={{ width: 150 }} value={userFilter.status} onChange={(e) => setUserFilter({ ...userFilter, status: e.target.value })}><option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="deprovisioned">Deprovisioned</option></select>
            </div>
          </div></div>
          <div className="card">
            {loading && users.length === 0 ? <Loading /> : users.length === 0 ? <EmptyState icon="users" title="No users match" /> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>User</th><th>Department</th><th>Status</th><th className="num">Groups</th><th className="num">Direct apps</th><th /></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.email} className="clickable" onClick={() => setSelectedUser(u.email)}>
                      <td><div className="row"><Avatar name={u.name} color={u.avatarColor} /><div><div className="cell-main">{u.name}</div><div className="cell-sub">{u.email} · {u.jobTitle}</div></div></div></td>
                      <td className="small">{u.department}</td>
                      <td><Badge tone={STATUS_TONE[u.status] || 'gray'} dot>{u.status}</Badge></td>
                      <td className="num small">{u.groupCount}</td>
                      <td className="num small">{u.directAppCount}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          {u.status === 'active'
                            ? <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => act(() => api(`/api/identity/users/${encodeURIComponent(u.email)}`, { method: 'PATCH', body: { status: 'suspended', actor: email } }), `${u.name} suspended`)}>Suspend</button>
                            : <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(() => api(`/api/identity/users/${encodeURIComponent(u.email)}`, { method: 'PATCH', body: { status: 'active', actor: email } }), `${u.name} activated`)}>Activate</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
          </div>
        </>
      )}

      {tab === 'groups' && (
        <div className="card">
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Group</th><th>Description</th><th className="num">Members</th><th className="num">Apps</th><th /></tr></thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.id} className="clickable" onClick={() => setSelectedGroup(g.name)}>
                  <td><div className="row"><span className="sp-site-sq" style={{ background: '#2c3e50', width: 28, height: 28, fontSize: 11 }}>{g.name.slice(0, 1)}</span><span className="cell-main">{g.name}</span></div></td>
                  <td className="small muted">{g.description}</td>
                  <td className="num small">{g.memberCount}</td>
                  <td className="num small">{g.appCount}</td>
                  <td><div className="row" style={{ justifyContent: 'flex-end' }}><Icon name="chevronRight" size={14} style={{ color: 'var(--ink-400)' }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {tab === 'apps' && (
        <div className="service-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))' }}>
          {apps.map((a) => (
            <button key={a.id} className="service-card" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => setSelectedApp(a.name)}>
              <div className="service-card-top">
                <span className="service-icon" style={{ background: '#2c3e50' }}>{a.label?.slice(0, 2) || a.name.slice(0, 2)}</span>
                <div className="grow"><div className="service-name">{a.name}</div><div className="tiny muted">{a.category} · {a.ssoType}</div></div>
                <Badge tone="green" dot>{a.status}</Badge>
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone="blue">{a.directUserCount} direct user{a.directUserCount === 1 ? '' : 's'}</Badge>
                <Badge tone="purple">{a.groupCount} group{a.groupCount === 1 ? '' : 's'}</Badge>
              </div>
              <div className="tiny muted truncate">{a.signOnUrl}</div>
            </button>
          ))}
        </div>
      )}

      {tab === 'events' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <select className="select input-sm" style={{ width: 220 }} value={eventFilter} onChange={(e) => setEventFilter(e.target.value)}>
                <option value="">All event types</option><option value="user.session">user.session</option><option value="user.authentication">user.authentication</option><option value="membership">membership changes</option><option value="user.lifecycle">user.lifecycle</option><option value="group.lifecycle">group.lifecycle</option>
              </select>
              <span className="small muted">Showing latest {filteredEvents.length} events</span>
            </div>
          </div></div>
          <div className="card">
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Time</th><th>Event type</th><th>Actor</th><th>Target</th><th>Outcome</th><th>IP address</th></tr></thead>
              <tbody>
                {filteredEvents.map((e) => (
                  <tr key={e.id}>
                    <td className="small muted nowrap">{fmtRelative(e.createdAt)}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{e.eventType}</td>
                    <td className="small">{e.actorEmail || '—'}</td>
                    <td className="small">{e.target || '—'}</td>
                    <td><Badge tone={e.outcome === 'SUCCESS' ? 'green' : 'red'} dot>{e.outcome}</Badge></td>
                    <td className="small mono muted">{e.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        </>
      )}

      {selectedUser && (
        <Drawer onClose={() => setSelectedUser(null)} header={userDetail ? (
          <div className="row grow" style={{ alignItems: 'flex-start' }}>
            <Avatar name={userDetail.name} color={userDetail.avatarColor} size="lg" />
            <div className="grow"><div style={{ fontSize: 18, fontWeight: 700 }}>{userDetail.name}</div><div className="small muted">{userDetail.jobTitle} · {userDetail.department} · {userDetail.email}</div>
              <div className="row wrap mt-4" style={{ gap: 6 }}><Badge tone={STATUS_TONE[userDetail.status] || 'gray'} dot>{userDetail.status}</Badge><Badge outline>{userDetail.location}</Badge></div></div>
          </div>
        ) : <div className="strong">Loading…</div>} footer={<><span className="spacer" /><button className="btn" onClick={() => setSelectedUser(null)}>Close</button></>}>
          {!userDetail ? <Loading /> : (
            <div className="col gap-16">
              <div><div className="section-title" style={{ fontSize: 13 }}>Groups ({userDetail.groups.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {userDetail.groups.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>Not a member of any group.</div>}
                  {userDetail.groups.map((g: any) => (
                    <div key={g.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <span className="pill">{g.name}</span><span className="small muted grow">{g.description}</span>
                      <button className="btn btn-sm btn-ghost btn-icon" title="Remove from group" disabled={busy} onClick={() => act(() => api(`/api/identity/groups/${encodeURIComponent(g.name)}/members/${encodeURIComponent(userDetail.email)}?actor=${encodeURIComponent(email)}`, { method: 'DELETE' }), `Removed from ${g.name}`)}><Icon name="close" /></button>
                    </div>
                  ))}
                  <div className="row" style={{ padding: '10px 0' }}>
                    <select className="select input-sm grow" value={addGroup} onChange={(e) => setAddGroup(e.target.value)}><option value="">Add to group…</option>{groups.filter((g) => !userDetail.groups.some((x: any) => x.name === g.name)).map((g) => <option key={g.id} value={g.name}>{g.name}</option>)}</select>
                    <button className="btn btn-sm btn-primary" disabled={!addGroup || busy} onClick={() => act(() => api(`/api/identity/groups/${encodeURIComponent(addGroup)}/members`, { method: 'POST', body: { email: userDetail.email, actor: email } }), `Added to ${addGroup}`)}>Add</button>
                  </div>
                </div></div>
              </div>
              <div><div className="section-title" style={{ fontSize: 13 }}>Effective applications ({userDetail.apps.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {userDetail.apps.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No app access.</div>}
                  {userDetail.apps.map((a: any) => (
                    <div key={a.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <span className="strong small grow">{a.name}</span><span className="tiny muted">{a.category}</span><Badge tone="blue">{a.ssoType}</Badge>
                    </div>
                  ))}
                  <div className="row" style={{ padding: '10px 0' }}>
                    <select className="select input-sm grow" value={addUserApp} onChange={(e) => setAddUserApp(e.target.value)}><option value="">Assign app directly…</option>{apps.map((a) => <option key={a.id} value={a.name}>{a.name}</option>)}</select>
                    <button className="btn btn-sm btn-primary" disabled={!addUserApp || busy} onClick={() => act(() => api(`/api/identity/apps/${encodeURIComponent(addUserApp)}/assignments`, { method: 'POST', body: { targetType: 'user', targetId: userDetail.email, actor: email } }), `${addUserApp} assigned`)}>Assign</button>
                  </div>
                </div></div>
              </div>
              <div><div className="section-title" style={{ fontSize: 13 }}>Recent events</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {userDetail.events.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No events recorded.</div>}
                  {userDetail.events.map((e: any) => (
                    <div key={e.id} className="row" style={{ padding: '6px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <span className="mono small grow">{e.eventType}</span><span className="tiny muted">{fmtRelative(e.createdAt)}</span><Badge tone={e.outcome === 'SUCCESS' ? 'green' : 'red'}>{e.outcome}</Badge>
                    </div>
                  ))}
                </div></div>
              </div>
            </div>
          )}
        </Drawer>
      )}

      {selectedGroup && (
        <Drawer onClose={() => setSelectedGroup(null)} width="sm" header={groupDetail ? (<div><div className="tiny muted">Group</div><div style={{ fontSize: 18, fontWeight: 700 }}>{groupDetail.name}</div><div className="small muted">{groupDetail.description}</div></div>) : <div className="strong">Loading…</div>}
          footer={groupDetail ? (<><button className="btn btn-danger" disabled={busy} onClick={() => { if (window.confirm(`Delete group "${groupDetail.name}"?`)) { act(async () => { await api(`/api/identity/groups/${encodeURIComponent(groupDetail.name)}?actor=${encodeURIComponent(email)}`, { method: 'DELETE' }); setSelectedGroup(null); }, 'Group deleted'); } }}><Icon name="trash" /> Delete group</button><span className="spacer" /><button className="btn" onClick={() => setSelectedGroup(null)}>Close</button></>) : undefined}>
          {!groupDetail ? <Loading /> : (
            <div className="col gap-16">
              <div><div className="section-title" style={{ fontSize: 13 }}>Members ({groupDetail.members.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {groupDetail.members.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No members.</div>}
                  {groupDetail.members.map((m: any) => (
                    <div key={m.email} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <Avatar name={m.name} size="sm" color={deptColor(m.email)} />
                      <div className="grow"><div className="strong small">{m.name}</div><div className="tiny muted">{m.jobTitle} · {m.department}</div></div>
                      <button className="btn btn-sm btn-ghost btn-icon" title="Remove from group" disabled={busy} onClick={() => act(() => api(`/api/identity/groups/${encodeURIComponent(groupDetail.name)}/members/${encodeURIComponent(m.email)}?actor=${encodeURIComponent(email)}`, { method: 'DELETE' }), `${m.name} removed`)}><Icon name="close" /></button>
                    </div>
                  ))}
                  <div className="row" style={{ padding: '10px 0' }}>
                    <select className="select input-sm grow" value={addMember} onChange={(e) => setAddMember(e.target.value)}><option value="">Add member…</option>{directory.filter((u) => !groupDetail.members.some((m: any) => m.email === u.email)).map((u) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}</select>
                    <button className="btn btn-sm btn-primary" disabled={!addMember || busy} onClick={() => act(() => api(`/api/identity/groups/${encodeURIComponent(groupDetail.name)}/members`, { method: 'POST', body: { email: addMember, actor: email } }), 'Member added')}>Add</button>
                  </div>
                </div></div>
              </div>
              <div><div className="section-title" style={{ fontSize: 13 }}>Assigned applications ({groupDetail.apps.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {groupDetail.apps.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No applications assigned to this group.</div>}
                  {groupDetail.apps.map((a: any) => (
                    <div key={a.id} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <span className="strong small grow">{a.name}</span>
                      <button className="btn btn-sm btn-ghost btn-icon" title="Unassign app" disabled={busy} onClick={() => act(() => api(`/api/identity/apps/${encodeURIComponent(a.name)}/assignments?targetType=group&targetId=${encodeURIComponent(groupDetail.name)}&actor=${encodeURIComponent(email)}`, { method: 'DELETE' }), `${a.name} unassigned`)}><Icon name="close" /></button>
                    </div>
                  ))}
                </div></div>
              </div>
            </div>
          )}
        </Drawer>
      )}

      {selectedApp && (
        <Drawer onClose={() => setSelectedApp(null)} width="sm" header={appDetail ? (<div><div className="tiny muted">{appDetail.app.category} · {appDetail.app.ssoType}</div><div style={{ fontSize: 18, fontWeight: 700 }}>{appDetail.app.name}</div><div className="small muted mono">{appDetail.app.signOnUrl}</div></div>) : <div className="strong">Loading…</div>}
          footer={<><span className="spacer" /><button className="btn" onClick={() => setSelectedApp(null)}>Close</button></>}>
          {!appDetail ? <Loading /> : (
            <div className="col gap-16">
              <div><div className="section-title" style={{ fontSize: 13 }}>Direct user assignments ({appDetail.users.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {appDetail.users.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No direct user assignments (access may come from groups).</div>}
                  {appDetail.users.map((u: any) => (
                    <div key={u.email} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <Avatar name={u.name} size="sm" color={deptColor(u.email)} /><span className="small grow">{u.name} <span className="muted">· {u.email}</span></span>
                      <button className="btn btn-sm btn-ghost btn-icon" title="Unassign" disabled={busy} onClick={() => act(() => api(`/api/identity/apps/${encodeURIComponent(appDetail.app.name)}/assignments?targetType=user&targetId=${encodeURIComponent(u.email)}&actor=${encodeURIComponent(email)}`, { method: 'DELETE' }), 'Assignment removed')}><Icon name="close" /></button>
                    </div>
                  ))}
                </div></div>
              </div>
              <div><div className="section-title" style={{ fontSize: 13 }}>Group assignments ({appDetail.groups.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {appDetail.groups.length === 0 && <div className="small muted" style={{ padding: '6px 0' }}>No group assignments.</div>}
                  {appDetail.groups.map((g: any) => (
                    <div key={g.name} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <span className="pill grow">{g.name}</span>
                      <button className="btn btn-sm btn-ghost btn-icon" title="Unassign" disabled={busy} onClick={() => act(() => api(`/api/identity/apps/${encodeURIComponent(appDetail.app.name)}/assignments?targetType=group&targetId=${encodeURIComponent(g.name)}&actor=${encodeURIComponent(email)}`, { method: 'DELETE' }), 'Assignment removed')}><Icon name="close" /></button>
                    </div>
                  ))}
                </div></div>
              </div>
              <div className="card"><div className="card-body">
                <div className="section-title" style={{ fontSize: 13 }}>Add assignment</div>
                <div className="form-grid">
                  <div className="seg" style={{ alignSelf: 'flex-start' }}><button className={assignType === 'user' ? 'active' : ''} onClick={() => { setAssignType('user'); setAssignTarget(''); }}>User</button><button className={assignType === 'group' ? 'active' : ''} onClick={() => { setAssignType('group'); setAssignTarget(''); }}>Group</button></div>
                  <div className="row">
                    <select className="select grow" value={assignTarget} onChange={(e) => setAssignTarget(e.target.value)}>
                      <option value="">{assignType === 'user' ? 'Select user…' : 'Select group…'}</option>
                      {assignType === 'user' ? directory.map((u) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>) : groups.map((g) => <option key={g.id} value={g.name}>{g.name}</option>)}
                    </select>
                    <button className="btn btn-primary" disabled={!assignTarget || busy} onClick={() => act(() => api(`/api/identity/apps/${encodeURIComponent(appDetail.app.name)}/assignments`, { method: 'POST', body: { targetType: assignType, targetId: assignTarget, actor: email } }), 'Application assigned')}>Assign</button>
                  </div>
                </div>
              </div></div>
            </div>
          )}
        </Drawer>
      )}

      {groupModal && (
        <CreateGroupModal onClose={() => setGroupModal(false)} onCreated={() => { setGroupModal(false); refresh(); toast.push('Group created', 'success'); }} />
      )}
    </div>
  );
}

function CreateGroupModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { email } = useUser();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      await api('/api/identity/groups', { method: 'POST', body: { name, description, actor: email } });
      onCreated();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="New group" onClose={onClose} size="sm" footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create group'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Group name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Project-Phoenix" autoFocus /></div>
        <div className="field"><label className="field-label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
      </div>
    </Modal>
  );
}

export default IdentityPage;
