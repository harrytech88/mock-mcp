'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, useToast } from '@/components/ui';
import { useAuth } from '@/components/AuthProvider';
import { authHeaders } from '@/lib/client';
import { cn } from '@/lib/format';

interface ToolInfo { name: string; title: string; description: string; readOnly: boolean; destructive: boolean; scope: string; inputSchema: any }
interface GroupInfo { group: string; route: string; blurb: string; tools: ToolInfo[] }

const GROUP_COLORS: Record<string, string> = {
  Workspace: '#ec7211', Directory: '#5f6b7a', Mail: '#0972d3', Jira: '#0052cc', SharePoint: '#03787c', Calendar: '#6b4fd8', Teams: '#6b4fd8',
  Slack: '#4a154b', Confluence: '#1868db', ServiceNow: '#0b7a80', Workday: '#d35400', Salesforce: '#0b8bd6', Okta: '#2c3e50',
};

function buildConfig(kind: string, origin: string): string {
  const url = `${origin}/api/mcp`;
  if (kind === 'stdio') {
    return JSON.stringify({
      mcpServers: {
        'acme-enterprise-mock': {
          command: 'node',
          args: ['/absolute/path/to/DW-mock-mcp/mcp/stdio-bridge.mjs'],
          env: { MCP_URL: url, MCP_API_KEY: '<YOUR_API_KEY>' },
        },
      },
    }, null, 2);
  }
  if (kind === 'http') {
    return JSON.stringify({
      mcpServers: {
        'acme-enterprise-mock': {
          type: 'http',
          url,
          headers: { Authorization: 'Bearer <YOUR_API_KEY>' },
        },
      },
    }, null, 2);
  }
  if (kind === 'opencode') {
    return JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      mcp: {
        'acme-enterprise-mock': {
          type: 'remote',
          url,
          headers: { Authorization: 'Bearer <YOUR_API_KEY>' },
          enabled: true,
        },
      },
    }, null, 2);
  }
  return `# 1. Discover tools (only tools allowed by the key's scopes are returned)\ncurl -s ${url} \\\n  -H 'Authorization: Bearer <YOUR_API_KEY>' \\\n  -H 'Content-Type: application/json' \\\n  -H 'Accept: application/json, text/event-stream' \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'\n\n# 2. Call a tool\ncurl -s ${url} \\\n  -H 'Authorization: Bearer <YOUR_API_KEY>' \\\n  -H 'Content-Type: application/json' \\\n  -H 'Accept: application/json, text/event-stream' \\\n  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"workspace_digest","arguments":{}}}'`;
}

