'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { RecipientInput } from '@/components/RecipientInput';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtBytes, fmtDateTime, fmtRelative } from '@/lib/format';

const FOLDER_META: Record<string, { label: string; icon: string }> = {
  inbox: { label: 'Inbox', icon: 'inbox' },
  sent: { label: 'Sent', icon: 'send' },
  drafts: { label: 'Drafts', icon: 'draft' },
  archive: { label: 'Archive', icon: 'archive' },
  trash: { label: 'Deleted', icon: 'trash' },
  spam: { label: 'Junk Email', icon: 'ban' },
};

interface ComposeState {
  mode: 'new' | 'draft' | 'forward';
  draftId?: number;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  importance: 'low' | 'normal' | 'high';
}

function MailPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const searchParams = useSearchParams();
  const [folder, setFolder] = useState('inbox');
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [folders, setFolders] = useState<any[]>([]);
  const [data, setData] = useState<{ total: number; messages: any[] } | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [message, setMessage] = useState<any>(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [replyAll, setReplyAll] = useState(false);
  const [compose, setCompose] = useState<ComposeState | null>(null);
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const initRef = useRef(false);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q), 220);
    return () => clearTimeout(t);
  }, [q]);

  // Folders
  useEffect(() => {
    api(`/api/mail/folders${qs({ mailbox: email })}`).then(setFolders).catch((e) => setError(e.message));
  }, [email, tick]);

  // Message list
  useEffect(() => {
    let cancelled = false;
    setListLoading(true);
    api(`/api/mail/messages${qs({ mailbox: email, folder, q: qDebounced, limit: 60 })}`)
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setListLoading(false); });
    return () => { cancelled = true; };
  }, [email, folder, qDebounced, tick]);

  const loadMessage = useCallback(async (id: number) => {
    setMsgLoading(true);
    try {
      const m = await api(`/api/mail/messages/${id}${qs({ mailbox: email })}`);
      setMessage(m);
      return m;
    } catch (e: any) {
      toast.push(e.message, 'error');
      setMessage(null);
      return null;
    } finally {
      setMsgLoading(false);
    }
  }, [email, toast]);

  const selectMessage = useCallback(async (id: number) => {
    setSelectedId(id);
    setReplyBody('');
    const m = await loadMessage(id);
    if (m && !m.isRead && m.folder !== 'sent' && m.folder !== 'drafts') {
      try {
        await api(`/api/mail/messages/${id}`, { method: 'PATCH', body: { mailbox: email, isRead: true } });
        setMessage((prev: any) => (prev && prev.id === id ? { ...prev, isRead: true } : prev));
        refresh();
      } catch { /* ignore */ }
    }
  }, [email, loadMessage, refresh]);

  // Deep link ?message=ID
  useEffect(() => {
    if (initRef.current) return;
    const mid = searchParams.get('message');
    if (mid) {
      initRef.current = true;
      selectMessage(Number(mid));
    }
  }, [searchParams, selectMessage]);

  // Clear selection when switching user
  const prevEmail = useRef(email);
  useEffect(() => {
    if (prevEmail.current !== email) {
      prevEmail.current = email;
      setSelectedId(null);
      setMessage(null);
      setFolder('inbox');
    }
  }, [email]);

  async function patchFlags(patch: { isRead?: boolean; isStarred?: boolean }) {
    if (!message) return;
    try {
      await api(`/api/mail/messages/${message.id}`, { method: 'PATCH', body: { mailbox: email, ...patch } });
      setMessage({ ...message, ...patch });
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function moveTo(dest: string) {
    if (!message) return;
    try {
      await api(`/api/mail/messages/${message.id}/move`, { method: 'POST', body: { mailbox: email, folder: dest } });
      toast.push(`Moved to ${FOLDER_META[dest]?.label || dest}`, 'success');
      setSelectedId(null);
      setMessage(null);
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function deleteMessage() {
    if (!message) return;
    const permanent = message.folder === 'trash' || message.folder === 'drafts';
    if (permanent && !window.confirm('Permanently delete this message?')) return;
    try {
      await api(`/api/mail/messages/${message.id}${qs({ mailbox: email, permanent: permanent ? 1 : undefined })}`, { method: 'DELETE' });
      toast.push(permanent ? 'Message permanently deleted' : 'Moved to Deleted Items', 'success');
      setSelectedId(null);
      setMessage(null);
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    }
  }

  async function sendReply(all: boolean) {
    if (!message || !replyBody.trim()) return;
    setSending(true);
    try {
      await api(`/api/mail/messages/${message.id}/reply`, { method: 'POST', body: { mailbox: email, body: replyBody, replyAll: all } });
      toast.push('Reply sent', 'success');
      setReplyBody('');
      await loadMessage(message.id);
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setSending(false);
    }
  }

  function openNew() {
    setCompose({ mode: 'new', to: [], cc: [], bcc: [], subject: '', body: '', importance: 'normal' });
  }

  function openDraft() {
    if (!message) return;
    setCompose({
      mode: 'draft', draftId: message.id, to: message.toEmails || [], cc: message.ccEmails || [], bcc: message.bccEmails || [],
      subject: message.subject === '(no subject)' ? '' : message.subject, body: message.body || '', importance: message.importance || 'normal',
    });
  }

  function openForward() {
    if (!message) return;
    const quoted = `\n\n---------- Forwarded message ----------\nFrom: ${message.from?.name} <${message.fromEmail}>\nDate: ${fmtDateTime(message.receivedAt)}\nSubject: ${message.subject}\n\n${message.body}`;
    setCompose({ mode: 'forward', to: [], cc: [], bcc: [], subject: /^fwd:/i.test(message.subject) ? message.subject : `Fwd: ${message.subject}`, body: quoted, importance: message.importance || 'normal' });
  }

  async function submitCompose(send: boolean) {
    if (!compose) return;
    const recipients = [...compose.to, ...compose.cc, ...compose.bcc];
    if (send && recipients.length === 0) { toast.push('Add at least one recipient before sending', 'error'); return; }
    setSending(true);
    try {
      const payload = { mailbox: email, from: email, to: compose.to, cc: compose.cc, bcc: compose.bcc, subject: compose.subject, body: compose.body, importance: compose.importance };
      if (compose.mode === 'draft' && compose.draftId) {
        await api('/api/mail/drafts', { method: 'POST', body: { ...payload, draftId: compose.draftId } });
        if (send) await api(`/api/mail/drafts/${compose.draftId}/send`, { method: 'POST', body: { mailbox: email } });
      } else if (send) {
        await api('/api/mail/messages', { method: 'POST', body: payload });
      } else {
        await api('/api/mail/drafts', { method: 'POST', body: payload });
      }
      toast.push(send ? 'Email sent' : 'Draft saved', 'success');
      setCompose(null);
      if (compose.mode === 'draft' && message?.id === compose.draftId) {
        if (send) { setSelectedId(null); setMessage(null); } else await loadMessage(compose.draftId!);
      }
      if (send && compose.mode !== 'draft') { setFolder('sent'); setSelectedId(null); setMessage(null); }
      refresh();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setSending(false);
    }
  }

  const unreadTotal = folders.find((f) => f.folder === 'inbox')?.unread ?? 0;

  return (
    <div className="page" style={{ paddingBottom: 20 }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#0972d3', width: 30, height: 30, borderRadius: 8 }}><Icon name="mail" size={16} /></span> Mail</div>
          <div className="page-subtitle">Mock Outlook-style mailbox for <b>{email}</b>{unreadTotal > 0 ? ` · ${unreadTotal} unread` : ' · inbox zero'}. Folders, threads, drafts, star/flag, move and delete all persist to PostgreSQL.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={openNew}><Icon name="plus" /> New message</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className={cn('mail-layout', selectedId != null && 'reading-open')}>
        <div className="mail-folders">
          <button className="btn btn-primary mail-compose" onClick={openNew}><Icon name="edit" /> New message</button>
          {Object.entries(FOLDER_META).map(([key, meta]) => {
            const f = folders.find((x) => x.folder === key);
            return (
              <button key={key} className={cn('folder-btn', folder === key && 'active')} onClick={() => { setFolder(key); setSelectedId(null); setMessage(null); }}>
                <Icon name={meta.icon} />
                <span className="grow">{meta.label}</span>
                {f && f.total > 0 && <span className={cn('folder-count', f.unread > 0 && 'unread')}>{key === 'inbox' && f.unread > 0 ? f.unread : f.total}</span>}
              </button>
            );
          })}
          <div className="divider" />
          <div className="tiny muted" style={{ padding: '0 10px', lineHeight: 1.5 }}>
            Acting as<br /><span className="strong" style={{ color: 'var(--ink-700)' }}>{email}</span>
          </div>
        </div>

        <div className="mail-list">
          <div className="mail-list-head">
            <div className="search-box grow">
              <Icon name="search" />
              <input className="input input-sm" placeholder={`Search ${FOLDER_META[folder]?.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          <div className="mail-list-scroll">
            {listLoading && !data && <Loading label="Loading messages…" />}
            {data && data.messages.length === 0 && (
              <EmptyState icon={FOLDER_META[folder]?.icon || 'inbox'} title={qDebounced ? 'No messages match your search' : `No messages in ${FOLDER_META[folder]?.label}`} hint={qDebounced ? 'Try a different keyword.' : undefined} />
            )}
            {data && data.messages.map((m: any) => (
              <button key={m.id} className={cn('mail-row', !m.isRead && 'unread', selectedId === m.id && 'selected')} onClick={() => selectMessage(m.id)}>
                <div className="mail-row-top">
                  {!m.isRead && <span className="mail-dot" />}
                  <span className="mail-from">{folder === 'sent' || folder === 'drafts' ? `To: ${(m.to || []).map((t: string) => t.split('@')[0]).join(', ') || '(no recipient)'}` : m.from.name}</span>
                  {m.importance === 'high' && <span className="badge badge-red" style={{ padding: '0 5px' }}>!</span>}
                  {m.hasAttachments && <Icon name="file" size={12} style={{ color: 'var(--ink-400)' }} />}
                  <span className="mail-time">{fmtRelative(m.receivedAt)}</span>
                </div>
                <div className="mail-subject">{m.isStarred && <span style={{ color: '#e0a800', marginRight: 4 }}>★</span>}{m.subject}</div>
                <div className="mail-preview">{m.preview || '(empty message)'}</div>
              </button>
            ))}
          </div>
          {data && data.total > 0 && <div className="card-footer" style={{ borderRadius: 0 }}>{data.messages.length} of {data.total} messages</div>}
        </div>

        <div className="mail-reading">
          {msgLoading && !message && <Loading label="Opening message…" />}
          {!message && !msgLoading && (
            <div style={{ margin: 'auto', padding: 24 }}>
              <EmptyState icon="mail" title="Select a message to read" hint="Choose an email from the list, or compose a new one." action={<button className="btn" onClick={openNew}><Icon name="edit" /> New message</button>} />
            </div>
          )}
          {message && !msgLoading && (
            <>
              <div className="mail-toolbar">
                <button className="btn btn-sm btn-ghost mail-back-btn" onClick={() => { setSelectedId(null); setMessage(null); }} title="Back to list"><Icon name="chevronLeft" /> Back</button>
                {message.folder === 'drafts' ? (
                  <button className="btn btn-sm btn-primary" onClick={openDraft}><Icon name="edit" /> Continue editing</button>
                ) : (
                  <>
                    <button className="btn btn-sm" onClick={() => { setReplyAll(false); (document.getElementById('mail-reply-box') as HTMLTextAreaElement | null)?.focus(); }}><Icon name="reply" /> Reply</button>
                    <button className="btn btn-sm" onClick={() => { setReplyAll(true); (document.getElementById('mail-reply-box') as HTMLTextAreaElement | null)?.focus(); }}><Icon name="reply" /> Reply all</button>
                    <button className="btn btn-sm" onClick={openForward}><Icon name="arrowRight" /> Forward</button>
                  </>
                )}
                <span className="spacer" />
                <button className="btn btn-sm btn-ghost btn-icon" title={message.isStarred ? 'Remove star' : 'Star'} onClick={() => patchFlags({ isStarred: !message.isStarred })}>
                  <Icon name="star" style={{ color: message.isStarred ? '#e0a800' : undefined, fill: message.isStarred ? '#e0a800' : 'none' }} />
                </button>
                <button className="btn btn-sm btn-ghost btn-icon" title={message.isRead ? 'Mark as unread' : 'Mark as read'} onClick={() => patchFlags({ isRead: !message.isRead })}>
                  <Icon name="mail" />
                </button>
                <select className="select input-sm" style={{ width: 130 }} value="" onChange={(e) => { if (e.target.value) moveTo(e.target.value); }}>
                  <option value="">Move to…</option>
                  <option value="inbox">Inbox</option>
                  <option value="archive">Archive</option>
                  <option value="spam">Junk Email</option>
                  <option value="trash">Deleted Items</option>
                </select>
                <button className="btn btn-sm btn-ghost btn-icon" title="Delete" onClick={deleteMessage}><Icon name="trash" style={{ color: 'var(--red-600)' }} /></button>
              </div>
              <div className="mail-reading-scroll">
                <div className="row wrap mb-8" style={{ gap: 6 }}>
                  {message.importance === 'high' && <Badge tone="red">High importance</Badge>}
                  {message.importance === 'low' && <Badge>Low importance</Badge>}
                  {message.folder === 'drafts' && <Badge tone="amber">Draft</Badge>}
                  {message.folder === 'sent' && <Badge tone="blue">Sent</Badge>}
                  {message.folder === 'archive' && <Badge>Archived</Badge>}
                  {message.folder === 'trash' && <Badge tone="red">Deleted</Badge>}
                  {message.folder === 'spam' && <Badge tone="red">Junk</Badge>}
                </div>
                <div className="mail-subject-lg">{message.subject}</div>
                <div className="mail-sender-row">
                  <Avatar name={message.from?.name} color={users.find((u) => u.email === message.fromEmail)?.avatarColor} size="lg" />
                  <div className="grow">
                    <div><span className="strong">{message.from?.name}</span> <span className="small muted">&lt;{message.fromEmail}&gt;</span></div>
                    <div className="mail-meta-line">
                      To: {(message.toEmails || []).join(', ') || '—'}
                      {message.ccEmails?.length > 0 && <> · Cc: {message.ccEmails.join(', ')}</>}
                      {message.bccEmails?.length > 0 && <> · Bcc: {message.bccEmails.join(', ')}</>}
                    </div>
                    <div className="mail-meta-line">{fmtDateTime(message.receivedAt)}</div>
                  </div>
                </div>
                {message.attachments?.length > 0 && (
                  <div className="row wrap" style={{ marginTop: 8 }}>
                    {message.attachments.map((a: any, i: number) => (
                      <span key={i} className="mail-attach" style={{ margin: 0 }}>
                        <Icon name="file" size={14} /> {a.name} {a.size ? <span className="muted tiny">{fmtBytes(a.size)}</span> : null}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mail-body">{message.body || <span className="muted">(empty message)</span>}</div>

                {message.thread && message.thread.length > 1 && (
                  <div className="mt-16">
                    <div className="tiny strong muted" style={{ textTransform: 'uppercase', letterSpacing: '.05em' }}>Conversation ({message.thread.length})</div>
                    {message.thread.map((t: any) => (
                      <div key={t.id} className={cn('thread-item', t.id === message.id && 'current')} onClick={() => selectMessage(t.id)}>
                        <div className="row-between"><span className="strong">{t.fromName || t.fromEmail}</span><span className="tiny muted">{fmtRelative(t.receivedAt)}</span></div>
                        <div className="truncate muted">{t.subject} — {t.preview}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {message.folder !== 'drafts' && message.folder !== 'sent' && message.folder !== 'trash' && (
                <div className="mail-reply">
                  <div className="row-between mb-8">
                    <span className="small strong"><Icon name="reply" size={13} style={{ verticalAlign: -2, marginRight: 4 }} />Reply to {message.from?.name}{replyAll ? ' (all)' : ''}</span>
                    <label className="checkbox-row small"><input type="checkbox" checked={replyAll} onChange={(e) => setReplyAll(e.target.checked)} /> Reply all</label>
                  </div>
                  <textarea id="mail-reply-box" className="textarea" style={{ minHeight: 70 }} placeholder="Write a reply…" value={replyBody} onChange={(e) => setReplyBody(e.target.value)} />
                  <div className="row mt-8" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm" onClick={() => setReplyBody('')} disabled={!replyBody}>Clear</button>
                    <button className="btn btn-sm btn-primary" onClick={() => sendReply(replyAll)} disabled={sending || !replyBody.trim()}><Icon name="send" /> {sending ? 'Sending…' : 'Send reply'}</button>
                  </div>
                </div>
              )}
            </>
          )}
          {msgLoading && message && <div style={{ padding: 16 }}><Loading label="Opening message…" /></div>}
        </div>
      </div>

      {compose && (
        <Modal
          title={compose.mode === 'draft' ? 'Edit draft' : compose.mode === 'forward' ? 'Forward message' : 'New message'}
          onClose={() => setCompose(null)}
          size="lg"
          footer={
            <>
              <button className="btn" onClick={() => setCompose(null)} disabled={sending}>Cancel</button>
              <button className="btn" onClick={() => submitCompose(false)} disabled={sending}><Icon name="draft" /> Save draft</button>
              <button className="btn btn-primary" onClick={() => submitCompose(true)} disabled={sending}><Icon name="send" /> {sending ? 'Sending…' : 'Send'}</button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label className="field-label">To</label>
              <RecipientInput value={compose.to} onChange={(to) => setCompose({ ...compose, to })} users={users} autoFocus placeholder="Add recipients…" />
            </div>
            <div className="field-row">
              <div className="field">
                <label className="field-label">Cc</label>
                <RecipientInput value={compose.cc} onChange={(cc) => setCompose({ ...compose, cc })} users={users} />
              </div>
              <div className="field">
                <label className="field-label">Bcc</label>
                <RecipientInput value={compose.bcc} onChange={(bcc) => setCompose({ ...compose, bcc })} users={users} />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label className="field-label">Subject</label>
                <input className="input" value={compose.subject} onChange={(e) => setCompose({ ...compose, subject: e.target.value })} placeholder="Subject" />
              </div>
              <div className="field">
                <label className="field-label">Importance</label>
                <select className="select" value={compose.importance} onChange={(e) => setCompose({ ...compose, importance: e.target.value as any })}>
                  <option value="low">Low</option>
                  <option value="normal">Normal</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label className="field-label">Message</label>
              <textarea className="textarea" style={{ minHeight: 200 }} value={compose.body} onChange={(e) => setCompose({ ...compose, body: e.target.value })} placeholder="Write your message…" />
              <div className="field-hint">Sending stores a copy in your Sent folder and delivers an Inbox copy to every recipient in this mock environment.</div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function MailPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <MailPage />
    </Suspense>
  );
}
