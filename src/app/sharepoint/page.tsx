'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Markdown, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtBytes, fmtDateTime, fmtRelative } from '@/lib/format';

function extOf(name: string) { return (name.split('.').pop() || '').toLowerCase(); }
function isTextMime(mime?: string | null) {
  if (!mime) return false;
  return mime.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript', 'image/svg+xml'].includes(mime);
}

function SharePointPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const [sites, setSites] = useState<any[]>([]);
  const [site, setSite] = useState<string>('');
  const [path, setPath] = useState<string>('/');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [searchRes, setSearchRes] = useState<any[] | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [item, setItem] = useState<any>(null);
  const [content, setContent] = useState<string | null>(null);
  const [itemLoading, setItemLoading] = useState(false);
  const [tab, setTab] = useState<'preview' | 'versions' | 'sharing' | 'details'>('preview');
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editComment, setEditComment] = useState('');
  const [versionView, setVersionView] = useState<{ version: number; content: string; comment: string; modifiedBy: string; createdAt: string } | null>(null);
  const [shareEmail, setShareEmail] = useState('');
  const [shareRole, setShareRole] = useState('read');
  const [busy, setBusy] = useState(false);
  const initRef = useRef(false);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    api('/api/sharepoint/sites').then((list) => {
      setSites(list);
      if (!initRef.current) {
        initRef.current = true;
        const wanted = sp.get('site');
        const match = wanted ? list.find((s: any) => s.slug === wanted || s.name.toLowerCase() === wanted.toLowerCase()) : null;
        setSite((match || list[0])?.slug || '');
      }
    }).catch((e) => setError(e.message));
  }, [sp, tick]);

  useEffect(() => {
    if (!site) return;
    if (qDebounced.trim()) {
      setLoading(true);
      api(`/api/sharepoint/search${qs({ q: qDebounced, site, limit: 50 })}`)
        .then((res) => { setSearchRes(res.files); setError(null); })
        .catch((e) => setError(e.message))
        .finally(() => setLoading(false));
      return;
    }
    setSearchRes(null);
    let cancelled = false;
    setLoading(true);
    api(`/api/sharepoint/items${qs({ site, path })}`)
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [site, path, qDebounced, tick]);

  const loadItem = useCallback(async (id: number, keepTab = false) => {
    setItemLoading(true);
    if (!keepTab) { setTab('preview'); setEditing(false); setVersionView(null); setEditComment(''); }
    try {
      const it = await api(`/api/sharepoint/items/${id}`);
      if (it.kind === 'file') {
        const [versions, file] = await Promise.all([
          api(`/api/sharepoint/items/${id}/versions`),
          api(`/api/sharepoint/items/${id}/content${qs({ format: 'json' })}`),
        ]);
        setItem({ ...it, versions });
        setContent(file.content);
        setEditContent(file.encoding === 'base64' ? '' : file.content);
      } else {
        setItem(it);
        setContent(null);
      }
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setItemLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (selectedId != null) loadItem(selectedId, false);
    else { setItem(null); setContent(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  async function saveContent() {
    if (!item) return;
    setBusy(true);
    try {
      await api(`/api/sharepoint/items/${item.id}/content`, { method: 'PUT', body: { content: editContent, comment: editComment || 'Edited in SharePoint mock', actor: email } });
      toast.push(`Saved as version ${item.version + 1}`, 'success');
      setEditing(false);
      setEditComment('');
      refresh();
      await loadItem(item.id, true);
      setTab('preview');
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }

  async function deleteItem(it: any) {
    if (!window.confirm(`Delete "${it.name}"? ${it.kind === 'folder' ? 'All items inside the folder are deleted too. ' : ''}This soft-deletes the item.`)) return;
    try {
      await api(`/api/sharepoint/items/${it.id}${qs({ actor: email })}`, { method: 'DELETE' });
      toast.push(`Deleted "${it.name}"`, 'success');
      if (selectedId === it.id) setSelectedId(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function share() {
    if (!item || !shareEmail.trim()) return;
    setBusy(true);
    try {
      await api(`/api/sharepoint/items/${item.id}/shares`, { method: 'POST', body: { email: shareEmail.trim(), role: shareRole, actor: email } });
      toast.push(`Shared with ${shareEmail.trim()} (${shareRole})`, 'success');
      setShareEmail('');
      await loadItem(item.id, true);
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setBusy(false); }
  }

  async function removeShare(targetEmail: string) {
    if (!item) return;
    try {
      await api(`/api/sharepoint/items/${item.id}/shares/${encodeURIComponent(targetEmail)}`, { method: 'DELETE' });
      toast.push('Permission removed', 'success');
      await loadItem(item.id, true);
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function viewVersion(version: number) {
    if (!item) return;
    try {
      const v = await api(`/api/sharepoint/items/${item.id}/versions/${version}${qs({ format: 'json' })}`);
      setVersionView(v);
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function restoreVersion(version: number) {
    if (!item) return;
    try {
      await api(`/api/sharepoint/items/${item.id}/versions/${version}/restore`, { method: 'POST', body: { actor: email } });
      toast.push(`Restored version ${version} as a new version`, 'success');
      setVersionView(null);
      refresh();
      await loadItem(item.id, true);
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  function openItem(it: any) {
    if (it.kind === 'folder') {
      setSelectedId(null);
      setQ('');
      setPath(it.path);
    } else {
      setSelectedId(it.id);
    }
  }

  const currentSite = sites.find((s) => s.slug === site);
  const items = searchRes ?? data?.items ?? [];
  const isMd = item && /\.(md|markdown)$/i.test(item.name);
  const isImage = item && item.mimeType?.startsWith('image/') && item.encoding === 'base64';

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#03787c', width: 30, height: 30, borderRadius: 8 }}><Icon name="folder" size={16} /></span> SharePoint</div>
          <div className="page-subtitle">Document libraries with folders, version history, sharing permissions and full-text search. Upload, edit and restore files — each change creates a version.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setFolderOpen(true)} disabled={!site}><Icon name="folder" /> New folder</button>
          <button className="btn btn-primary" onClick={() => setUploadOpen(true)} disabled={!site}><Icon name="upload" /> Upload file</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="sp-layout">
        <div className="card">
          <div className="card-header"><div className="card-title">Sites</div><span className="tiny muted">{sites.length}</span></div>
          <div className="card-body" style={{ padding: 8 }}>
            <div className="sp-sites">
              {sites.map((s) => (
                <button key={s.slug} className={cn('sp-site-btn', site === s.slug && 'active')} onClick={() => { setSite(s.slug); setPath('/'); setSelectedId(null); setQ(''); }}>
                  <span className="sp-site-sq" style={{ background: s.color }}>{s.name.slice(0, 1)}</span>
                  <span className="grow">
                    <span className="strong small" style={{ display: 'block' }}>{s.name}</span>
                    <span className="tiny muted">{s.fileCount} files · {fmtBytes(s.totalSize)}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div className="grow" style={{ minWidth: 200 }}>
              <div className="card-title">{currentSite?.name || 'Library'}</div>
              <div className="tiny muted">{currentSite?.description}</div>
            </div>
            <div className="search-box" style={{ width: 250 }}>
              <Icon name="search" />
              <input className="input input-sm" placeholder={`Search in ${currentSite?.name || 'site'}…`} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>

          {!searchRes && data && (
            <div className="sp-breadcrumb">
              {data.breadcrumbs.map((b: any, idx: number) => (
                <span key={idx} className="row" style={{ gap: 2 }}>
                  {idx > 0 && <span className="sep"><Icon name="chevronRight" size={12} /></span>}
                  <button onClick={() => { setPath(b.path); setSelectedId(null); }}>{b.name}</button>
                </span>
              ))}
              <span className="spacer" />
              <span className="tiny muted">{data.items.length} item{data.items.length === 1 ? '' : 's'}</span>
            </div>
          )}
          {searchRes && (
            <div className="sp-breadcrumb">
              <span><b>{searchRes.length}</b> result{searchRes.length === 1 ? '' : 's'} for “{qDebounced}”</span>
              <span className="spacer" />
              <button onClick={() => setQ('')}><Icon name="close" size={11} style={{ verticalAlign: -1 }} /> Clear search</button>
            </div>
          )}

          {loading && !data ? <Loading label="Loading library…" /> : items.length === 0 ? (
            <EmptyState icon={searchRes ? 'search' : 'folder'} title={searchRes ? 'No files match your search' : 'This folder is empty'} hint={searchRes ? 'Try another keyword.' : 'Upload a file or create a folder to get started.'} />
          ) : (
            <div>
              {!searchRes && data?.folder?.id != null && (
                <div className="sp-file-row" onClick={() => { const parent = data.breadcrumbs[data.breadcrumbs.length - 2]; setPath(parent?.path || '/'); setSelectedId(null); }}>
                  <span className="file-glyph folder"><Icon name="arrowRight" size={14} style={{ transform: 'rotate(180deg)' }} /></span>
                  <div className="grow"><div className="cell-main">..</div><div className="cell-sub">Parent folder</div></div>
                </div>
              )}
              {items.map((it: any) => (
                <div key={it.id} className={cn('sp-file-row', selectedId === it.id && 'selected')} onClick={() => openItem(it)}>
                  <span className={cn('file-glyph', it.kind === 'folder' ? 'folder' : extOf(it.name))}>
                    {it.kind === 'folder' ? <Icon name="folder" size={15} /> : (extOf(it.name) || 'file').slice(0, 4)}
                  </span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="cell-main truncate">{it.name}</div>
                    <div className="cell-sub truncate">
                      {searchRes ? <>{it.siteName} · {it.path}</> : it.kind === 'folder' ? `${it.childCount} item${it.childCount === 1 ? '' : 's'}` : `${it.mimeType || 'file'}${it.description ? ` · ${it.description}` : ''}`}
                    </div>
                  </div>
                  {it.kind === 'folder' ? (
                    <span className="tiny muted nowrap">Modified {fmtRelative(it.updatedAt)}</span>
                  ) : (
                    <>
                      <Badge outline title={`Version ${it.version}`}>v{it.version}</Badge>
                      <span className="tiny muted nowrap" style={{ width: 64, textAlign: 'right' }}>{fmtBytes(it.size)}</span>
                      <span className="tiny muted nowrap" style={{ width: 150, textAlign: 'right' }}>{fmtRelative(it.updatedAt)}</span>
                      <div className="row" style={{ gap: 2 }} onClick={(e) => e.stopPropagation()}>
                        <a className="btn btn-sm btn-ghost btn-icon" href={`/api/sharepoint/items/${it.id}/content?download=1`} title="Download" download><Icon name="download" /></a>
                        <button className="btn btn-sm btn-ghost btn-icon" title="Delete" onClick={() => deleteItem(it)}><Icon name="trash" style={{ color: 'var(--red-600)' }} /></button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {selectedId != null && (
        <Drawer
          onClose={() => setSelectedId(null)}
          header={item ? (
            <div className="row grow" style={{ alignItems: 'flex-start' }}>
              <span className={cn('file-glyph', extOf(item.name))} style={{ width: 38, height: 38 }}>{(extOf(item.name) || 'file').slice(0, 4)}</span>
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontSize: 17, fontWeight: 700, wordBreak: 'break-word' }}>{item.name}</div>
                <div className="small muted">{item.siteName} · {item.path}</div>
                <div className="row wrap mt-4" style={{ gap: 6 }}>
                  <Badge tone="blue">Version {item.version}</Badge>
                  {item.kind === 'file' && <Badge>{fmtBytes(item.size)}</Badge>}
                  {item.mimeType && <Badge outline>{item.mimeType}</Badge>}
                </div>
              </div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={item ? (
            <>
              {item.kind === 'file' && <a className="btn" href={`/api/sharepoint/items/${item.id}/content?download=1`} download><Icon name="download" /> Download</a>}
              <span className="spacer" />
              <button className="btn btn-danger" onClick={() => deleteItem(item)}><Icon name="trash" /> Delete</button>
              <button className="btn" onClick={() => setSelectedId(null)}>Close</button>
            </>
          ) : undefined}
        >
          {itemLoading && !item && <Loading />}
          {item && (
            <>
              <div className="tabs">
                <button className={cn('tab', tab === 'preview' && 'active')} onClick={() => setTab('preview')}>Preview</button>
                <button className={cn('tab', tab === 'versions' && 'active')} onClick={() => setTab('versions')}>Version history <span className="count">{item.versionCount ?? item.version}</span></button>
                <button className={cn('tab', tab === 'sharing' && 'active')} onClick={() => setTab('sharing')}>Sharing <span className="count">{item.shares?.length || 0}</span></button>
                <button className={cn('tab', tab === 'details' && 'active')} onClick={() => setTab('details')}>Details</button>
              </div>

              {tab === 'preview' && (
                item.kind !== 'file' ? <EmptyState icon="folder" title="This is a folder" hint="Open it from the library to browse its contents." /> :
                content == null ? <Loading label="Loading content…" /> :
                isImage ? <img alt={item.name} src={`data:${item.mimeType};base64,${content}`} style={{ maxWidth: '100%', borderRadius: 8, border: '1px solid var(--line-200)' }} /> :
                !isTextMime(item.mimeType) ? (
                  <div className="alert alert-info"><Icon name="info" size={16} /><div>Binary file ({item.mimeType}, {fmtBytes(item.size)}). Use <b>Download</b> to fetch the original bytes.</div></div>
                ) : editing ? (
                  <div className="col gap-12">
                    <div className="field"><label className="field-label">Content</label><textarea className="textarea" style={{ minHeight: 320, fontFamily: 'var(--mono)', fontSize: 12.5 }} value={editContent} onChange={(e) => setEditContent(e.target.value)} /></div>
                    <div className="field"><label className="field-label">Version comment</label><input className="input" value={editComment} onChange={(e) => setEditComment(e.target.value)} placeholder="What changed?" /></div>
                    <div className="row"><button className="btn" onClick={() => { setEditing(false); setEditContent(content); }} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={saveContent} disabled={busy}><Icon name="check" /> {busy ? 'Saving…' : `Save as v${item.version + 1}`}</button></div>
                  </div>
                ) : (
                  <>
                    <div className="row-between mb-12">
                      <span className="small muted">Modified {fmtRelative(item.updatedAt)} by {item.modifiedBy}</span>
                      <button className="btn btn-sm" onClick={() => { setEditing(true); setEditContent(content); }}><Icon name="edit" /> Edit content</button>
                    </div>
                    <div className="card" style={{ padding: '16px 20px' }}>
                      {isMd ? <Markdown text={content} /> : <pre className="code" style={{ background: '#f8fafc', color: 'var(--ink-800)', border: '1px solid var(--line-100)' }}>{content || '(empty file)'}</pre>}
                    </div>
                  </>
                )
              )}

              {tab === 'versions' && (
                <>
                  {versionView ? (
                    <div className="col gap-12">
                      <div className="row-between">
                        <div><div className="strong">Version {versionView.version}</div><div className="tiny muted">{versionView.modifiedBy} · {fmtDateTime(versionView.createdAt)} · {versionView.comment || 'No comment'}</div></div>
                        <div className="row">
                          <button className="btn btn-sm" onClick={() => setVersionView(null)}>Back</button>
                          <button className="btn btn-sm btn-primary" onClick={() => restoreVersion(versionView.version)}><Icon name="history" /> Restore this version</button>
                        </div>
                      </div>
                      <div className="card" style={{ padding: '14px 18px' }}>
                        {/\.(md|markdown)$/i.test(item.name) ? <Markdown text={versionView.content} /> : <pre className="code" style={{ background: '#f8fafc', color: 'var(--ink-800)' }}>{versionView.content}</pre>}
                      </div>
                    </div>
                  ) : (
                    <div className="table-wrap card">
                      <table className="table">
                        <thead><tr><th>Version</th><th>Modified by</th><th>Comment</th><th>When</th><th /></tr></thead>
                        <tbody>
                          {(item.versions || []).map((v: any) => (
                            <tr key={v.version}>
                              <td><Badge tone={v.version === item.version ? 'blue' : 'gray'}>v{v.version}{v.version === item.version ? ' · current' : ''}</Badge></td>
                              <td className="small">{v.modifiedByName || v.modifiedBy}</td>
                              <td className="small">{v.comment || <span className="muted">—</span>}</td>
                              <td className="small muted nowrap">{fmtRelative(v.createdAt)}</td>
                              <td><div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}><button className="btn btn-sm" onClick={() => viewVersion(v.version)}>View</button>{v.version !== item.version && <button className="btn btn-sm" onClick={() => restoreVersion(v.version)}>Restore</button>}</div></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {tab === 'sharing' && (
                <div className="col gap-12">
                  <div className="card"><div className="card-body">
                    <div className="row wrap" style={{ alignItems: 'flex-end' }}>
                      <div className="field grow" style={{ minWidth: 200 }}><label className="field-label">Invite a person</label><input className="input" list="directory-users-datalist" placeholder="name@acme.com" value={shareEmail} onChange={(e) => setShareEmail(e.target.value)} /></div>
                      <div className="field" style={{ width: 130 }}><label className="field-label">Role</label>
                        <select className="select" value={shareRole} onChange={(e) => setShareRole(e.target.value)}><option value="read">Can read</option><option value="edit">Can edit</option><option value="owner">Owner</option></select>
                      </div>
                      <button className="btn btn-primary" onClick={share} disabled={busy || !shareEmail.trim()}><Icon name="share" /> Share</button>
                    </div>
                    <datalist id="directory-users-datalist">{users.map((u) => <option key={u.email} value={u.email}>{u.name}</option>)}</datalist>
                  </div></div>
                  <div className="table-wrap card">
                    <table className="table">
                      <thead><tr><th>Person</th><th>Role</th><th>Shared by</th><th /></tr></thead>
                      <tbody>
                        {(item.shares || []).length === 0 && <tr><td colSpan={4} className="muted small" style={{ padding: 16 }}>Not shared with anyone yet.</td></tr>}
                        {(item.shares || []).map((s: any) => (
                          <tr key={s.email}>
                            <td><div className="row"><Avatar name={s.name || s.email} size="sm" /><div><div className="cell-main small">{s.name || s.email}</div><div className="cell-sub">{s.email}</div></div></div></td>
                            <td><Badge tone={s.role === 'owner' ? 'purple' : s.role === 'edit' ? 'blue' : 'gray'}>{s.role}</Badge></td>
                            <td className="small muted">{s.createdBy || '—'}</td>
                            <td><div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn btn-sm btn-ghost btn-icon" onClick={() => removeShare(s.email)} title="Remove permission"><Icon name="close" /></button></div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'details' && (
                <div className="card"><div className="card-body">
                  <dl className="kv">
                    <dt>Site</dt><dd>{item.siteName}</dd>
                    <dt>Path</dt><dd className="mono small">{item.path}</dd>
                    <dt>Kind</dt><dd>{item.kind}</dd>
                    <dt>Size</dt><dd>{fmtBytes(item.size)}</dd>
                    <dt>MIME type</dt><dd>{item.mimeType || '—'}</dd>
                    <dt>Description</dt><dd>{item.description || '—'}</dd>
                    <dt>Tags</dt><dd>{item.tags?.length ? item.tags.map((t: string) => <span key={t} className="tag">{t}</span>) : '—'}</dd>
                    <dt>Created</dt><dd>{item.createdBy} · {fmtDateTime(item.createdAt)}</dd>
                    <dt>Modified</dt><dd>{item.modifiedBy} · {fmtDateTime(item.updatedAt)}</dd>
                    <dt>Versions</dt><dd>{item.versionCount ?? item.version}</dd>
                    <dt>Item ID</dt><dd><span className="id-chip">{item.id}</span></dd>
                  </dl>
                </div></div>
              )}
            </>
          )}
        </Drawer>
      )}

      {folderOpen && site && (
        <NewFolderModal
          site={site} path={data?.folder?.path || '/'}
          onClose={() => setFolderOpen(false)}
          onCreated={() => { setFolderOpen(false); refresh(); }}
        />
      )}
      {uploadOpen && site && (
        <UploadModal
          site={site} path={data?.folder?.path || '/'} users={users} actor={email}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => { setUploadOpen(false); refresh(); }}
        />
      )}
    </div>
  );
}

function NewFolderModal({ site, path, onClose, onCreated }: { site: string; path: string; onClose: () => void; onCreated: () => void }) {
  const { email } = useUser();
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      await api('/api/sharepoint/folders', { method: 'POST', body: { site, path, name, description, actor: email } });
      toast.push(`Folder "${name}" created`, 'success');
      onCreated();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="New folder" subtitle={`In ${site} · ${path}`} onClose={onClose} size="sm" footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create folder'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Folder name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Postmortems" autoFocus /></div>
        <div className="field"><label className="field-label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
      </div>
    </Modal>
  );
}

const TEXT_EXT = ['md', 'markdown', 'txt', 'csv', 'json', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'yml', 'yaml', 'log', 'sql', 'svg'];

function UploadModal({ site, path, users, actor, onClose, onUploaded }: any) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [encoding, setEncoding] = useState<'utf8' | 'base64'>('utf8');
  const [mimeType, setMimeType] = useState('');
  const [description, setDescription] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const fileRef = useRef<HTMLInputElement>(null);

  async function onFile(file: File | null | undefined) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { setErr('File exceeds the 2 MB mock limit'); return; }
    setErr(null);
    setName(file.name);
    setMimeType(file.type || '');
    const ext = extOf(file.name);
    if (file.type.startsWith('text/') || TEXT_EXT.includes(ext)) {
      setEncoding('utf8');
      setContent(await file.text());
    } else {
      const buf = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i += 0x8000) binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      setEncoding('base64');
      setContent(btoa(binary));
    }
  }

  async function submit() {
    if (!name.trim()) { setErr('File name is required'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api('/api/sharepoint/files', { method: 'POST', body: { site, path, name, content, encoding, mimeType: mimeType || undefined, description, comment: comment || undefined, actor } });
      toast.push(res.created ? `Uploaded "${name}"` : `New version v${res.version} of "${name}"`, 'success');
      onUploaded();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Upload file" subtitle={`To ${site} · ${path} — uploading a file that already exists creates a new version. Max 2 MB.`} onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !name.trim()}><Icon name="upload" /> {busy ? 'Uploading…' : 'Upload'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>Choose a file</button>
          <button className={mode === 'text' ? 'active' : ''} onClick={() => setMode('text')}>Create text file</button>
        </div>
        {mode === 'file' ? (
          <div className="field">
            <label className="field-label">File from your computer</label>
            <input ref={fileRef} type="file" className="input" style={{ paddingTop: 5 }} onChange={(e) => onFile(e.target.files?.[0])} />
            <div className="field-hint">Text files (md, txt, csv, json, code) are stored as UTF-8; images and other binaries as base64. {name && <>Selected: <b>{name}</b> ({fmtBytes(content.length)})</>}</div>
          </div>
        ) : (
          <>
            <div className="field-row">
              <div className="field"><label className="field-label">File name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="notes.md" /></div>
              <div className="field"><label className="field-label">MIME type</label><input className="input" value={mimeType} onChange={(e) => setMimeType(e.target.value)} placeholder="auto from extension" /></div>
            </div>
            <div className="field"><label className="field-label">Content</label><textarea className="textarea" style={{ minHeight: 160, fontFamily: 'var(--mono)', fontSize: 12.5 }} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Write Markdown or plain text…" /></div>
          </>
        )}
        <div className="field-row">
          <div className="field"><label className="field-label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional summary shown in search" /></div>
          <div className="field"><label className="field-label">Version comment</label><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="e.g. Updated rollback steps" /></div>
        </div>
      </div>
    </Modal>
  );
}

export default function SharePointPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <SharePointPage />
    </Suspense>
  );
}