export default function McpConsole({ catalog, toolCount, instructions, version, protocols }: { catalog: GroupInfo[]; toolCount: number; instructions: string; version: string; protocols: string[] }) {
  const toast = useToast();
  const { auth } = useAuth();
  const [origin, setOrigin] = useState('http://localhost:3050');
  const [activeGroup, setActiveGroup] = useState('All');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState('http');
  const [selectedTool, setSelectedTool] = useState('workspace_digest');
  const [values, setValues] = useState<Record<string, any>>({});
  const [result, setResult] = useState<any>(null);
  const [requestJson, setRequestJson] = useState<string>('');
  const [pending, setPending] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);
  const playgroundRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setOrigin(window.location.origin); }, []);

  const allTools = useMemo(() => catalog.flatMap((g) => g.tools), [catalog]);
  const tool = allTools.find((t) => t.name === selectedTool) || allTools[0];
  const props: [string, any, string[]][] = useMemo(() => {
    const s = tool?.inputSchema || {};
    const required: string[] = s.required || [];
    return Object.entries(s.properties || {}).map(([k, v]) => [k, v, required]);
  }, [tool]);

  const visibleGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog
      .filter((g) => activeGroup === 'All' || g.group === activeGroup)
      .map((g) => ({ ...g, tools: g.tools.filter((t) => !q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) || t.title.toLowerCase().includes(q)) }))
      .filter((g) => g.tools.length > 0);
  }, [catalog, activeGroup, search]);

  function copy(text: string, label = 'Copied to clipboard') {
    navigator.clipboard?.writeText(text).then(() => toast.push(label, 'success')).catch(() => toast.push('Copy failed', 'error'));
  }

  function pickTool(name: string) {
    setSelectedTool(name);
    setValues({});
    setResult(null);
    setRequestJson('');
    playgroundRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function buildArgs(): { args: Record<string, any>; error?: string } {
    const args: Record<string, any> = {};
    for (const [key, schema] of props) {
      const raw = values[key];
      if (raw === undefined || raw === '' || raw === false) continue;
      const type = schema.type || (schema.anyOf ? schema.anyOf.find((x: any) => x.type !== 'null')?.type : undefined);
      try {
        if (type === 'array') {
          const itemType = schema.items?.type || (schema.items?.anyOf ? 'string' : 'string');
          const parts = Array.isArray(raw) ? raw : String(raw).split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
          args[key] = itemType === 'integer' || itemType === 'number' ? parts.map(Number) : parts;
        } else if (type === 'integer' || type === 'number') {
          args[key] = Number(raw);
        } else if (type === 'boolean') {
          args[key] = Boolean(raw);
        } else if (type === 'object') {
          args[key] = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } else {
          args[key] = typeof raw === 'string' ? raw : String(raw);
        }
      } catch {
        return { args, error: `Invalid value for "${key}"` };
      }
    }
    return { args };
  }

  async function run() {
    const { args, error } = buildArgs();
    if (error) { toast.push(error, 'error'); return; }
    const payload = { jsonrpc: '2.0', id: Date.now(), method: 'tools/call', params: { name: selectedTool, arguments: args } };
    setPending(true);
    setRequestJson(JSON.stringify(payload, null, 2));
    try {
      const res = await fetch('/api/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...authHeaders() }, body: JSON.stringify(payload) });
      const json = await res.json();
      setResult(json);
    } catch (e: any) {
      setResult({ error: e.message });
    } finally {
      setPending(false);
    }
  }

  const rpcResult = result?.result;
  const outputText: string = rpcResult?.content?.[0]?.text ?? (result ? JSON.stringify(result.error ?? result, null, 2) : '');
  let prettyOutput = outputText;
  try { prettyOutput = JSON.stringify(JSON.parse(outputText), null, 2); } catch { /* keep text */ }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#ec7211', width: 30, height: 30, borderRadius: 8 }}><Icon name="plug" size={16} /></span> MCP Console</div>
          <div className="page-subtitle">One MCP server exposes every mock system to AI agents: <b>{toolCount} tools</b> over Streamable HTTP (JSON-RPC 2.0, stateless) — no SDK or session required. Every tool is a thin wrapper over the same PostgreSQL-backed services that power the UI and REST API.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => setShowInstructions((v) => !v)}><Icon name="info" /> Server instructions</button>
        </div>
      </div>

      <div className="card mb-16">
        <div className="card-body">
          <div className="row wrap" style={{ alignItems: 'center', gap: 8 }}>
            <Badge tone="green" dot>Server online</Badge>
            <Badge tone="blue">Streamable HTTP</Badge>
            <Badge tone="purple">JSON-RPC 2.0</Badge>
            <Badge tone="amber"><Icon name="key" size={11} /> Bearer API key required</Badge>
            <Badge>Stateless</Badge>
            <Badge outline>v{version}</Badge>
            <Badge outline>Protocols: {protocols.join(', ')}</Badge>
          </div>
          {auth && (
            <div className="row wrap mt-8" style={{ gap: 8 }}>
              <span className="small muted">Authenticated as <b>{auth.owner?.name || auth.key.ownerEmail}</b> with key <b>{auth.key.name}</b> <span className="mono">({auth.key.prefix}…)</span> — granted scopes:</span>
              {auth.scopes.slice(0, 8).map((s) => <Badge key={s} tone={s === '*' || s === 'admin' ? 'red' : s.endsWith(':*') ? 'blue' : 'teal'}>{s}</Badge>)}
              {auth.scopes.length > 8 && <Badge outline title={auth.scopes.join(', ')}>+{auth.scopes.length - 8} more</Badge>}
              <span className="tiny muted">· tools/list below is filtered by these scopes. Manage keys in <a href="/api-keys">API Keys</a>.</span>
            </div>
          )}
          <div className="row wrap mt-12">
            <div className="endpoint-box grow" style={{ minWidth: 260 }}>
              <span style={{ color: '#ffb84d', fontWeight: 700 }}>POST</span>
              <span>{origin}/api/mcp</span>
            </div>
            <button className="btn" onClick={() => copy(`${origin}/api/mcp`, 'Endpoint URL copied')}><Icon name="copy" /> Copy URL</button>
          </div>
          {showInstructions && (
            <div className="mt-12">
              <div className="tiny strong muted mb-8" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>Instructions returned in the MCP initialize response</div>
              <pre className="code" style={{ whiteSpace: 'pre-wrap' }}>{instructions}</pre>
            </div>
          )}
        </div>
      </div>

      <div className="dash-grid mb-16">
        <div className="card">
          <div className="card-header"><div className="card-title"><Icon name="plug" size={15} style={{ color: '#ec7211' }} /> Connect an AI agent</div></div>
          <div className="card-body">
            <div className="seg" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
              {[['http', 'Remote HTTP'], ['stdio', 'Claude Desktop / Cursor'], ['opencode', 'OpenCode'], ['curl', 'curl']].map(([k, label]) => (
                <button key={k} className={configTab === k ? 'active' : ''} onClick={() => setConfigTab(k)}>{label}</button>
              ))}
            </div>
            <pre className="code" style={{ maxHeight: 260 }}>{buildConfig(configTab, origin)}</pre>
            <div className="row-between mt-8">
              <span className="tiny muted">Replace <span className="mono">&lt;YOUR_API_KEY&gt;</span> with a key (this session uses <span className="mono">{auth?.key.prefix}…</span>). {configTab === 'stdio' ? 'The stdio bridge forwards MCP_API_KEY as an Authorization header and proxies newline-delimited JSON-RPC from stdin — replace the script path with the absolute path on your machine.' : configTab === 'http' ? 'Works with any MCP client that supports Streamable HTTP (MCP spec 2025-03-26+). Requests without a valid key get HTTP 401.' : configTab === 'opencode' ? 'Add to opencode.json in your project root (or ~/.config/opencode/opencode.json).' : 'Both calls require the Authorization header; without it the endpoint returns HTTP 401.'}</span>
              <button className="btn btn-sm" onClick={() => copy(buildConfig(configTab, origin), 'Configuration copied')}><Icon name="copy" /> Copy</button>
            </div>
          </div>
        </div>

        <div className="card" ref={playgroundRef} id="playground">
          <div className="card-header"><div className="card-title"><Icon name="play" size={15} style={{ color: 'var(--blue-600)' }} /> Tool playground</div><Badge tone="blue">tools/call</Badge></div>
          <div className="card-body">
            <div className="field mb-12">
              <label className="field-label">Tool</label>
              <select className="select" value={selectedTool} onChange={(e) => pickTool(e.target.value)}>
                {catalog.map((g) => (
                  <optgroup key={g.group} label={g.group}>
                    {g.tools.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
                  </optgroup>
                ))}
              </select>
              {tool && <div className="field-hint">{tool.description}</div>}
            </div>
            {props.length === 0 ? <div className="small muted mb-12">This tool takes no arguments. Run it to see the response.</div> : (
              <div className="form-grid" style={{ marginBottom: 12 }}>
                {props.map(([key, schema, required]) => {
                  const type = schema.type || (schema.anyOf ? schema.anyOf.find((x: any) => x.type !== 'null')?.type : 'string') || 'string';
                  const label = `${key}${required.includes(key) ? ' *' : ''}`;
                  const desc = schema.description || '';
                  const common = { value: values[key] ?? '', onChange: (e: any) => setValues({ ...values, [key]: e.target.value }) };
                  return (
                    <div key={key} className="field">
                      <label className="field-label">{label}{schema.enum && <Badge outline>{schema.enum.join(' | ')}</Badge>}</label>
                      {schema.enum ? (
                        <select className="select input-sm" {...common}><option value="">(default)</option>{schema.enum.map((o: string) => <option key={o} value={o}>{o}</option>)}</select>
                      ) : type === 'boolean' ? (
                        <label className="checkbox-row"><input type="checkbox" checked={Boolean(values[key])} onChange={(e) => setValues({ ...values, [key]: e.target.checked })} /> {desc || key}</label>
                      ) : ['description', 'body', 'content', 'notes', 'resolutionNotes', 'query'].includes(key) && !key.toLowerCase().includes('email') ? (
                        <textarea className="textarea" style={{ minHeight: 64 }} placeholder={desc} {...common} />
                      ) : type === 'array' ? (
                        <input className="input input-sm" placeholder={`${desc || key} (comma-separated)`} {...common} />
                      ) : type === 'integer' || type === 'number' ? (
                        <input type="number" className="input input-sm" placeholder={desc || key} {...common} />
                      ) : (
                        <input className="input input-sm" placeholder={desc || key} {...common} />
                      )}
                      {schema.enum && desc && <div className="field-hint">{desc}</div>}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="row">
              <button className="btn btn-primary" onClick={run} disabled={pending}><Icon name="play" /> {pending ? 'Running…' : `Run ${selectedTool}`}</button>
              <button className="btn" onClick={() => { setValues({}); setResult(null); }} disabled={pending}>Reset</button>
            </div>

            {result && (
              <div className="mt-16">
                <div className="row-between mb-8">
                  <div className="row">
                    <span className="strong small">Response</span>
                    {rpcResult ? (rpcResult.isError ? <Badge tone="red" dot>isError: true</Badge> : <Badge tone="green" dot>Success</Badge>) : <Badge tone="red" dot>RPC error</Badge>}
                    {rpcResult && !rpcResult.isError && rpcResult.structuredContent && <Badge tone="blue">structuredContent + text</Badge>}
                  </div>
                  <button className="btn btn-sm" onClick={() => copy(prettyOutput, 'Response copied')}><Icon name="copy" /> Copy</button>
                </div>
                <pre className="code" style={{ maxHeight: 360 }}>{prettyOutput}</pre>
                {requestJson && (
                  <details className="mt-8">
                    <summary className="small strong" style={{ cursor: 'pointer', color: 'var(--ink-600)' }}>Request JSON-RPC envelope</summary>
                    <pre className="code mt-8">{requestJson}</pre>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="section-title"><Icon name="list" size={16} /> Tool catalog <span className="pill">{toolCount} tools · {catalog.length} groups</span></div>
      <div className="mcp-grid">
        <div className="card">
          <div className="card-body" style={{ padding: 8 }}>
            <button className={cn('mcp-group-btn', activeGroup === 'All' && 'active')} onClick={() => setActiveGroup('All')}><span>All groups</span><span className="pill">{toolCount}</span></button>
            {catalog.map((g) => (
              <button key={g.group} className={cn('mcp-group-btn', activeGroup === g.group && 'active')} onClick={() => setActiveGroup(g.group)}>
                <span className="row" style={{ gap: 7 }}><span style={{ width: 8, height: 8, borderRadius: 2, background: GROUP_COLORS[g.group] || '#5f6b7a', display: 'inline-block' }} />{g.group}</span>
                <span className="pill">{g.tools.length}</span>
              </button>
            ))}
            <div className="divider" />
            <div className="tiny muted" style={{ padding: '0 8px 6px', lineHeight: 1.5 }}>Every tool is also reachable through the REST API used by the UI. Read-only tools are safe to call freely; destructive tools are flagged.</div>
          </div>
        </div>

        <div>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="search-box"><Icon name="search" /><input className="input input-sm" placeholder={`Search ${toolCount} tools by name or description…`} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          </div></div>
          {visibleGroups.length === 0 && <div className="card"><div className="empty">No tools match “{search}”.</div></div>}
          {visibleGroups.map((g) => (
            <div key={g.group} className="mb-16">
              <div className="row wrap mb-8" style={{ gap: 8 }}>
                <span className="strong" style={{ fontSize: 14.5 }}>{g.group}</span>
                <span className="tiny muted">{g.blurb}</span>
                <span className="pill">{g.tools.length} tool{g.tools.length === 1 ? '' : 's'}</span>
              </div>
              {g.tools.map((t) => (
                <div key={t.name} className="tool-item">
                  <div className="tool-head" onClick={() => setExpanded(expanded === t.name ? null : t.name)}>
                    <Icon name={expanded === t.name ? 'chevronDown' : 'chevronRight'} size={14} style={{ color: 'var(--ink-400)', flex: 'none' }} />
                    <span className="tool-name grow truncate">{t.name}</span>
                    {t.readOnly && <Badge tone="green">read-only</Badge>}
                    {t.destructive && <Badge tone="red">destructive</Badge>}
                    <Badge outline title="Required API-key scope">{t.scope}</Badge>
                    <button className="btn btn-sm btn-primary" onClick={(e) => { e.stopPropagation(); pickTool(t.name); }}>Try it</button>
                  </div>
                  {expanded === t.name && (
                    <div className="tool-body">
                      <div className="row wrap mb-8" style={{ gap: 6 }}><span className="strong small">{t.title}</span></div>
                      <div className="tool-desc" style={{ paddingTop: 0 }}>{t.description}</div>
                      <div className="tiny strong muted mb-8" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>Input schema (JSON Schema)</div>
                      <pre className="code" style={{ maxHeight: 300 }}>{JSON.stringify(t.inputSchema, null, 2)}</pre>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
