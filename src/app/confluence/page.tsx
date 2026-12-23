'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, Markdown, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateTime, fmtRelative } from '@/lib/format';

const STATUS_TONE: Record<string, 'green' | 'amber' | 'gray'> = { current: 'green', draft: 'amber', archived: 'gray' };

function ConfluencePage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const [spaces, setSpaces] = useState<any[]>([]);
  const [spaceKey, setSpaceKey] = useState('');
  const [pages, setPages] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [page, setPage] = useState<any>(null);
  const [tab, setTab] = useState<'page' | 'comments' | 'history'>('page');
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [editor, setEditor] = useState<null | { id?: number; space: string; parentId: number | null; title: string; body: string; status: string; comment: string }>(null);
  const [comment, setComment] = useState('');
  const [versionView, setVersionView] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const initRef = useRef(false);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    api('/api/docs/spaces').then((list) => {
      setSpaces(list);
      if (!initRef.current) {
        initRef.current = true;
        setSpaceKey(list.find((s: any) => s.key === 'ENG')?.key || list[0]?.key || '');
        const pid = sp.get('page');
        if (pid) setSelectedId(Number(pid));
      }
    }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);

  useEffect(() => {
    if (!spaceKey) return;
    api(`/api/docs/pages${qs({ space: spaceKey })}`).then(setPages).catch((e) => setError(e.message));
  }, [spaceKey, tick]);

  const loadPage = useCallback(async (id: number) => {
    setPageLoading(true);
    try {
      const p = await api(`/api/docs/pages/${id}`);
      setPage(p);
      setError(null);
    } catch (e: any) {
      toast.push(e.message, 'error');
      setPage(null);
    } finally {
      setPageLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (selectedId != null) loadPage(selectedId);
    else setPage(null);
  }, [selectedId, loadPage, tick]);

  // When selecting a page from another space, switch the sidebar space
  useEffect(() => {
    if (page && page.spaceKey && page.spaceKey !== spaceKey) setSpaceKey(page.spaceKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page?.spaceKey]);

  const tree = useMemo(() => {
    const byParent = new Map<number | null, any[]>();
    for (const p of pages) {
      const k = p.parentId ?? null;
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k)!.push(p);
    }
    const out: { page: any; depth: number }[] = [];
    const walk = (parent: number | null, depth: number) => {
      for (const p of byParent.get(parent) || []) {
        out.push({ page: p, depth });
        walk(p.id, depth + 1);
      }
    };
    walk(null, 0);
    // include orphans (parent not in list)
    const seen = new Set(out.map((o) => o.page.id));
    for (const p of pages) if (!seen.has(p.id)) out.push({ page: p, depth: 0 });
    return out;
  }, [pages]);

  function selectSpace(key: string) {
    setSpaceKey(key);
    setSelectedId(null);
    setPage(null);
  }

  function openCreate(parentId: number | null = null) {
    setEditorError(null);
    setEditor({ space: page?.spaceKey || spaceKey, parentId, title: '', body: '', status: 'current', comment: '' });
  }

  function openEdit() {
    if (!page) return;
    setEditorError(null);
    setEditor({ id: page.id, space: page.spaceKey, parentId: page.parentId, title: page.title, body: page.body, status: page.status, comment: '' });
  }

  async function savePage() {
    if (!editor) return;
    if (!editor.title.trim()) { setEditorError('Title is required'); return; }
    setBusy(true); setEditorError(null);
    try {
      let saved;
      if (editor.id) {
        saved = await api(`/api/docs/pages/${editor.id}`, { method: 'PATCH', body: { title: editor.title, body: editor.body, status: editor.status, actor: email, comment: editor.comment } });
        toast.push(`Page saved as version ${saved.version}`, 'success');
      } else {
        saved = await api('/api/docs/pages', { method: 'POST', body: { space: editor.space, title: editor.title, body: editor.body, parentId: editor.parentId, status: editor.status, author: email } });
        toast.push('Page created', 'success');
        setSpaceKey(saved.spaceKey);
      }
      setEditor(null);
      setSelectedId(saved.id);
      setTab('page');
      refresh();
    } catch (e: any) { setEditorError(e.message); } finally { setBusy(false); }
  }

  async function deletePage() {
    if (!page || !window.confirm(`Delete "${page.title}"? Comments and version history will be removed.`)) return;
    try {
      await api(`/api/docs/pages/${page.id}`, { method: 'DELETE' });
      toast.push('Page deleted', 'success');
      setSelectedId(null);
      setPage(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function addComment() {
    if (!page || !comment.trim()) return;
    try {
      await api(`/api/docs/pages/${page.id}/comments`, { method: 'POST', body: { body: comment, author: email } });
      setComment('');
      toast.push('Comment added', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function viewVersion(version: number) {
    if (!page) return;
    try {
      const v = await api(`/api/docs/pages/${page.id}/versions/${version}`);
      setVersionView(v);
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const activeSpace = spaces.find((s) => s.key === spaceKey);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#1868db', width: 30, height: 30, borderRadius: 8 }}><Icon name="doc" size={16} /></span> Confluence</div>
          <div className="page-subtitle">Team documentation: spaces, Markdown pages with version history, child pages and comments. Edits create a new version you can inspect and compare.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => openCreate(null)} disabled={!spaceKey}><Icon name="plus" /> New page</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="docs-layout">
        <div className="col gap-16">
          <div className="card">
            <div className="card-header"><div className="card-title">Spaces</div><span className="tiny muted">{spaces.length}</span></div>
            <div className="card-body" style={{ padding: 8 }}>
              <div className="docs-nav">
                {spaces.map((s) => (
                  <button key={s.key} className={cn('sp-site-btn', spaceKey === s.key && 'active')} onClick={() => selectSpace(s.key)}>
                    <span className="sp-site-sq" style={{ background: s.color, fontSize: 10.5 }}>{s.key}</span>
                    <span className="grow">
                      <span className="strong small" style={{ display: 'block' }}>{s.name}</span>
                      <span className="tiny muted">{s.pageCount} page{s.pageCount === 1 ? '' : 's'}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">{activeSpace?.name || 'Pages'}</div>
              <button className="btn btn-sm btn-ghost btn-icon" title="New page in this space" onClick={() => openCreate(null)}><Icon name="plus" /></button>
            </div>
            <div className="card-body" style={{ padding: 8 }}>
              {tree.length === 0 && <div className="small muted" style={{ padding: 10 }}>No pages in this space yet.</div>}
              <div className="docs-nav">
                {tree.map(({ page: p, depth }) => (
                  <button key={p.id} className={cn('docs-page-btn', selectedId === p.id && 'active')} style={{ paddingLeft: 9 + depth * 14 }} onClick={() => { setSelectedId(p.id); setTab('page'); }}>
                    <span className="row" style={{ gap: 6 }}>
                      <Icon name="doc" size={13} style={{ color: 'var(--ink-400)', flex: 'none' }} />
                      <span className="t grow truncate">{p.title}</span>
                      {p.status !== 'current' && <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>}
                    </span>
                    <span className="s" style={{ paddingLeft: 19 }}>v{p.version} · {fmtRelative(p.updatedAt)}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="card" style={{ minHeight: 520 }}>
          {selectedId == null && (
            <div style={{ padding: '20px 22px' }}>
              <div className="row-between mb-12">
                <div>
                  <div className="section-title" style={{ marginBottom: 2 }}>{activeSpace?.name || 'Documentation'}</div>
                  <div className="small muted">{activeSpace?.description}</div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={() => openCreate(null)}><Icon name="plus" /> New page</button>
              </div>
              {pages.length === 0 ? <EmptyState icon="doc" title="No pages yet" hint="Create the first page in this space." /> : (
                <div className="service-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
                  {pages.map((p) => (
                    <button key={p.id} className="service-card" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => { setSelectedId(p.id); setTab('page'); }}>
                      <div className="row" style={{ gap: 7 }}>
                        <Icon name="doc" size={15} style={{ color: activeSpace?.color || 'var(--blue-600)' }} />
                        <span className="strong grow truncate">{p.title}</span>
                        {p.status !== 'current' && <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>}
                      </div>
                      <div className="small muted" style={{ minHeight: 36 }}>{p.excerpt || 'No content'}</div>
                      <div className="tiny muted">v{p.version} · updated {fmtRelative(p.updatedAt)}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedId != null && pageLoading && !page && <Loading label="Loading page…" />}

          {selectedId != null && page && (
            <>
              <div className="doc-content" style={{ paddingBottom: 8 }}>
                <div className="row-between wrap" style={{ alignItems: 'flex-start' }}>
                  <div className="grow" style={{ minWidth: 240 }}>
                    <div className="row wrap mb-8" style={{ gap: 6 }}>
                      <Badge tone="blue">{page.spaceKey} · {page.spaceName}</Badge>
                      <Badge tone={STATUS_TONE[page.status]} dot>{page.status}</Badge>
                      <Badge outline>Version {page.version}</Badge>
                      {page.parentId && <Badge>Child page</Badge>}
                    </div>
                    <div className="doc-title">{page.title}</div>
                    <div className="row wrap small muted" style={{ gap: 8 }}>
                      <Avatar name={page.authorName} size="sm" color={users.find((u) => u.email === page.authorEmail)?.avatarColor} />
                      <span>{page.authorName}</span>
                      <span>·</span>
                      <span>Last edited by {page.lastEditorName} {fmtRelative(page.updatedAt)}</span>
                      <span>·</span>
                      <span title={fmtDateTime(page.updatedAt)}>{fmtDateTime(page.updatedAt)}</span>
                    </div>
                  </div>
                  <div className="row wrap">
                    <button className="btn btn-sm" onClick={() => openCreate(page.id)}><Icon name="plus" /> Child page</button>
                    <button className="btn btn-sm btn-primary" onClick={openEdit}><Icon name="edit" /> Edit</button>
                    <button className="btn btn-sm btn-danger btn-icon" title="Delete page" onClick={deletePage}><Icon name="trash" /></button>
                  </div>
                </div>
              </div>

              <div style={{ padding: '0 26px' }}>
                <div className="tabs" style={{ marginBottom: 0 }}>
                  <button className={cn('tab', tab === 'page' && 'active')} onClick={() => setTab('page')}>Page</button>
                  <button className={cn('tab', tab === 'comments' && 'active')} onClick={() => setTab('comments')}>Comments <span className="count">{page.comments.length}</span></button>
                  <button className={cn('tab', tab === 'history' && 'active')} onClick={() => setTab('history')}>History <span className="count">{page.versions.length}</span></button>
                </div>
              </div>

              <div className="doc-content" style={{ paddingTop: 18 }}>
                {tab === 'page' && (
                  <>
                    <Markdown text={page.body || '_This page has no content yet._'} />
                    {page.children?.length > 0 && (
                      <div className="mt-20">
                        <div className="section-title" style={{ fontSize: 13 }}>Child pages</div>
                        <div className="col gap-4">
                          {page.children.map((c: any) => (
                            <button key={c.id} className="docs-page-btn" style={{ background: 'var(--bg-subtle)', border: '1px solid var(--line-100)' }} onClick={() => setSelectedId(c.id)}>
                              <span className="row" style={{ gap: 7 }}><Icon name="doc" size={14} style={{ color: 'var(--blue-600)' }} /><span className="t grow">{c.title}</span>{c.status !== 'current' && <Badge tone={STATUS_TONE[c.status]}>{c.status}</Badge>}<span className="tiny muted">v{c.version} · {fmtRelative(c.updatedAt)}</span></span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {tab === 'comments' && (
                  <div>
                    {page.comments.length === 0 && <div className="small muted mb-12">No comments yet. Start the discussion below.</div>}
                    {page.comments.map((c: any) => (
                      <div key={c.id} className="comment">
                        <Avatar name={c.authorName} size="sm" color={users.find((u) => u.email === c.authorEmail)?.avatarColor} />
                        <div className="grow">
                          <div className="row" style={{ gap: 6 }}><span className="strong small">{c.authorName}</span><span className="tiny muted">{fmtRelative(c.createdAt)}</span></div>
                          <div className="comment-body">{c.body}</div>
                        </div>
                      </div>
                    ))}
                    <div className="mt-12">
                      <textarea className="textarea" style={{ minHeight: 70 }} placeholder="Write a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
                      <div className="row mt-8" style={{ justifyContent: 'flex-end' }}>
                        <button className="btn btn-sm btn-primary" onClick={addComment} disabled={!comment.trim()}><Icon name="send" /> Add comment</button>
                      </div>
                    </div>
                  </div>
                )}

                {tab === 'history' && (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Version</th><th>Title</th><th>Edited by</th><th>When</th><th /></tr></thead>
                      <tbody>
                        {page.versions.map((v: any) => (
                          <tr key={v.version}>
                            <td><Badge tone={v.version === page.version ? 'blue' : 'gray'}>v{v.version}{v.version === page.version ? ' · current' : ''}</Badge></td>
                            <td className="small strong">{v.title}</td>
                            <td className="small">{v.authorName || v.authorEmail}</td>
                            <td className="small muted nowrap">{fmtDateTime(v.createdAt)}</td>
                            <td><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm" onClick={() => viewVersion(v.version)}>View</button></div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {editor && (
        <Modal
          title={editor.id ? 'Edit page' : 'New page'} subtitle={editor.id ? 'Saving creates a new version and keeps the previous one in history.' : `Create a page in space ${editor.space}`} size="lg"
          onClose={() => setEditor(null)}
          footer={<><button className="btn" onClick={() => setEditor(null)} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={savePage} disabled={busy}><Icon name="check" /> {busy ? 'Saving…' : editor.id ? 'Save new version' : 'Create page'}</button></>}
        >
          <div className="form-grid">
            {editorError && <ErrorBox message={editorError} />}
            <div className="field-row">
              <div className="field"><label className="field-label">Title *</label><input className="input" value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} placeholder="Page title" autoFocus /></div>
              <div className="field"><label className="field-label">Status</label>
                <select className="select" value={editor.status} onChange={(e) => setEditor({ ...editor, status: e.target.value })}>
                  <option value="current">Current</option><option value="draft">Draft</option><option value="archived">Archived</option>
                </select>
              </div>
            </div>
            {!editor.id && (
              <div className="field"><label className="field-label">Parent page</label>
                <select className="select" value={editor.parentId ?? ''} onChange={(e) => setEditor({ ...editor, parentId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">None (top level)</option>
                  {pages.filter((p) => p.status !== 'archived').map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                </select>
              </div>
            )}
            <div className="field">
              <label className="field-label">Content (Markdown)</label>
              <textarea className="textarea" style={{ minHeight: 300, fontFamily: 'var(--mono)', fontSize: 12.5 }} value={editor.body} onChange={(e) => setEditor({ ...editor, body: e.target.value })} placeholder={'# Heading\n\nWrite Markdown here — **bold**, `code`, lists, tables and checkboxes are supported.'} />
            </div>
            {editor.id && <div className="field"><label className="field-label">Version comment</label><input className="input" value={editor.comment} onChange={(e) => setEditor({ ...editor, comment: e.target.value })} placeholder="Optional note for the history tab" /></div>}
          </div>
        </Modal>
      )}

      {versionView && (
        <Modal title={`${versionView.title} — version ${versionView.version}`} subtitle={`${versionView.authorEmail} · ${fmtDateTime(versionView.createdAt)}`} size="lg" onClose={() => setVersionView(null)} footer={<button className="btn" onClick={() => setVersionView(null)}>Close</button>}>
          <Markdown text={versionView.body} />
        </Modal>
      )}
    </div>
  );
}

export default function ConfluencePageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <ConfluencePage />
    </Suspense>
  );
}
