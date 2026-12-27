'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { RecipientInput } from '@/components/RecipientInput';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateShort, fmtRelative, fmtTime, sameDay } from '@/lib/format';

function SlackPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const [channels, setChannels] = useState<any[]>([]);
  const [dms, setDms] = useState<any[]>([]);
  const [active, setActive] = useState<string>('general');
  const [data, setData] = useState<any>(null);
  const [members, setMembers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [thread, setThread] = useState<{ parent: any; replies: any[] } | null>(null);
  const [threadText, setThreadText] = useState('');
  const [channelModal, setChannelModal] = useState(false);
  const [dmModal, setDmModal] = useState(false);
  const [tick, setTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const c = sp.get('channel');
    if (c) setActive(c.replace(/^#/, ''));
  }, [sp]);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 3000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    Promise.all([
      api(`/api/chat/channels${qs({ email, includeDms: 1 })}`),
      api(`/api/chat/dms${qs({ email })}`),
    ]).then(([chs, dmList]) => { setChannels(chs); setDms(dmList); setError(null); }).catch((e) => setError(e.message));
  }, [email, tick]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api(`/api/chat/channels/${encodeURIComponent(active)}/messages${qs({ limit: 60 })}`),
      api(`/api/chat/channels/${encodeURIComponent(active)}/members`),
    ]).then(([msgs, mems]) => {
      if (cancelled) return;
      setData(msgs);
      setMembers(mems);
      setError(null);
    }).catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [active, tick]);

  // Close thread when switching channels / user
  useEffect(() => { setThread(null); }, [active, email]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data?.messages?.length, active]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread?.replies?.length, thread?.parent?.id]);

  const dmChannel = useMemo(() => dms.find((d) => d.name === active), [dms, active]);
  const channel = channels.find((c) => c.name === active) || data?.channel;
  const isDm = Boolean(channel?.isDm || dmChannel);
  const title = isDm ? dmChannel?.with?.name || channel?.name : `#${active}`;
  const nonDm = channels.filter((c) => !c.isDm);

  async function send() {
    if (!text.trim() || !active) return;
    setSending(true);
    try {
      await api(`/api/chat/channels/${encodeURIComponent(active)}/messages`, { method: 'POST', body: { author: email, body: text } });
      setText('');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setSending(false); }
  }

  async function sendThread() {
    if (!thread || !threadText.trim()) return;
    setSending(true);
    try {
      await api(`/api/chat/channels/${encodeURIComponent(active)}/messages`, { method: 'POST', body: { author: email, body: threadText, parentId: thread.parent.id } });
      setThreadText('');
      const t = await api(`/api/chat/messages/${thread.parent.id}/thread`);
      setThread(t);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setSending(false); }
  }

  async function openThread(messageId: number) {
    try {
      const t = await api(`/api/chat/messages/${messageId}/thread`);
      setThread(t);
      setThreadText('');
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function joinOrLeave(join: boolean) {
    try {
      await api(`/api/chat/channels/${encodeURIComponent(active)}/${join ? 'join' : 'leave'}`, { method: 'POST', body: { email } });
      toast.push(join ? `Joined #${active}` : `Left #${active}`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  function colorFor(e: string) { return users.find((u) => u.email === e)?.avatarColor || '#5a6b7b'; }

  async function toggleReaction(m: any, emoji: string) {
    const mine = (m.reactionDetails || []).some((r: any) => r.emoji === emoji && (r.users || []).some((u: string) => u.toLowerCase() === email.toLowerCase()));
    try {
      if (mine) await api(`/api/chat/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`, { method: 'DELETE', body: { email } });
      else await api(`/api/chat/messages/${m.id}/reactions`, { method: 'POST', body: { emoji, email } });
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  return (
    <div className="page" style={{ paddingBottom: 20 }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#4a154b', width: 30, height: 30, borderRadius: 8 }}><Icon name="chat" size={16} /></span> Slack</div>
          <div className="page-subtitle">Channels, threads and direct messages. Signed in as <b>{email}</b> — messages posted here are visible to every other user (and to AI agents via MCP).</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setDmModal(true)}><Icon name="user" /> New DM</button>
          <button className="btn btn-primary" onClick={() => setChannelModal(true)}><Icon name="plus" /> Create channel</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="slack-layout">
        <div className="slack-side">
          <div className="slack-side-title"><span>Channels</span><span>{nonDm.length}</span></div>
          {nonDm.map((c) => (
            <button key={c.id} className={cn('folder-btn', active === c.name && 'active')} onClick={() => setActive(c.name)}>
              <span style={{ color: 'var(--ink-400)', fontWeight: 700 }}>#</span>
              <span className="grow truncate">{c.name}</span>
              {!c.isMember && <span className="tiny muted">join</span>}
              {c.isMember && c.isPrivate && <Icon name="lock" size={12} />}
            </button>
          ))}
          <div className="slack-side-title"><span>Direct messages</span><span>{dms.length}</span></div>
          {dms.map((d) => (
            <button key={d.id} className={cn('folder-btn', active === d.name && 'active')} onClick={() => setActive(d.name)}>
              <Avatar name={d.with?.name || d.name} size="sm" color={colorFor(d.with?.email)} />
              <span className="grow truncate">{d.with?.name || d.name}</span>
            </button>
          ))}
          {dms.length === 0 && <div className="tiny muted" style={{ padding: '4px 10px' }}>No conversations yet</div>}
        </div>

        <div className="slack-wrap3" style={{ minWidth: 0 }}>
          <div className="slack-main">
            <div className="slack-head">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 8 }}>
                  <span className="strong" style={{ fontSize: 16 }}>{title}</span>
                  {isDm ? <Badge tone="purple">Direct message</Badge> : channel?.isPrivate ? <Badge><Icon name="lock" size={10} /> Private</Badge> : null}
                  {!isDm && channel && !channel.isMember && <Badge tone="amber">Not a member</Badge>}
                </div>
                <div className="tiny muted truncate">{isDm ? dmChannel?.with?.email : channel?.topic || 'No topic set'}</div>
              </div>
              {!isDm && channel && (
                <div className="row">
                  <div className="avatar-stack" title={members.map((m) => m.name).join(', ')}>
                    {members.slice(0, 5).map((m) => <Avatar key={m.email} name={m.name} size="sm" color={m.avatarColor} title={m.name} />)}
                    {members.length > 5 && <span className="pill" style={{ marginLeft: 6 }}>+{members.length - 5}</span>}
                  </div>
                  {channel.isMember
                    ? <button className="btn btn-sm btn-ghost" onClick={() => joinOrLeave(false)} title="Leave channel">Leave</button>
                    : <button className="btn btn-sm btn-primary" onClick={() => joinOrLeave(true)}>Join channel</button>}
                </div>
              )}
            </div>

            <div className="slack-msgs" ref={scrollRef}>
              {loading && !data ? <Loading label="Loading messages…" /> : !data ? <EmptyState icon="chat" title="Channel not available" /> : data.messages.length === 0 ? (
                <EmptyState icon="chat" title={`This is the start of ${title}`} hint="Be the first to post a message." />
              ) : (
                data.messages.map((m: any, idx: number) => {
                  const prev = data.messages[idx - 1];
                  const showDate = !prev || !sameDay(new Date(prev.createdAt), new Date(m.createdAt));
                  return (
                    <div key={m.id}>
                      {showDate && <div className="row" style={{ margin: '12px 0 6px', gap: 8 }}><span className="tiny strong muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateShort(m.createdAt)}</span><span style={{ height: 1, background: 'var(--line-100)', flex: 1 }} /></div>}
                      <div className="slack-msg" style={thread?.parent?.id === m.id ? { background: '#f0f6fd' } : undefined}>
                        <Avatar name={m.authorName} color={m.authorColor} size="md" />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="slack-msg-head">
                            <span className="slack-author">{m.authorName}</span>
                            <span className="slack-time">{fmtTime(m.createdAt)}</span>
                            {m.authorEmail === email && <span className="tiny muted">· you</span>}
                            {m.editedAt && !m.isDeleted && <span className="tiny muted">· edited</span>}
                          </div>
                          <div className="slack-body" style={m.isDeleted ? { fontStyle: 'italic', color: 'var(--ink-400)' } : undefined}>{m.body}</div>
                          {(m.reactionDetails || []).length > 0 && (
                            <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                              {m.reactionDetails.map((r: any) => (
                                <button key={r.emoji} type="button" className="tag" style={{ border: 'none', cursor: 'pointer' }} title={r.users.join(', ')} onClick={() => toggleReaction(m, r.emoji)}>{r.emoji} {r.count}</button>
                              ))}
                            </div>
                          )}
                          <div className="row" style={{ gap: 12 }}>
                            {m.replyCount > 0 && (
                              <button className="slack-replies" onClick={() => openThread(m.id)}><Icon name="chat" size={12} /> {m.replyCount} {m.replyCount === 1 ? 'reply' : 'replies'} · last {fmtRelative(m.lastReplyAt)}</button>
                            )}
                            <button className="slack-replies" style={{ color: 'var(--ink-500)' }} onClick={() => openThread(m.id)}><Icon name="reply" size={12} /> Reply</button>
                            {!m.isDeleted && <button className="slack-replies" style={{ color: 'var(--ink-500)' }} onClick={() => toggleReaction(m, '👍')}>👍 React</button>}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="slack-composer">
              <div className="slack-composer-box">
                <textarea
                  placeholder={channel && !channel.isMember && !isDm ? `You are not a member of #${active}. Posting will add you automatically.` : `Message ${title}`}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                />
                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="tiny muted">Enter to send · Shift+Enter for a new line</span>
                  <button className="btn btn-sm btn-primary" onClick={send} disabled={sending || !text.trim()}><Icon name="send" /> Send</button>
                </div>
              </div>
            </div>
          </div>

          {thread && (
            <div className="slack-thread">
              <div className="slack-head">
                <div className="grow"><div className="strong">Thread</div><div className="tiny muted">{thread.replies.length + 1} messages</div></div>
                <button className="btn btn-sm btn-ghost btn-icon" onClick={() => setThread(null)}><Icon name="close" /></button>
              </div>
              <div className="slack-msgs" ref={threadRef}>
                {[thread.parent, ...thread.replies].map((m: any, i: number) => (
                  <div key={m.id} className="slack-msg" style={i === 0 ? { borderBottom: '1px solid var(--line-100)', borderRadius: 0, paddingBottom: 12 } : undefined}>
                    <Avatar name={m.authorName} color={m.authorColor} size="sm" />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="slack-msg-head"><span className="slack-author" style={{ fontSize: 13 }}>{m.authorName}</span><span className="slack-time">{fmtRelative(m.createdAt)}</span>{m.editedAt && !m.isDeleted && <span className="tiny muted">· edited</span>}</div>
                      <div className="slack-body" style={{ fontSize: 13, ...(m.isDeleted ? { fontStyle: 'italic', color: 'var(--ink-400)' } : {}) }}>{m.body}</div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="slack-composer">
                <div className="slack-composer-box">
                  <textarea style={{ minHeight: 30 }} placeholder="Reply in thread…" value={threadText} onChange={(e) => setThreadText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendThread(); } }} />
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-sm btn-primary" onClick={sendThread} disabled={sending || !threadText.trim()}><Icon name="send" /> Reply</button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {channelModal && (
        <CreateChannelModal
          users={users} email={email}
          onClose={() => setChannelModal(false)}
          onCreated={(name: string) => { setChannelModal(false); refresh(); setActive(name); toast.push(`Channel #${name} created`, 'success'); }}
        />
      )}
      {dmModal && (
        <NewDmModal
          users={users.filter((u) => u.email !== email)} email={email}
          onClose={() => setDmModal(false)}
          onSent={(channelName: string) => { setDmModal(false); refresh(); setActive(channelName); }}
        />
      )}
    </div>
  );
}

function CreateChannelModal({ users, email, onClose, onCreated }: any) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [purpose, setPurpose] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      const ch = await api('/api/chat/channels', { method: 'POST', body: { name, topic, purpose, isPrivate, createdBy: email, members } });
      onCreated(ch.name);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Create a channel" subtitle="Channels are where conversations about projects, teams and incidents happen." onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create channel'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Channel name *</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. project-phoenix" autoFocus /><div className="field-hint">Lowercase letters, numbers and dashes. A leading # is optional.</div></div>
        <div className="field"><label className="field-label">Topic</label><input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Short description shown in the header" /></div>
        <div className="field"><label className="field-label">Purpose</label><input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} /></div>
        <div className="field"><label className="field-label">Add members</label><RecipientInput value={members} onChange={setMembers} users={users.filter((u: any) => u.email !== email)} placeholder="Add people…" /></div>
        <label className="checkbox-row"><input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} /> Make private</label>
      </div>
    </Modal>
  );
}

function NewDmModal({ users, email, onClose, onSent }: any) {
  const toast = useToast();
  const [to, setTo] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    if (!to) { setErr('Choose a person'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api('/api/chat/dms', { method: 'POST', body: { from: email, to, body: body.trim() || 'Hi 👋' } });
      toast.push(`Message sent to ${res.with}`, 'success');
      onSent(res.channel.name);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="New direct message" onClose={onClose} size="sm" footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !to}>{busy ? 'Sending…' : 'Send message'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">To</label>
          <select className="select" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Select a person…</option>
            {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}
          </select>
        </div>
        <div className="field"><label className="field-label">Message</label><textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Hi 👋" /></div>
      </div>
    </Modal>
  );
}

export default function SlackPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <SlackPage />
    </Suspense>
  );
}
