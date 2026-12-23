'use client';

import { useState } from 'react';
import { Icon } from './icons';
import { useAuth } from './AuthProvider';

export const DEMO_KEYS = [
  { label: 'Full access — Alex Chen (CTO)', hint: 'All systems, tools and API-key management (scope *)', key: 'acme_live_fa_7Hq2Lm9Xr4Tz8Kp3Wv6Nc1Bd5Gs0Jy' },
  { label: 'Read-only analyst — Priya Sharma', hint: 'Read every system, no writes (13 read scopes)', key: 'acme_live_ro_3Bn8Vc2Mx6Qa1Zs9Lp4Tf7Hd0Kr5Wu' },
  { label: 'Sales assistant — James Wilson', hint: 'Mail, calendar, Teams, chat, CRM full; SharePoint & docs read', key: 'acme_live_sa_9Kd4Wm1Pz7Xc3Vb8Nq2Lr6Tf5Hj0Gs' },
];

export function SignIn() {
  const { signIn, notice } = useAuth();
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function submit(raw: string) {
    setBusy(raw === key ? 'form' : raw);
    setError(null);
    try {
      await signIn(raw);
    } catch (e: any) {
      setError(e.message || 'Sign in failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="signin-page">
      <div className="signin-card">
        <div className="row" style={{ gap: 10, marginBottom: 18 }}>
          <span className="brand-mark" style={{ width: 34, height: 34, fontSize: 18 }}>A</span>
          <div>
            <div className="strong" style={{ fontSize: 15 }}>Acme Enterprise Cloud</div>
            <div className="tiny muted">Mock Suite · API Gateway</div>
          </div>
        </div>

        <h1 style={{ fontSize: 22, marginBottom: 6 }}>Sign in with an API key</h1>
        <p className="small muted" style={{ marginBottom: 16, lineHeight: 1.55 }}>
          This mock simulates a protected enterprise API: every UI page, REST call and MCP request must carry a <b>Bearer API key</b>.
          Keys are stored hashed (SHA-256) in PostgreSQL and grant a set of scopes on behalf of an owning user.
        </p>

        {notice && (
          <div className="alert alert-warn mb-12">
            <Icon name="alert" size={15} style={{ flex: 'none', marginTop: 1 }} />
            <div>{notice}</div>
          </div>
        )}
        {error && (
          <div className="alert mb-12">
            <Icon name="alert" size={15} style={{ flex: 'none', marginTop: 1 }} />
            <div>{error}</div>
          </div>
        )}

        <form
          className="form-grid"
          onSubmit={(e) => { e.preventDefault(); submit(key); }}
        >
          <div className="field">
            <label className="field-label" htmlFor="api-key-input">API key</label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="api-key-input"
                className="input mono"
                style={{ flex: 1 }}
                placeholder="acme_live_…"
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                autoFocus
              />
              <button type="submit" className="btn btn-primary" disabled={busy !== null || !key.trim()}>
                <Icon name="key" /> {busy === 'form' ? 'Signing in…' : 'Sign in'}
              </button>
            </div>
            <div className="field-hint">Send the same key as <span className="mono">Authorization: Bearer &lt;key&gt;</span> to REST endpoints and <span className="mono">POST /api/mcp</span>.</div>
          </div>
        </form>

        <div className="divider" />

        <div className="tiny strong muted" style={{ textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 8 }}>Seeded demo keys — click to sign in</div>
        <div className="col" style={{ gap: 7 }}>
          {DEMO_KEYS.map((d) => (
            <button key={d.key} type="button" className="demo-key" disabled={busy !== null} onClick={() => { setKey(d.key); submit(d.key); }}>
              <span className="service-icon" style={{ background: '#0f1b2a', width: 30, height: 30, borderRadius: 8 }}><Icon name="key" size={15} /></span>
              <span className="grow" style={{ textAlign: 'left', minWidth: 0 }}>
                <span className="strong small" style={{ display: 'block' }}>{d.label}</span>
                <span className="tiny muted" style={{ display: 'block' }}>{d.hint}</span>
              </span>
              <span className="tiny mono muted">{busy === d.key ? 'signing in…' : `${d.key.slice(0, 16)}…`}</span>
            </button>
          ))}
        </div>
        <div className="tiny muted" style={{ marginTop: 12, lineHeight: 1.5 }}>
          Revoked / expired keys are rejected with <span className="mono">401</span>. Keys without the required scope get <span className="mono">403 insufficient_scope</span>. After signing in with the full-access key, open <b>API Keys</b> to create, inspect and revoke keys.
        </div>
      </div>
    </div>
  );
}
