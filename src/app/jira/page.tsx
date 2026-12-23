'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateShort, fmtDateTime, fmtRelative } from '@/lib/format';

const STATUSES = ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'];
const TYPES = ['Task', 'Bug', 'Story', 'Epic', 'Incident', 'Sub-task'];
const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
const TRANSITIONS: Record<string, string[]> = {
  'To Do': ['In Progress', 'Blocked', 'Done'],
  'In Progress': ['In Review', 'Blocked', 'To Do', 'Done'],
  'In Review': ['Done', 'In Progress', 'Blocked'],
  'Blocked': ['In Progress', 'To Do'],
  'Done': ['In Progress', 'To Do'],
};
const STATUS_TONE: Record<string, 'gray' | 'blue' | 'purple' | 'red' | 'green'> = { 'To Do': 'gray', 'In Progress': 'blue', 'In Review': 'purple', 'Blocked': 'red', 'Done': 'green' };
const TYPE_TONE: Record<string, 'gray' | 'blue' | 'purple' | 'red' | 'green' | 'teal'> = { Task: 'blue', Bug: 'red', Story: 'green', Epic: 'purple', Incident: 'red', 'Sub-task': 'teal' };
const PROJECT_COLORS = ['#0052cc', '#6554c0', '#de350b', '#00875a', '#b7950b', '#0b7a80'];

function JiraPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const [tab, setTab] = useState<'issues' | 'board' | 'projects'>('issues');
  const [projects, setProjects] = useState<any[]>([]);
  const [sprints, setSprints] = useState<any[]>([]);
  const [data, setData] = useState<{ total: number; issues: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [filters, setFilters] = useState({ project: '', status: '', assignee: '', type: '', priority: '', q: '' });
  const [qInput, setQInput] = useState('');
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [issue, setIssue] = useState<any>(null);
  const [issueLoading, setIssueLoading] = useState(false);
  const [comment, setComment] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // Initial filters from URL
  useEffect(() => {
    const p = sp.get('project');
    const key = sp.get('issue');
    if (p) setFilters((f) => ({ ...f, project: p.toUpperCase() }));
    if (key) setOpenKey(key.toUpperCase());
  }, [sp]);

  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.q === qInput ? f : { ...f, q: qInput })), 250);
    return () => clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    api('/api/jira/projects').then(setProjects).catch((e) => setError(e.message));
    api('/api/jira/sprints').then(setSprints).catch(() => {});
  }, [tick]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api(`/api/jira/issues${qs({ ...filters, limit: 100 })}`)
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filters, tick]);

  const loadIssue = useCallback(async (key: string) => {
    setIssueLoading(true);
    try {
      const res = await api(`/api/jira/issues/${key}`);
      setIssue(res);
    } catch (e: any) {
      toast.push(e.message, 'error');
      setIssue(null);
    } finally {
      setIssueLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (openKey) loadIssue(openKey);
    else setIssue(null);
  }, [openKey, loadIssue, tick]);

  async function transition(key: string, status: string) {
    try {
      await api(`/api/jira/issues/${key}/transitions`, { method: 'POST', body: { status, actor: email } });
      toast.push(`${key} moved to ${status}`, 'success');
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function patchIssue(key: string, patch: Record<string, unknown>, successMessage = 'Issue updated') {
    try {
      await api(`/api/jira/issues/${key}`, { method: 'PATCH', body: { ...patch, actor: email } });
      toast.push(successMessage, 'success');
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function addComment() {
    if (!issue || !comment.trim()) return;
    try {
      await api(`/api/jira/issues/${issue.key}/comments`, { method: 'POST', body: { body: comment, author: email } });
      setComment('');
      toast.push('Comment added', 'success');
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function deleteIssue(key: string) {
    if (!window.confirm(`Permanently delete ${key}? This cannot be undone.`)) return;
    try {
      await api(`/api/jira/issues/${key}`, { method: 'DELETE' });
      toast.push(`${key} deleted`, 'success');
      setOpenKey(null);
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function dropOn(status: string) {
    const key = dragging;
    setDragging(null);
    setDragOver(null);
    if (!key) return;
    const current = data?.issues.find((i) => i.key === key);
    if (!current || current.status === status) return;
    if (!(TRANSITIONS[current.status] || []).includes(status)) {
      toast.push(`Cannot move ${key} from "${current.status}" to "${status}". Allowed: ${(TRANSITIONS[current.status] || []).join(', ')}`, 'error');
      return;
    }
    await transition(key, status);
  }

  const grouped = useMemo(() => {
    const map: Record<string, any[]> = Object.fromEntries(STATUSES.map((s) => [s, []]));
    for (const i of data?.issues || []) (map[i.status] ||= []).push(i);
    return map;
  }, [data]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const selectedProject = projects.find((p) => p.key === filters.project);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#0052cc', width: 30, height: 30, borderRadius: 8 }}><Icon name="ticket" size={16} /></span> Jira</div>
          <div className="page-subtitle">Projects, sprints, issues, workflow transitions and comments. Drag cards on the board to transition issues — the same workflow rules the MCP tools enforce.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setProjectOpen(true)}><Icon name="plus" /> New project</button>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" /> Create issue</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="tabs">
        <button className={cn('tab', tab === 'issues' && 'active')} onClick={() => setTab('issues')}><Icon name="list" size={14} /> Issues <span className="count">{data?.total ?? '…'}</span></button>
        <button className={cn('tab', tab === 'board' && 'active')} onClick={() => setTab('board')}><Icon name="columns" size={14} /> Board</button>
        <button className={cn('tab', tab === 'projects' && 'active')} onClick={() => setTab('projects')}><Icon name="grid" size={14} /> Projects <span className="count">{projects.length}</span></button>
      </div>

      {tab !== 'projects' && (
        <div className="card mb-12">
          <div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 240 }}>
                <Icon name="search" />
                <input className="input input-sm" placeholder="Search issues…" value={qInput} onChange={(e) => setQInput(e.target.value)} />
              </div>
              <select className="select input-sm" style={{ width: 160 }} value={filters.project} onChange={(e) => setFilters({ ...filters, project: e.target.value })}>
                <option value="">All projects</option>
                {projects.map((p) => <option key={p.key} value={p.key}>{p.key} — {p.name}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 130 }} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
                <option value="">Any status</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 165 }} value={filters.assignee} onChange={(e) => setFilters({ ...filters, assignee: e.target.value })}>
                <option value="">Any assignee</option>
                <option value={email}>Assigned to me</option>
                <option value="unassigned">Unassigned</option>
                {users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 110 }} value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
                <option value="">Any type</option>
                {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 115 }} value={filters.priority} onChange={(e) => setFilters({ ...filters, priority: e.target.value })}>
                <option value="">Any priority</option>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              {activeFilterCount > 0 && (
                <button className="btn btn-sm btn-ghost" onClick={() => { setFilters({ project: '', status: '', assignee: '', type: '', priority: '', q: '' }); setQInput(''); }}>
                  <Icon name="close" /> Clear filters
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'issues' && (
        <div className="card">
          {loading && !data ? <Loading /> : !data || data.issues.length === 0 ? (
            <EmptyState icon="ticket" title="No issues match these filters" hint="Try clearing filters or create a new issue." action={<button className="btn btn-primary" onClick={() => setCreateOpen(true)}><Icon name="plus" /> Create issue</button>} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th style={{ width: 92 }}>Key</th><th style={{ width: 84 }}>Type</th><th>Summary</th><th style={{ width: 120 }}>Status</th><th style={{ width: 90 }}>Priority</th><th style={{ width: 170 }}>Assignee</th><th style={{ width: 150 }}>Sprint</th><th style={{ width: 90 }}>Updated</th></tr>
                </thead>
                <tbody>
                  {data.issues.map((i: any) => (
                    <tr key={i.key} className={cn('clickable', openKey === i.key && 'selected')} onClick={() => setOpenKey(i.key)}>
                      <td><span className="id-chip">{i.key}</span></td>
                      <td><Badge tone={TYPE_TONE[i.issueType] || 'gray'}>{i.issueType}</Badge></td>
                      <td>
                        <div className="cell-main">{i.summary}</div>
                        {i.labels?.length > 0 && <div className="mt-4">{i.labels.map((l: string) => <span key={l} className="tag">{l}</span>)}</div>}
                      </td>
                      <td><Badge tone={STATUS_TONE[i.status] || 'gray'} dot>{i.status}</Badge></td>
                      <td><span className={`priority prio-${i.priority}`}>{i.priority}</span></td>
                      <td>
                        {i.assignee ? (
                          <div className="row" style={{ gap: 7 }}>
                            <Avatar name={i.assignee.name} color={users.find((u) => u.email === i.assignee.email)?.avatarColor} size="sm" />
                            <span className="truncate small">{i.assignee.name}</span>
                          </div>
                        ) : <span className="muted small">Unassigned</span>}
                      </td>
                      <td className="small muted">{i.sprintName || '—'}</td>
                      <td className="small muted nowrap">{fmtRelative(i.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'board' && (
        <>
          {loading && !data ? <Loading /> : (
            <div className="board">
              {STATUSES.map((status) => (
                <div
                  key={status}
                  className="board-col"
                  style={dragOver === status ? { background: '#dbe9f8', boxShadow: 'inset 0 0 0 2px #0972d3' } : undefined}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(status); }}
                  onDragLeave={() => setDragOver((s) => (s === status ? null : s))}
                  onDrop={(e) => { e.preventDefault(); dropOn(status); }}
                >
                  <div className="board-col-head">
                    <Badge tone={STATUS_TONE[status]} dot>{status}</Badge>
                    <span className="board-count">{grouped[status]?.length || 0}</span>
                  </div>
                  {(grouped[status] || []).map((i: any) => (
                    <button
                      key={i.key}
                      className="board-card"
                      draggable
                      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragging(i.key); }}
                      onDragEnd={() => { setDragging(null); setDragOver(null); }}
                      onClick={() => setOpenKey(i.key)}
                      style={dragging === i.key ? { opacity: 0.45 } : undefined}
                    >
                      <div className="row-between">
                        <span className="id-chip">{i.key}</span>
                        <span className={`priority prio-${i.priority}`}>{i.priority}</span>
                      </div>
                      <div className="summary">{i.summary}</div>
                      <div className="row-between">
                        <Badge tone={TYPE_TONE[i.issueType] || 'gray'}>{i.issueType}</Badge>
                        <div className="row" style={{ gap: 5 }}>
                          {i.storyPoints != null && <span className="pill">{i.storyPoints} pts</span>}
                          {i.assignee && <Avatar name={i.assignee.name} color={users.find((u) => u.email === i.assignee.email)?.avatarColor} size="sm" title={i.assignee.name} />}
                        </div>
                      </div>
                    </button>
                  ))}
                  {(grouped[status] || []).length === 0 && <div className="tiny muted" style={{ padding: '6px 6px 10px' }}>Drop issues here</div>}
                </div>
              ))}
            </div>
          )}
          <div className="small muted mt-8">Tip: drag a card to another column to transition it. Invalid transitions are rejected by the workflow.</div>
        </>
      )}

      {tab === 'projects' && (
        <div className="service-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
          {projects.map((p) => (
            <div key={p.key} className="card">
              <div className="card-body">
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <span className="sp-site-sq" style={{ background: p.color }}>{p.key.slice(0, 2)}</span>
                  <div className="grow">
                    <div className="row" style={{ gap: 6 }}><span className="strong" style={{ fontSize: 15 }}>{p.name}</span><span className="id-chip">{p.key}</span></div>
                    <div className="small muted">Lead: {p.lead?.name || '—'}</div>
                  </div>
                </div>
                <p className="small muted mt-8" style={{ minHeight: 38 }}>{p.description}</p>
                <div className="row wrap mt-12" style={{ gap: 6 }}>
                  <Badge tone="blue">{p.openCount} open</Badge>
                  <Badge tone="green">{p.doneCount} done</Badge>
                  <Badge>{p.issueCount} total</Badge>
                  {p.activeSprints > 0 && <Badge tone="purple">{p.activeSprints} active sprint</Badge>}
                </div>
                <div className="row mt-12">
                  <button className="btn btn-sm btn-primary" onClick={() => { setFilters({ ...filters, project: p.key, status: '', assignee: '', type: '', priority: '', q: '' }); setQInput(''); setTab('issues'); }}>View issues</button>
                  <button className="btn btn-sm" onClick={() => { setFilters({ ...filters, project: p.key }); setTab('board'); }}>Open board</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {openKey && (
        <Drawer
          onClose={() => setOpenKey(null)}
          header={
            issue ? (
              <div className="grow">
                <div className="crumbs" style={{ marginBottom: 4 }}>
                  <span>{issue.projectKey}</span><Icon name="chevronRight" /><span>{issue.issueType}</span>
                  <span className="id-chip" style={{ marginLeft: 4 }}>{issue.key}</span>
                </div>
                <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{issue.summary}</div>
              </div>
            ) : <div className="strong">Loading issue…</div>
          }
          footer={issue ? (
            <>
              <button className="btn btn-danger" onClick={() => deleteIssue(issue.key)}><Icon name="trash" /> Delete issue</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setOpenKey(null)}>Close</button>
            </>
          ) : undefined}
        >
          {issueLoading && !issue && <Loading />}
          {issue && (
            <div className="col gap-16">
              <div className="row wrap" style={{ gap: 8 }}>
                <select className="select input-sm" style={{ width: 150 }} value={issue.status} onChange={(e) => transition(issue.key, e.target.value)} title="Transition status">
                  {[issue.status, ...(TRANSITIONS[issue.status] || [])].filter((v, i, a) => a.indexOf(v) === i).map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select className="select input-sm" style={{ width: 180 }} value={issue.assigneeEmail || ''} onChange={(e) => patchIssue(issue.key, { assigneeEmail: e.target.value || null }, 'Assignee updated')} title="Assignee">
                  <option value="">Unassigned</option>
                  {users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}
                </select>
                <select className="select input-sm" style={{ width: 120 }} value={issue.priority} onChange={(e) => patchIssue(issue.key, { priority: e.target.value }, 'Priority updated')} title="Priority">
                  {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <Badge tone={TYPE_TONE[issue.issueType] || 'gray'}>{issue.issueType}</Badge>
                <span className="spacer" />
                <span className="small muted">Updated {fmtRelative(issue.updatedAt)}</span>
              </div>

              <div>
                <div className="section-title" style={{ fontSize: 13 }}>Description</div>
                <div className="desc-block">{issue.description || <span className="muted">No description provided.</span>}</div>
              </div>

              <div className="card">
                <div className="card-body">
                  <dl className="kv">
                    <dt>Project</dt><dd>{issue.projectName} ({issue.projectKey})</dd>
                    <dt>Assignee</dt><dd>{issue.assignee ? `${issue.assignee.name} · ${issue.assignee.email}` : 'Unassigned'}</dd>
                    <dt>Reporter</dt><dd>{issue.reporter ? `${issue.reporter.name} · ${issue.reporter.email}` : '—'}</dd>
                    <dt>Sprint</dt><dd>{issue.sprintName || 'Backlog'}</dd>
                    <dt>Story points</dt><dd>{issue.storyPoints ?? '—'}</dd>
                    <dt>Due date</dt><dd>{issue.dueDate ? <span className={cn(issue.dueDate < new Date().toISOString().slice(0, 10) && issue.status !== 'Done' && 'strong')} style={issue.dueDate < new Date().toISOString().slice(0, 10) && issue.status !== 'Done' ? { color: 'var(--red-600)' } : undefined}>{fmtDateShort(issue.dueDate)}{issue.dueDate < new Date().toISOString().slice(0, 10) && issue.status !== 'Done' ? ' · overdue' : ''}</span> : '—'}</dd>
                    <dt>Labels</dt><dd>{issue.labels?.length ? issue.labels.map((l: string) => <span key={l} className="tag">{l}</span>) : '—'}</dd>
                    {issue.parentKey && (<><dt>Parent</dt><dd><span className="id-chip">{issue.parentKey}</span></dd></>)}
                    {issue.resolution && (<><dt>Resolution</dt><dd>{issue.resolution}</dd></>)}
                    <dt>Created</dt><dd>{fmtDateTime(issue.createdAt)}</dd>
                    {issue.subtasks?.length > 0 && (
                      <><dt>Sub-tasks</dt><dd>{issue.subtasks.map((s: any) => <div key={s.key}><span className="id-chip" style={{ marginRight: 6 }}>{s.key}</span>{s.summary} <Badge tone={STATUS_TONE[s.status]}>{s.status}</Badge></div>)}</dd></>
                    )}
                  </dl>
                </div>
              </div>

              <div>
                <div className="section-title" style={{ fontSize: 13 }}><Icon name="chat" size={14} /> Comments ({issue.comments.length})</div>
                {issue.comments.length === 0 && <div className="small muted">No comments yet.</div>}
                {issue.comments.map((c: any) => (
                  <div key={c.id} className="comment">
                    <Avatar name={c.author.name} color={users.find((u) => u.email === c.authorEmail)?.avatarColor} size="sm" />
                    <div className="grow">
                      <div className="row" style={{ gap: 6 }}><span className="strong small">{c.author.name}</span><span className="tiny muted">{fmtRelative(c.createdAt)}</span></div>
                      <div className="comment-body">{c.body}</div>
                    </div>
                  </div>
                ))}
                <div className="mt-8">
                  <textarea className="textarea" style={{ minHeight: 70 }} placeholder="Add a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
                  <div className="row mt-8" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm btn-primary" onClick={addComment} disabled={!comment.trim()}><Icon name="send" /> Add comment</button>
                  </div>
                </div>
              </div>

              <div>
                <div className="section-title" style={{ fontSize: 13 }}><Icon name="history" size={14} /> History</div>
                {issue.history.map((h: any) => (
                  <div key={h.id} className="history-line">
                    <Avatar name={h.actor?.name || 'System'} size="sm" color={users.find((u) => u.email === h.actorEmail)?.avatarColor} />
                    <span><b>{h.actor?.name || 'System'}</b> {h.field === 'created' ? 'created this issue' : <>changed <b>{h.field}</b>{h.fromValue ? <> from <span className="pill">{h.fromValue}</span></> : null} to <span className="pill">{h.toValue || 'none'}</span></>}</span>
                    <span className="tiny muted">· {fmtRelative(h.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Drawer>
      )}

      {createOpen && (
        <CreateIssueModal
          projects={projects}
          sprints={sprints}
          users={users}
          defaultProject={filters.project || projects[0]?.key || ''}
          defaultReporter={email}
          onClose={() => setCreateOpen(false)}
          onCreated={(key: string) => { setCreateOpen(false); refresh(); setOpenKey(key); }}
        />
      )}

      {projectOpen && (
        <CreateProjectModal onClose={() => setProjectOpen(false)} onCreated={(key: string) => { setProjectOpen(false); refresh(); setFilters({ ...filters, project: key }); setTab('issues'); }} />
      )}
    </div>
  );
}

function CreateIssueModal({ projects, sprints, users, defaultProject, defaultReporter, onClose, onCreated }: any) {
  const toast = useToast();
  const [form, setForm] = useState({ project: defaultProject, issueType: 'Task', priority: 'Medium', summary: '', description: '', assigneeEmail: '', reporterEmail: defaultReporter, labels: '', sprintId: '', storyPoints: '', dueDate: '', parentKey: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const projectSprints = sprints.filter((s: any) => s.projectKey === form.project);

  async function submit() {
    if (!form.summary.trim()) { setErr('Summary is required'); return; }
    setBusy(true);
    setErr(null);
    try {
      const created = await api('/api/jira/issues', {
        method: 'POST',
        body: {
          project: form.project, issueType: form.issueType, priority: form.priority, summary: form.summary, description: form.description,
          assigneeEmail: form.assigneeEmail || null, reporterEmail: form.reporterEmail, labels: form.labels.split(',').map((s) => s.trim()).filter(Boolean),
          sprintId: form.sprintId ? Number(form.sprintId) : null, storyPoints: form.storyPoints !== '' ? Number(form.storyPoints) : null,
          dueDate: form.dueDate || null, parentKey: form.parentKey || null,
        },
      });
      toast.push(`Created ${created.key}`, 'success');
      onCreated(created.key);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Create issue" size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field"><label className="field-label">Project</label>
            <select className="select" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value, sprintId: '' })}>
              {projects.map((p: any) => <option key={p.key} value={p.key}>{p.key} — {p.name}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Issue type</label>
            <select className="select" value={form.issueType} onChange={(e) => setForm({ ...form, issueType: e.target.value })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Priority</label>
            <select className="select" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select>
          </div>
        </div>
        <div className="field"><label className="field-label">Summary *</label><input className="input" value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} placeholder="What needs to be done?" autoFocus /></div>
        <div className="field"><label className="field-label">Description</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Add details, acceptance criteria, links…" /></div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Assignee</label>
            <select className="select" value={form.assigneeEmail} onChange={(e) => setForm({ ...form, assigneeEmail: e.target.value })}>
              <option value="">Unassigned</option>
              {users.map((u: any) => <option key={u.email} value={u.email}>{u.name}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Sprint</label>
            <select className="select" value={form.sprintId} onChange={(e) => setForm({ ...form, sprintId: e.target.value })}>
              <option value="">Backlog</option>
              {projectSprints.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Due date</label><input type="date" className="input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Story points</label><input type="number" min={0} className="input" value={form.storyPoints} onChange={(e) => setForm({ ...form, storyPoints: e.target.value })} placeholder="e.g. 3" /></div>
          <div className="field"><label className="field-label">Labels</label><input className="input" value={form.labels} onChange={(e) => setForm({ ...form, labels: e.target.value })} placeholder="comma, separated" /></div>
          <div className="field"><label className="field-label">Parent key</label><input className="input" value={form.parentKey} onChange={(e) => setForm({ ...form, parentKey: e.target.value.toUpperCase() })} placeholder="e.g. OPS-142" /></div>
        </div>
      </div>
    </Modal>
  );
}

function CreateProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (key: string) => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ key: '', name: '', description: '', color: PROJECT_COLORS[0] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      const p = await api('/api/jira/projects', { method: 'POST', body: form });
      toast.push(`Project ${p.key} created`, 'success');
      onCreated(p.key);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Create project" onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create project'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Key *</label><input className="input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase() })} placeholder="e.g. GROW" maxLength={10} /></div>
          <div className="field"><label className="field-label">Color</label>
            <div className="row" style={{ gap: 6 }}>{PROJECT_COLORS.map((c) => <button key={c} onClick={() => setForm({ ...form, color: c })} style={{ width: 24, height: 24, borderRadius: 6, background: c, border: form.color === c ? '2px solid #0f141a' : '2px solid transparent', cursor: 'pointer' }} aria-label={c} />)}</div>
          </div>
        </div>
        <div className="field"><label className="field-label">Name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Project name" /></div>
        <div className="field"><label className="field-label">Description</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
      </div>
    </Modal>
  );
}

export default function JiraPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <JiraPage />
    </Suspense>
  );
}
