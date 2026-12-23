'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useAuth } from '@/components/AuthProvider';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateTime, fmtRelative, toLocalInput } from '@/lib/format';

interface ApiKeyRow {
  id: number;
  name: string;
  description: string;
  prefix: string;
  maskedKey: string;
  ownerEmail: string;
  ownerName?: string;
  ownerJobTitle?: string | null;
  scopes: string[];
  status: string;
  effectiveStatus: 'active' | 'revoked' | 'expired';
  expired: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  requestCount: number;
}

const STATUS_TONE: Record<string, 'green' | 'red' | 'amber'> = { active: 'green', revoked: 'red', expired: 'amber' };
const PRESETS: { id: string; label: string; scopes: string[] }[] = [
  { id: 'full', label: 'Full access', scopes: ['*'] },
  { id: 'read', label: 'Read-only', scopes: [] },
  { id: 'sales', label: 'Sales assistant', scopes: ['workspace:*', 'directory:*', 'mail:*', 'calendar:*', 'teams:*', 'chat:*', 'crm:*', 'sharepoint:read', 'docs:read'] },
  { id: 'custom', label: 'Custom', scopes: [] },
];

function scopeTone(scope: string): 'purple' | 'blue' | 'teal' | 'amber' | 'red' | 'gray' {
  if (scope === '*') return 'purple';
  if (scope === 'admin') return 'red';
  if (scope.endsWith(':*')) return 'blue';
  if (scope.endsWith(':read')) return 'teal';
  if (scope.endsWith(':write')) return 'amber';
  return 'gray';
}

function ScopeChips({ scopes, max = 6 }: { scopes: string[]; max?: number }) {
  const shown = scopes.slice(0, max);
  return (
    <span className="row wrap" style={{ gap: 4 }}>
      {shown.map((s) => <Badge key={s} tone={scopeTone(s)}>{s}</Badge>)}
      {scopes.length > max && <Badge outline title={scopes.slice(max).join(', ')}>+{scopes.length - max} more</Badge>}
    </span>
  );
}

