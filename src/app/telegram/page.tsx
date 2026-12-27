'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateShort, fmtRelative, fmtTime, sameDay } from '@/lib/format';

export default function TelegramPage() {
  const { email, users, user } = useUser();
  const toast = useToast();
  const [chats, setChats] = useState<any[]>([]);
  const [bots, setBots] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [active, setActive] = useState<string>('');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<any | null>(null);
  const [chatModal, setChatModal] = useState(false);
  const [tick, setTick] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 2500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api(`/api/telegram/chats${qs({ email })}`),
      api('/api/telegram/bots'),
      api('/api/telegram/summary'),
    ]).then(([cs, bs, sum]) => {
      if (cancelled) return;
      setChats(cs);
      setBots(bs);
      setSummary(sum);
      setError(null);
      setActive((cur) => (cur && cs.some((c: any) => String(c.chatId) === String(cur)) ? cur : String(cs[0]?.chatId ?? '')));
    }).catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [email, tick]);

  useEffect(() => {
    if (!active) { setData(null); return; }
    let cancelled = false;
    setLoading(true);
    api(`/api/telegram/chats/${encodeURIComponent(active)}/messages${qs({ email, limit: 80 })}`)
      .then((res) => { if (!cancelled) { setData(res); setError(null); } })
      .catch((e) => { if (!cancelled) { setError(e.message); setData(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [active, email, tick]);

  useEffect(() => {
    setReplyTo(null);
    setText('');
  }, [active, email]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data?.messages?.length, active]);

  const activeChat = useMemo(() => chats.find((c) => String(c.chatId) === String(active)) || data?.chat || null, [chats, active, data]);
  const activeBot = useMemo(() => activeChat?.bots?.[0] || null, [activeChat]);
  const typing = data?.typing || [];

  async function send() {
    if (!active || !text.trim()) return;
    setSending(true);
    try {
      await api(`/api/telegram/chats/${encodeURIComponent(active)}/messages`, {
        method: 'POST', body: { email, text, replyToMessageId: replyTo?.messageId ?? undefined },
      });
      setText('');
      setReplyTo(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); } finally { setSending(false); }
  }

  async function startChat(botUsername: string) {
    try {
      const ch = await api('/api/telegram/chats', { method: 'POST', body: { email, bot: botUsername } });
      setActive(String(ch.chatId));
      setChatModal(false);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  function titleForChat(c: any) {
    return c.title || `Chat ${c.chatId}`;
  }

  const activeUser = users.find((u: any) => u.email === email);
  const chatTypeLabel = activeChat?.type === 'private' ? 'Private chat' : activeChat?.type === 'supergroup' ? 'Supergroup' : activeChat?.type === 'channel' ? 'Channel' : 'Group';

  return (
    <div className="page" style={{ paddingBottom: 20 }}>
      <div className="page-header" style={{ marginBottom: 12 }}>
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#229ed9', width: 30, height: 30, borderRadius: 8 }}><Icon name="send" size={16} /></span> Telegram</div>
          <div className="page-subtitle">Mock Telegram bots &amp; chats for human ↔ agent conversations. Signed in as <b>{activeUser?.name || email}</b>. Humans chat here; agents call MCP tools <span className="mono">telegram_*</span> or the Bot API-compatible endpoint <span className="mono">/api/telegram/bot/&lt;token&gt;/&lt;method&gt;</span> (getMe, getUpdates, sendMessage, editMessageText, deleteMessage, sendChatAction, getChat). Incoming human messages are queued as updates for every active bot in the chat.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setChatModal(true)}><Icon name="user" /> New chat</button>
          <button className="btn btn-primary" onClick={() => startChat(bots[0]?.username || '')} disabled={!bots.length}><Icon name="send" /> Chat with {bots[0]?.firstName || 'bot'}</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12"><div className="card-body">
          <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
            <div className="stat-tile"><div className="v">{summary.bots.active} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/ {summary.bots.total} bots</span></div><div className="l">Active Telegram bots</div></div>
            <div className="stat-tile"><div className="v">{summary.chats.total}</div><div className="l">Chats · {summary.chats.private} private · {summary.chats.supergroup + summary.chats.group} groups</div></div>
            <div className="stat-tile"><div className="v">{summary.messages.active}</div><div className="l">Messages · {summary.messages.total} total</div></div>
            <div className="stat-tile"><div className="v" style={{ color: summary.updates.pending ? 'var(--amber-700)' : undefined }}>{summary.updates.pending}</div><div className="l">Pending bot updates awaiting getUpdates</div></div>
          </div>
        </div></div>
      )}

      <div className="slack-layout">
        <div className="slack-side">
          <div className="slack-side-title"><span>Chats</span><span>{chats.length}</span></div>
          {chats.map((c) => {
            const botMember = c.bots?.[0];
            const isPrivate = c.type === 'private';
            return (
              <button key={c.chatId} className={cn('folder-btn', String(active) === String(c.chatId) && 'active')} style={{ alignItems: 'flex-start', paddingTop: 7, paddingBottom: 7 }} onClick={() => setActive(String(c.chatId))}>
                {isPrivate ? (
                  botMember
                    ? <span className="service-icon" style={{ background: '#229ed9', width: 26, height: 26, borderRadius: '50%', flex: 'none' }}><Icon name="send" size={13} /></span>
                    : <Avatar name={titleForChat(c)} size="sm" />
                ) : (
                  <span className="service-icon" style={{ background: '#2aabee', width: 26, height: 26, borderRadius: 8, flex: 'none' }}><Icon name="users" size={13} /></span>
                )}
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="strong small truncate" style={{ display: 'block' }}>{titleForChat(c)} {botMember && isPrivate && <Badge tone="blue">bot</Badge>}</span>
                  <span className="tiny muted truncate" style={{ display: 'block' }}>
                    {c.lastMessage ? `${c.lastMessage.senderName}: ${c.lastMessage.text}` : 'No messages yet'}
                  </span>
                </span>
                {c.lastMessage && <span className="tiny muted" style={{ flex: 'none' }}>{fmtRelative(c.lastMessage.createdAt)}</span>}
              </button>
            );
          })}
          {chats.length === 0 && <div className="tiny muted" style={{ padding: '4px 10px 8px' }}>No chats for this user yet — start one with a bot below.</div>}

          <div className="slack-side-title"><span>Mock bots · Bot API token</span><span>{bots.length}</span></div>
          {bots.map((b) => (
            <button key={b.botId} className="folder-btn" style={{ alignItems: 'flex-start', paddingTop: 7, paddingBottom: 7 }} onClick={() => startChat(b.username)} title={`Chat with @${b.username}`}>
              <span className="service-icon" style={{ background: '#229ed9', width: 26, height: 26, borderRadius: '50%', flex: 'none' }}><Icon name="send" size={13} /></span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="strong small truncate" style={{ display: 'block' }}>@{b.username}</span>
                <span className="tiny muted" style={{ display: 'block' }}>{b.firstName} {b.lastName} · {b.status}{b.chatCount ? ` · ${b.chatCount} chat${b.chatCount === 1 ? '' : 's'}` : ''}</span>
                <span className="tiny mono muted" style={{ display: 'block', wordBreak: 'break-all' }} title="Bot API token (mock demo credential)">{b.token}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="slack-wrap3" style={{ minWidth: 0 }}>
          <div className="slack-main">
            <div className="slack-head">
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <span className="strong" style={{ fontSize: 16 }}>{activeChat ? titleForChat(activeChat) : 'Telegram'}</span>
                  {activeChat && <Badge tone={activeChat.type === 'private' ? 'blue' : 'teal'}>{chatTypeLabel}</Badge>}
                  {activeBot && <Badge tone="blue" dot>@{activeBot.username}</Badge>}
                  {activeChat && <span className="tiny muted">{activeChat.memberCount} member{activeChat.memberCount === 1 ? '' : 's'}</span>}
                </div>
                <div className="tiny muted truncate">
                  {activeBot ? `${activeBot.name} — ${bots.find((b) => b.username === activeBot.username)?.description || 'mock Telegram bot'}` : activeChat?.topic || (activeChat ? `Chat id ${activeChat.chatId}` : 'Select a chat')}
                </div>
              </div>
              {activeChat && (
                <div className="avatar-stack" title={(activeChat.members || []).map((m: any) => m.name).join(', ')}>
                  {(activeChat.members || []).slice(0, 6).map((m: any, idx: number) => (
                    m.type === 'bot'
                      ? <span key={`b-${idx}`} className="service-icon" style={{ background: '#229ed9', width: 24, height: 24, borderRadius: '50%', border: '2px solid #fff' }} title={`@${m.username}`}><Icon name="send" size={11} /></span>
                      : <Avatar key={m.email} name={m.name} size="sm" color={m.avatarColor} title={`${m.name} (${m.email})`} />
                  ))}
                  {(activeChat.members || []).length > 6 && <span className="pill" style={{ marginLeft: 4 }}>+{activeChat.members.length - 6}</span>}
                </div>
              )}
            </div>

            <div className="slack-msgs" ref={scrollRef}>
              {!active ? <EmptyState icon="send" title="No chat selected" hint="Pick a chat on the left or start a new conversation with a bot." action={<button className="btn btn-primary" onClick={() => setChatModal(true)}><Icon name="user" /> New chat</button>} /> : loading && !data ? <Loading label="Loading messages…" /> : !data ? <EmptyState icon="send" title="Chat not available" /> : data.messages.length === 0 ? (
                <EmptyState icon="send" title={`Start chatting in ${titleForChat(activeChat)}`} hint={activeBot ? `Send a message here — it becomes a Telegram update for @${activeBot.username}, and the bot can reply via MCP or Bot API.` : 'Be the first to post a message.'} />
              ) : (
                data.messages.map((m: any, idx: number) => {
                  const prev = data.messages[idx - 1];
                  const showDate = !prev || !sameDay(new Date(prev.createdAt), new Date(m.createdAt));
                  return (
                    <div key={m.id}>
                      {showDate && <div className="row" style={{ margin: '12px 0 6px', gap: 8 }}><span className="tiny strong muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateShort(m.createdAt)}</span><span style={{ height: 1, background: 'var(--line-100)', flex: 1 }} /></div>}
                      <div className="slack-msg">
                        {m.isBot ? (
                          <span className="service-icon" style={{ background: '#229ed9', width: 32, height: 32, borderRadius: '50%', flex: 'none' }}><Icon name="send" size={15} /></span>
                        ) : <Avatar name={m.fromName} color={m.fromAvatarColor} size="md" />}
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="slack-msg-head">
                            <span className="slack-author">{m.fromName}</span>
                            {m.isBot && <Badge tone="blue">bot</Badge>}
                            {!m.isBot && m.fromEmail === email && <span className="tiny muted">· you</span>}
                            <span className="slack-time">{fmtTime(m.createdAt)}</span>
                            {m.editedAt && <span className="tiny muted">· edited</span>}
                          </div>
                          {m.replyTo && (
                            <div className="tiny muted" style={{ borderLeft: '2px solid var(--line-300, #d5dbe2)', paddingLeft: 7, marginBottom: 4 }}>
                              <Icon name="reply" size={11} /> <b>{m.replyTo.fromName}</b>: {String(m.replyTo.text || '').slice(0, 160)}
                            </div>
                          )}
                          <div className="slack-body" style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
                          <div className="row" style={{ gap: 12 }}>
                            <button className="slack-replies" style={{ color: 'var(--ink-500)' }} onClick={() => setReplyTo(m)}><Icon name="reply" size={12} /> Reply</button>
                            <span className="tiny muted">message_id {m.messageId}{m.fromBotId ? ` · bot ${m.fromBotId}` : ''}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {typing.length > 0 && (
                <div className="row tiny muted" style={{ padding: '4px 12px', gap: 6 }}>
                  <span className="spinner" style={{ width: 12, height: 12 }} /> {typing.map((t: any) => `${t.name} (@${t.username}) is ${t.action.replace(/_/g, ' ')}…`).join(' ')}
                </div>
              )}
            </div>

            <div className="slack-composer">
              {replyTo && (
                <div className="row tiny" style={{ marginBottom: 6, gap: 8, color: 'var(--ink-600)' }}>
                  <Icon name="reply" size={13} />
                  <span className="grow truncate">Replying to <b>{replyTo.fromName}</b>: {String(replyTo.text || '').slice(0, 120)}</span>
                  <button className="btn btn-sm btn-ghost btn-icon" onClick={() => setReplyTo(null)} title="Cancel reply"><Icon name="close" size={12} /></button>
                </div>
              )}
              <div className="slack-composer-box">
                <textarea
                  placeholder={activeChat ? `Message ${titleForChat(activeChat)} as ${activeUser?.name || email}…` : 'Select a chat first'}
                  value={text}
                  disabled={!active}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
                />
                <div className="row-between" style={{ marginTop: 4 }}>
                  <span className="tiny muted">Enter to send · Shift+Enter for a new line · messages from humans queue Telegram updates for bots</span>
                  <button className="btn btn-sm btn-primary" onClick={send} disabled={sending || !text.trim() || !active}><Icon name="send" /> Send</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {chatModal && (
        <NewChatModal
          users={users} bots={bots} email={email}
          onClose={() => setChatModal(false)}
          onOpen={(chatId: string) => { setChatModal(false); setActive(String(chatId)); refresh(); }}
        />
      )}
    </div>
  );
}

function NewChatModal({ users, bots, email, onClose, onOpen }: any) {
  const toast = useToast();
  const [target, setTarget] = useState<string>(bots[0] ? `bot:${bots[0].username}` : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    if (!target) { setErr('Select a bot or colleague'); return; }
    setBusy(true); setErr(null);
    try {
      const body: any = { email };
      if (target.startsWith('bot:')) body.bot = target.slice(4);
      else body.withEmail = target.slice(5);
      const res = await api('/api/telegram/chats', { method: 'POST', body });
      toast.push(`Opened chat with ${res.title || target}`, 'success');
      onOpen(res.chatId);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title="New Telegram chat" subtitle="Start a private chat with a mock bot or a colleague in the shared directory" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !target}>{busy ? 'Opening…' : 'Open chat'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field">
          <label className="field-label">Chat with *</label>
          <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
            <optgroup label="Mock bots (Bot API)">
              {bots.map((b: any) => <option key={b.botId} value={`bot:${b.username}`}>@{b.username} — {b.firstName} {b.lastName}</option>)}
            </optgroup>
            <optgroup label="Directory users (human ↔ human)">
              {users.filter((u: any) => u.email !== email).map((u: any) => <option key={u.email} value={`user:${u.email}`}>{u.name} — {u.jobTitle}</option>)}
            </optgroup>
          </select>
          <div className="field-hint">If a private chat with this bot/person already exists it is reused; otherwise a new Telegram chat is created with you as a member. Human messages sent here become pending updates for bot members (getUpdates).</div>
        </div>
      </div>
    </Modal>
  );
}
