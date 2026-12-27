'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { Avatar, Loading } from './ui';
import { useUser } from './UserProvider';
import { useAuth } from './AuthProvider';
import { SignIn } from './SignIn';
import { cn } from '@/lib/format';

interface NavDef { href: string; label: string; glyph: string; icon?: string; color: string; short?: string }

const WORKSPACE: NavDef[] = [
  { href: '/', label: 'Overview', glyph: '', icon: 'grid', color: '#5f6b7a' },
  { href: '/mcp', label: 'MCP Console', glyph: '', icon: 'plug', color: '#ec7211' },
  { href: '/api-keys', label: 'API Keys', glyph: '', icon: 'key', color: '#b7791f' },
];

const SYSTEMS: NavDef[] = [
  { href: '/mail', label: 'Mail', glyph: '', icon: 'mail', color: '#0972d3', short: 'Outlook' },
  { href: '/jira', label: 'Jira', glyph: '', icon: 'ticket', color: '#0052cc', short: 'Issues' },
  { href: '/sharepoint', label: 'SharePoint', glyph: '', icon: 'folder', color: '#03787c', short: 'Files' },
  { href: '/calendar', label: 'Calendar & Teams', glyph: '', icon: 'calendar', color: '#6b4fd8', short: 'Meetings' },
  { href: '/rooms', label: 'Room Booking', glyph: '', icon: 'door', color: '#0e7490', short: 'Rooms' },
  { href: '/slack', label: 'Slack', glyph: '', icon: 'chat', color: '#4a154b', short: 'Chat' },
  { href: '/telegram', label: 'Telegram', glyph: '', icon: 'send', color: '#229ed9', short: 'Bots' },
  { href: '/confluence', label: 'Confluence', glyph: '', icon: 'doc', color: '#1868db', short: 'Docs' },
  { href: '/servicenow', label: 'ServiceNow', glyph: '', icon: 'headset', color: '#0b7a80', short: 'ITSM' },
  { href: '/workday', label: 'Workday', glyph: '', icon: 'briefcase', color: '#d35400', short: 'HR' },
  { href: '/devices', label: 'IT Devices', glyph: '', icon: 'monitor', color: '#1f6f8b', short: 'Assets' },
  { href: '/training', label: 'Training', glyph: '', icon: 'award', color: '#b45309', short: 'LMS' },
  { href: '/competency', label: 'Competency', glyph: '', icon: 'target', color: '#7c3aed', short: 'Skills' },
  { href: '/salesforce', label: 'Salesforce', glyph: '', icon: 'dollar', color: '#0b8bd6', short: 'CRM' },
  { href: '/identity', label: 'Okta Identity', glyph: '', icon: 'shield', color: '#2c3e50', short: 'SSO' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { status, auth, signOut } = useAuth();
  const { users, user, email, setEmail } = useUser();
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'));

  if (status === 'loading') {
    return <div className="app" style={{ alignItems: 'center', justifyContent: 'center', background: '#0d1624' }}><Loading label="Checking API key…" /></div>;
  }
  if (status === 'anon' || !auth) {
    return <SignIn />;
  }

  const renderNav = (items: NavDef[]) =>
    items.map((item) => (
      <Link key={item.href} href={item.href} className={cn('nav-item', isActive(item.href) && 'active')} onClick={() => setNavOpen(false)}>
        <span className="nav-glyph" style={isActive(item.href) ? undefined : { background: `${item.color}14`, color: item.color }}>
          <Icon name={item.icon || 'grid'} size={14} />
        </span>
        <span>{item.label}</span>
      </Link>
    ));

  return (
    <div className="app">
      <header className="topbar">
        <button className="menu-btn" onClick={() => setNavOpen((v) => !v)} aria-label="Toggle navigation"><Icon name="menu" size={20} /></button>
        <Link href="/" className="topbar-brand">
          <span className="brand-mark">A</span>
          <span className="topbar-brand-text">Acme Enterprise Cloud</span>
          <span className="brand-env">Mock Suite</span>
        </Link>
        <div className="topbar-spacer" />
        <Link href="/mcp" className={cn('topbar-link', isActive('/mcp') && 'active')}><Icon name="plug" size={14} /><span>MCP Console</span></Link>
        <Link href="/api-keys" className={cn('topbar-link', isActive('/api-keys') && 'active')} title={`API key: ${auth.key.name} · owner ${auth.key.ownerEmail} · scopes ${auth.scopes.join(', ')}`}>
          <Icon name="key" size={14} /><span className="mono">{auth.key.prefix}…</span>
        </Link>
        <button type="button" className="topbar-link" onClick={signOut} title="Sign out (clear the API key from this browser)"><Icon name="external" size={14} /><span>Sign out</span></button>
        <div className="topbar-divider" />
        <div className="user-switch" title="All pages and API calls act as this user">
          <Avatar name={user?.name || email} color={user?.avatarColor} size="sm" />
          <select value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Acting user">
            {users.length === 0 && <option value={email}>{email}</option>}
            {users.map((u) => (
              <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>
            ))}
          </select>
        </div>
      </header>

      <div className="app-body">
        <aside className={cn('sidebar', navOpen && 'open')}>
          <div className="sidebar-section">Workspace</div>
          {renderNav(WORKSPACE)}
          <div className="sidebar-section">Enterprise systems</div>
          {renderNav(SYSTEMS)}
          <div style={{ flex: 1 }} />
          <div style={{ margin: '16px 6px 0', padding: '10px 11px', borderRadius: 9, background: 'var(--bg-subtle)', border: '1px solid var(--line-100)' }}>
            <div className="row" style={{ gap: 6 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#2ea043', display: 'inline-block' }} />
              <span className="tiny strong" style={{ color: 'var(--ink-700)' }}>Mock environment · SQLite / PostgreSQL</span>
            </div>
            <div className="tiny muted" style={{ marginTop: 4, lineHeight: 1.4 }}>15 simulated systems · REST API + MCP server · v1.4.0</div>
          </div>
        </aside>

        <main className="main">{children}</main>
      </div>
    </div>
  );
}