export default function ApiKeysPage() {
  const { auth, refresh: refreshAuth } = useAuth();
  const { users } = useUser();
  const toast = useToast();
  const [data, setData] = useState<{ keys: ApiKeyRow[]; scopeCatalog: any[]; allScopes: string[]; readScopes: string[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState<{ rawKey: string; key: ApiKeyRow } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api('/api/keys')
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tick]);

  async function revoke(k: ApiKeyRow) {
    if (!window.confirm(`Revoke API key "${k.name}" (${k.maskedKey})? Clients using it will immediately receive 401.`)) return;
    setBusyId(k.id);
    try {
      await api(`/api/keys/${k.id}`, { method: 'DELETE' });
      toast.push(`Key "${k.name}" revoked`, 'success');
      refresh();
      refreshAuth();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  const keys = data?.keys || [];
  const active = keys.filter((k) => k.effectiveStatus === 'active').length;
  const totalRequests = keys.reduce((s, k) => s + k.requestCount, 0);
  const isAdmin = auth ? auth.scopes.includes('*') || auth.scopes.includes('admin') : false;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#b7791f', width: 30, height: 30, borderRadius: 8 }}><Icon name="key" size={16} /></span> API Keys</div>
          <div className="page-subtitle">Bearer API keys protect every REST endpoint and the MCP server. Keys are stored as SHA-256 hashes, belong to an owning user (the default acting user for requests) and grant granular scopes such as <span className="mono">jira:read</span>, <span className="mono">mail:write</span>, <span className="mono">crm:*</span> or <span className="mono">*</span>.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)} disabled={!isAdmin} title={isAdmin ? undefined : 'Requires the admin scope'}><Icon name="plus" /> Create API key</button>
        </div>
      </div>

      {error && (
        <div className="mb-16">
          <div className="alert alert-warn">
            <Icon name="lock" size={16} style={{ flex: 'none', marginTop: 1 }} />
            <div>
              <b>Key management requires the <span className="mono">admin</span> scope.</b> {error} Sign out and sign in with the full-access demo key (Alex Chen) to create or revoke keys.
            </div>
          </div>
        </div>
      )}

      <div className="dash-grid mb-16" style={{ gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)' }}>
        <div className="card" style={{ minWidth: 0 }}>
          <div className="card-header"><div className="card-title"><Icon name="key" size={15} style={{ color: '#b7791f' }} /> Current session</div><Badge tone="green" dot>Authenticated</Badge></div>
          <div className="card-body">
            {auth && (
              <dl className="kv" style={{ gridTemplateColumns: '130px 1fr' }}>
                <dt>Key</dt><dd><b>{auth.key.name}</b> <span className="mono muted">({auth.key.prefix}…)</span></dd>
                <dt>Owner (acting user)</dt><dd>{auth.owner?.name || auth.key.ownerEmail} · {auth.owner?.jobTitle} · {auth.key.ownerEmail}</dd>
                <dt>Scopes</dt><dd><ScopeChips scopes={auth.scopes} max={12} /></dd>
                <dt>Transport</dt><dd>{auth.via === 'cookie' ? 'Browser cookie (mirrors the Bearer key for downloads)' : auth.via === 'x-api-key' ? 'X-API-Key header' : 'Authorization: Bearer header'}</dd>
                <dt>Requests</dt><dd>{auth.key.requestCount.toLocaleString()} · last used {auth.key.lastUsedAt ? fmtRelative(auth.key.lastUsedAt) : '—'}</dd>
                <dt>Expires</dt><dd>{auth.key.expiresAt ? fmtDateTime(auth.key.expiresAt) : 'Never'}</dd>
              </dl>
            )}
          </div>
        </div>
        <div className="card" style={{ minWidth: 0 }}>
          <div className="card-header"><div className="card-title">How to authenticate</div></div>
          <div className="card-body">
            <div className="tiny strong muted mb-8" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>REST API</div>
            <pre className="code">curl {typeof window !== 'undefined' ? window.location.origin : ''}/api/jira/issues?project=OPS \
  -H &apos;Authorization: Bearer &lt;your-api-key&gt;&apos;</pre>
            <div className="tiny strong muted mt-12 mb-8" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>MCP endpoint</div>
            <pre className="code">curl -X POST {typeof window !== 'undefined' ? window.location.origin : ''}/api/mcp \
  -H &apos;Authorization: Bearer &lt;your-api-key&gt;&apos; \
  -H &apos;Content-Type: application/json&apos; \
  -d &apos;{`{`}"jsonrpc":"2.0","id":1,"method":"tools/list"{`}`}&apos;</pre>
            <div className="tiny muted mt-8">Missing or invalid key → <span className="mono">401 Unauthorized</span> · key without the needed scope → <span className="mono">403 insufficient_scope</span> · MCP <span className="mono">tools/list</span> is filtered by the key&apos;s scopes.</div>
          </div>
        </div>
      </div>

      {data && (
        <div className="card mb-12">
          <div className="card-body">
            <div className="stat-tiles">
              <div className="stat-tile"><div className="v">{keys.length}</div><div className="l">Total keys</div></div>
              <div className="stat-tile"><div className="v" style={{ color: 'var(--green-600)' }}>{active}</div><div className="l">Active</div></div>
              <div className="stat-tile"><div className="v">{keys.filter((k) => k.effectiveStatus === 'revoked').length}</div><div className="l">Revoked</div></div>
              <div className="stat-tile"><div className="v">{totalRequests.toLocaleString()}</div><div className="l">Total requests</div></div>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header"><div className="card-title">All API keys</div><span className="tiny muted">Raw keys are never stored or shown again after creation</span></div>
        {loading && !data ? <Loading label="Loading API keys…" /> : !data ? (
          <EmptyState icon="lock" title="You don't have access to API keys" hint="Use a key with the admin scope (the full-access demo key has it)." />
        ) : keys.length === 0 ? (
          <EmptyState icon="key" title="No API keys yet" action={<button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" /> Create API key</button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th style={{ minWidth: 200 }}>Name</th><th>Key</th><th>Owner</th><th>Scopes</th><th>Status</th><th className="num">Requests</th><th>Last used</th><th>Expires</th><th /></tr></thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <div className="cell-main">{k.name}{auth?.key.id === k.id && <Badge tone="blue" > this session</Badge>}</div>
                      <div className="cell-sub">{k.description || '—'}</div>
                    </td>
                    <td><span className="mono small" title="Only the prefix is stored in plain text">{k.maskedKey}</span><div className="cell-sub">id {k.id}</div></td>
                    <td><div className="small strong">{k.ownerName}</div><div className="cell-sub">{k.ownerEmail}</div></td>
                    <td style={{ maxWidth: 280 }}><ScopeChips scopes={k.scopes} max={3} /></td>
                    <td>
                      <Badge tone={STATUS_TONE[k.effectiveStatus] || 'gray'} dot>{k.effectiveStatus}</Badge>
                      {k.revokedAt && <div className="tiny muted" style={{ marginTop: 2 }}>revoked {fmtRelative(k.revokedAt)}</div>}
                      {k.effectiveStatus === 'expired' && k.expiresAt && <div className="tiny muted" style={{ marginTop: 2 }}>expired {fmtRelative(k.expiresAt)}</div>}
                    </td>
                    <td className="num small">{k.requestCount.toLocaleString()}</td>
                    <td className="small muted nowrap">{k.lastUsedAt ? fmtRelative(k.lastUsedAt) : 'Never'}</td>
                    <td className="small muted nowrap">{k.expiresAt ? fmtDateTime(k.expiresAt) : 'Never'}</td>
                    <td>
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        {k.status === 'active'
                          ? <button className="btn btn-sm btn-danger" disabled={busyId === k.id} onClick={() => revoke(k)}>{busyId === k.id ? 'Revoking…' : 'Revoke'}</button>
                          : <span className="tiny muted">—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card mt-16">
        <div className="card-header"><div className="card-title"><Icon name="info" size={15} /> Scope reference</div><span className="tiny muted">read = GET / read-only MCP tools · write = POST/PATCH/PUT/DELETE / mutating MCP tools</span></div>
        <div className="card-body flush">
          <div className="table-wrap">
            <table className="table table-compact">
              <thead><tr><th>System</th><th>Scope (read)</th><th>Scope (write)</th><th>Covers</th></tr></thead>
              <tbody>
                {(data?.scopeCatalog || []).map((s: any) => (
                  <tr key={s.system}>
                    <td className="strong small">{s.label}</td>
                    <td><Badge tone="teal">{s.read}</Badge></td>
                    <td><Badge tone="amber">{s.write}</Badge></td>
                    <td className="small muted">{s.description}</td>
                  </tr>
                ))}
                <tr>
                  <td className="strong small">Key management</td>
                  <td colSpan={2}><Badge tone="red">admin</Badge></td>
                  <td className="small muted">List, create and revoke API keys (<span className="mono">/api/keys</span>)</td>
                </tr>
                <tr>
                  <td className="strong small">Wildcards</td>
                  <td colSpan={2}><Badge tone="purple">*</Badge> <Badge tone="blue">&lt;system&gt;:*</Badge></td>
                  <td className="small muted"><span className="mono">*</span> = every scope including admin · <span className="mono">mail:*</span> = mail:read + mail:write</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {createOpen && data && (
        <CreateKeyModal
          users={users} scopeCatalog={data.scopeCatalog} allScopes={data.allScopes} readScopes={data.readScopes}
          onClose={() => setCreateOpen(false)}
          onCreated={(res: any) => { setCreateOpen(false); setCreated(res); refresh(); refreshAuth(); toast.push(`API key "${res.key.name}" created`, 'success'); }}
        />
      )}

      {created && (
        <Modal
          title="API key created" size="lg" onClose={() => setCreated(null)}
          footer={<>
            <button className="btn" onClick={() => { navigator.clipboard?.writeText(created.rawKey).then(() => toast.push('API key copied', 'success')).catch(() => toast.push('Copy failed', 'error')); }}><Icon name="copy" /> Copy key</button>
            <button className="btn btn-primary" onClick={() => setCreated(null)}>Done</button>
          </>}
        >
          <div className="col gap-16">
            <div className="alert alert-warn">
              <Icon name="alert" size={16} style={{ flex: 'none', marginTop: 1 }} />
              <div><b>Copy this key now.</b> It is shown only once — the server stores only its SHA-256 hash. If you lose it, revoke it and create a new one.</div>
            </div>
            <div>
              <div className="field-label mb-8">API key for “{created.key.name}”</div>
              <div className="endpoint-box" style={{ fontSize: 13, userSelect: 'all' }}>{created.rawKey}</div>
            </div>
            <dl className="kv">
              <dt>Owner (actor)</dt><dd>{created.key.ownerEmail}</dd>
              <dt>Scopes</dt><dd><ScopeChips scopes={created.key.scopes} max={12} /></dd>
              <dt>Expires</dt><dd>{created.key.expiresAt ? fmtDateTime(created.key.expiresAt) : 'Never'}</dd>
            </dl>
            <div>
              <div className="field-label mb-8">Try it</div>
              <pre className="code">{`curl ${typeof window !== 'undefined' ? window.location.origin : ''}/api/auth/me \\\n  -H 'Authorization: Bearer ${created.rawKey}'`}</pre>
            </div>
            <div className="row">
              <button className="btn" onClick={() => { navigator.clipboard?.writeText(created.rawKey).then(() => toast.push('API key copied', 'success')).catch(() => toast.push('Copy failed', 'error')); }}><Icon name="copy" /> Copy key</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CreateKeyModal({ users, scopeCatalog, allScopes, readScopes, onClose, onCreated }: any) {
  const { auth } = useAuth();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ownerEmail, setOwnerEmail] = useState(auth?.key.ownerEmail || users[0]?.email || '');
  const [preset, setPreset] = useState('full');
  const [scopes, setScopes] = useState<string[]>(['*']);
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const custom = preset === 'custom';
  const isOn = (scope: string) => scopes.includes('*') || scopes.includes(scope);

  function choosePreset(id: string) {
    setPreset(id);
    if (id === 'full') setScopes(['*']);
    else if (id === 'read') setScopes([...readScopes]);
    else if (id === 'sales') setScopes([...PRESETS.find((p) => p.id === 'sales')!.scopes]);
    else setScopes(scopes.includes('*') ? [] : [...scopes]);
  }

  function toggle(scope: string) {
    if (!custom) { setPreset('custom'); if (scopes.includes('*')) { setScopes([scope]); return; } }
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  }

  const effectiveScopes = useMemo(() => {
    if (!custom) return preset === 'full' ? ['*'] : scopes;
    if (scopes.includes('*')) return ['*'];
    return scopes;
  }, [custom, preset, scopes]);

  async function submit() {
    if (!name.trim()) { setErr('Name is required'); return; }
    if (!effectiveScopes.length) { setErr('Select at least one scope'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api('/api/keys', { method: 'POST', body: { name, description, ownerEmail, scopes: effectiveScopes, expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null } });
      onCreated(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title="Create API key" subtitle="The key acts on behalf of the selected owner unless a tool/REST call overrides the actor explicitly." size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="key" /> {busy ? 'Creating…' : 'Create key'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Finance reporting agent" autoFocus /></div>
          <div className="field"><label className="field-label">Owner (acting user)</label>
            <select className="select" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)}>
              {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}
            </select>
          </div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this key used for?" /></div>
          <div className="field"><label className="field-label">Expires at (optional)</label><input type="datetime-local" className="input" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></div>
        </div>
        <div className="field">
          <label className="field-label">Permissions</label>
          <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
            {PRESETS.map((p) => <button key={p.id} type="button" className={preset === p.id ? 'active' : ''} onClick={() => choosePreset(p.id)}>{p.label}</button>)}
          </div>
          <div className="field-hint">
            {preset === 'full' && 'Scope * grants every system (read + write) and API-key management.'}
            {preset === 'read' && `Read-only access to all ${readScopes.length} systems (no writes, no key management).`}
            {preset === 'sales' && 'Full access to workspace, directory, mail, calendar, Teams, chat and CRM; read-only SharePoint and Confluence.'}
            {preset === 'custom' && 'Pick exactly what this key may do. Wildcards (* or <system>:*) can be added below.'}
          </div>
        </div>
        <div className="card">
          <div className="card-body" style={{ padding: '10px 14px' }}>
            <div className="row wrap mb-8" style={{ gap: 8 }}>
              <label className="checkbox-row small"><input type="checkbox" checked={scopes.includes('*')} onChange={(e) => { setPreset('custom'); setScopes(e.target.checked ? ['*'] : []); }} /> <b>Full access (*)</b></label>
              <label className="checkbox-row small"><input type="checkbox" checked={scopes.includes('admin')} disabled={scopes.includes('*')} onChange={() => toggle('admin')} /> <b>admin</b> (manage API keys)</label>
            </div>
            <div className={cn(scopes.includes('*') && 'muted')} style={{ opacity: scopes.includes('*') ? 0.55 : 1 }}>
              {scopeCatalog.map((s: any) => (
                <div key={s.system} className="row" style={{ padding: '5px 0', borderTop: '1px solid var(--line-100)' }}>
                  <span className="small strong" style={{ width: 110 }}>{s.label}</span>
                  <label className="checkbox-row small" style={{ width: 90 }}><input type="checkbox" checked={isOn(`${s.system}:read`)} disabled={scopes.includes('*')} onChange={() => toggle(`${s.system}:read`)} /> read</label>
                  <label className="checkbox-row small" style={{ width: 90 }}><input type="checkbox" checked={isOn(`${s.system}:write`)} disabled={scopes.includes('*')} onChange={() => toggle(`${s.system}:write`)} /> write</label>
                  <span className="tiny muted grow">{s.description}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="small muted">Granted scopes: {effectiveScopes.length ? effectiveScopes.map((s) => <Badge key={s} tone={scopeTone(s)}>{s}</Badge>) : <span className="muted">none</span>}</div>
      </div>
    </Modal>
  );
}
