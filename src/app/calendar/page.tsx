'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { RecipientInput } from '@/components/RecipientInput';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDate, fmtDateShort, fmtDateTime, fmtDuration, fmtRelative, fmtTime, monthGrid, nextHalfHour, sameDay, toLocalInput, ymd } from '@/lib/format';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const RESPONSE_TONE: Record<string, 'green' | 'amber' | 'red' | 'gray'> = { accepted: 'green', tentative: 'amber', declined: 'red', needsAction: 'gray' };

interface EventForm {
  id?: number;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  location: string;
  description: string;
  onlineMeeting: boolean;
  attendees: string[];
  originalAttendees?: string[];
}

function CalendarPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  const today = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [events, setEvents] = useState<any[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [chat, setChat] = useState<any[]>([]);
  const [chatText, setChatText] = useState('');
  const [form, setForm] = useState<EventForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const cells = useMemo(() => monthGrid(cursor.getFullYear(), cursor.getMonth()), [cursor]);
  const rangeStart = cells[0];
  const rangeEnd = new Date(cells[cells.length - 1].getTime() + 864e5);

  useEffect(() => {
    const key = sp.get('event');
    if (key) setSelectedId(Number(key));
  }, [sp]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api(`/api/calendar/events${qs({ email, start: rangeStart.toISOString(), end: rangeEnd.toISOString(), includeCancelled: 1, limit: 500 })}`),
      api(`/api/calendar/invitations${qs({ email, limit: 50 })}`),
    ])
      .then(([evts, invs]) => { if (!cancelled) { setEvents(evts); setInvitations(invs); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, cursor, tick]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const d = await api(`/api/calendar/events/${id}`);
      setDetail(d);
      if (d.isOnline) {
        const c = await api(`/api/calendar/events/${id}/chat`);
        setChat(c.messages || []);
      } else setChat([]);
    } catch (e: any) {
      toast.push(e.message, 'error');
      setDetail(null);
    }
  }, [toast]);

  useEffect(() => {
    if (selectedId != null) loadDetail(selectedId);
    else { setDetail(null); setChat([]); }
  }, [selectedId, loadDetail, tick]);

  const eventsByDay = useMemo(() => {
    const map: Record<string, any[]> = {};
    for (const e of events) {
      const s = new Date(e.startAt), en = new Date(e.endAt);
      const d = new Date(s.getFullYear(), s.getMonth(), s.getDate());
      const last = new Date(en.getFullYear(), en.getMonth(), en.getDate());
      if (en.getTime() === last.getTime() && en.getTime() > s.getTime()) last.setDate(last.getDate() - 1);
      let guard = 0;
      while (d <= last && guard++ < 60) {
        const k = ymd(d);
        (map[k] ||= []).push(e);
        d.setDate(d.getDate() + 1);
      }
    }
    for (const k of Object.keys(map)) map[k].sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
    return map;
  }, [events]);

  const pending = invitations.filter((i) => i.myResponse === 'needsAction');
  const responded = invitations.filter((i) => i.myResponse !== 'needsAction');
  const upcoming = useMemo(() => events.filter((e) => e.status === 'confirmed' && new Date(e.endAt) >= new Date() && !e.isOrganizer).sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()).slice(0, 5), [events]);

  function openCreate(day?: Date) {
    const start = day ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0) : nextHalfHour();
    const end = new Date(start.getTime() + 30 * 60000);
    setFormError(null);
    setForm({ title: '', startAt: toLocalInput(start), endAt: toLocalInput(end), allDay: false, location: '', description: '', onlineMeeting: true, attendees: [] });
  }

  function openEdit(e: any) {
    setFormError(null);
    const others = (e.attendees || []).filter((a: any) => a.role !== 'organizer').map((a: any) => a.email);
    setForm({
      id: e.id, title: e.title, startAt: toLocalInput(e.startAt), endAt: toLocalInput(e.endAt), allDay: e.allDay, location: e.location || '',
      description: e.description || '', onlineMeeting: e.isOnline, attendees: others, originalAttendees: others,
    });
    setSelectedId(null);
  }

  async function submitForm() {
    if (!form) return;
    if (!form.title.trim()) { setFormError('Title is required'); return; }
    const start = new Date(form.startAt), end = new Date(form.endAt);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) { setFormError('Start and end must be valid date-times'); return; }
    if (end <= start) { setFormError('End time must be after start time'); return; }
    setBusy(true); setFormError(null);
    try {
      if (form.id) {
        const orig = form.originalAttendees || [];
        const added = form.attendees.filter((a) => !orig.includes(a));
        const removed = orig.filter((a) => !form.attendees.includes(a));
        await api(`/api/calendar/events/${form.id}`, {
          method: 'PATCH',
          body: { actor: email, title: form.title, description: form.description, location: form.location, startAt: start.toISOString(), endAt: end.toISOString(), allDay: form.allDay, onlineMeeting: form.onlineMeeting, addAttendees: added, removeAttendees: removed },
        });
        toast.push('Event updated', 'success');
        setForm(null);
        refresh();
        setSelectedId(form.id);
      } else {
        const created = await api('/api/calendar/events', {
          method: 'POST',
          body: { organizer: email, title: form.title, description: form.description, location: form.location, startAt: start.toISOString(), endAt: end.toISOString(), allDay: form.allDay, onlineMeeting: form.onlineMeeting, attendees: form.attendees },
        });
        toast.push(created.isOnline ? 'Meeting created with Teams link and invitations sent' : 'Event created and invitations sent', 'success');
        setForm(null);
        refresh();
        setSelectedId(created.id);
      }
    } catch (e: any) {
      setFormError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function respond(eventId: number, response: 'accepted' | 'tentative' | 'declined') {
    try {
      await api(`/api/calendar/events/${eventId}/respond`, { method: 'POST', body: { email, response } });
      toast.push(`Invitation ${response}`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function cancelEvent(id: number) {
    if (!window.confirm('Cancel this meeting? Attendees will see it as cancelled.')) return;
    try {
      await api(`/api/calendar/events/${id}${qs({ actor: email })}`, { method: 'DELETE' });
      toast.push('Meeting cancelled', 'success');
      setSelectedId(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function sendChat() {
    if (!detail || !chatText.trim()) return;
    try {
      await api(`/api/calendar/events/${detail.id}/chat`, { method: 'POST', body: { author: email, body: chatText } });
      setChatText('');
      const c = await api(`/api/calendar/events/${detail.id}/chat`);
      setChat(c.messages || []);
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const myAttendee = detail?.attendees?.find((a: any) => a.email.toLowerCase() === email.toLowerCase());
  const canRsvp = myAttendee && myAttendee.role !== 'organizer' && detail?.status === 'confirmed';
  const monthLabel = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#6b4fd8', width: 30, height: 30, borderRadius: 8 }}><Icon name="calendar" size={16} /></span> Calendar &amp; Teams</div>
          <div className="page-subtitle">Month calendar for <b>{email}</b>. Create meetings with Microsoft Teams links, respond to invitations, and chat in the meeting lobby — invitations and RSVPs are shared across users.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</button>
          <div className="seg">
            <button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} aria-label="Previous month"><Icon name="chevronLeft" size={14} /></button>
            <button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} aria-label="Next month"><Icon name="chevronRight" size={14} /></button>
          </div>
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn btn-primary" onClick={() => openCreate()}><Icon name="plus" /> New event</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      <div className="cal-layout">
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header">
            <div className="card-title" style={{ fontSize: 16 }}>{monthLabel}</div>
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="row tiny muted" style={{ gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--blue-100)', borderLeft: '3px solid var(--blue-600)', display: 'inline-block' }} /> Meeting</span>
              <span className="row tiny muted" style={{ gap: 5 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: '#eae6fb', borderLeft: '3px solid #6b4fd8', display: 'inline-block' }} /> Teams online</span>
              {loading && <span className="spinner" />}
            </div>
          </div>
          <div className="cal-grid">
            {DOW.map((d) => <div key={d} className="cal-dow">{d}</div>)}
            {cells.map((d) => {
              const key = ymd(d);
              const dayEvents = eventsByDay[key] || [];
              const inMonth = d.getMonth() === cursor.getMonth();
              return (
                <div key={key} className={cn('cal-cell', !inMonth && 'dim', sameDay(d, today) && 'today')} onClick={() => openCreate(d)} title="Click to create an event on this day">
                  <span className="cal-daynum">{d.getDate()}</span>
                  {dayEvents.slice(0, 3).map((e) => (
                    <button
                      key={e.id}
                      className={cn('cal-chip', e.isOnline && 'online', e.status === 'cancelled' && 'cancelled', e.myResponse === 'needsAction' && e.status === 'confirmed' && 'needs')}
                      onClick={(ev) => { ev.stopPropagation(); setSelectedId(e.id); }}
                      title={`${e.title} · ${fmtTime(e.startAt)}–${fmtTime(e.endAt)}${e.isOnline ? ' · Teams' : ''}${e.myResponse === 'needsAction' ? ' · awaiting your response' : ''}`}
                    >
                      {!e.allDay && <span style={{ opacity: .75, marginRight: 3 }}>{fmtTime(e.startAt)}</span>}{e.isOnline && <Icon name="video" size={10} style={{ marginRight: 3, verticalAlign: -1 }} />}{e.title}
                    </button>
                  ))}
                  {dayEvents.length > 3 && <div className="cal-more">+{dayEvents.length - 3} more</div>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="col gap-16">
          <div className="card">
            <div className="card-header">
              <div className="card-title"><Icon name="inbox" size={15} style={{ color: 'var(--amber-700)' }} /> Meeting requests</div>
              {pending.length > 0 && <Badge tone="amber">{pending.length} pending</Badge>}
            </div>
            <div className="card-body flush">
              {pending.length === 0 && <EmptyState icon="check" title="No pending invitations" hint="You're up to date on all meeting requests." />}
              {pending.map((inv) => (
                <div key={inv.id} className="dash-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 7 }}>
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <span className="evt-stripe" style={{ background: inv.isOnline ? '#6b4fd8' : 'var(--blue-600)', minHeight: 34 }} />
                    <div className="grow">
                      <button className="btn-link strong" style={{ textAlign: 'left', fontSize: 13.5 }} onClick={() => setSelectedId(inv.id)}>{inv.title}</button>
                      <div className="small muted">{fmtDateShort(inv.startAt)} · {fmtTime(inv.startAt)}–{fmtTime(inv.endAt)} · {inv.organizerName}</div>
                    </div>
                    {inv.isOnline && <Badge tone="purple"><Icon name="video" size={11} /> Teams</Badge>}
                  </div>
                  <div className="row">
                    <button className="btn btn-sm btn-primary grow" onClick={() => respond(inv.id, 'accepted')}>Accept</button>
                    <button className="btn btn-sm grow" onClick={() => respond(inv.id, 'tentative')}>Tentative</button>
                    <button className="btn btn-sm grow" onClick={() => respond(inv.id, 'declined')}>Decline</button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="calendar" size={15} style={{ color: 'var(--blue-600)' }} /> Upcoming invitations</div></div>
            <div className="card-body flush">
              {upcoming.length === 0 && <EmptyState icon="calendar" title="Nothing coming up" hint="Invitations to meetings organized by others appear here." />}
              {upcoming.map((e) => (
                <div key={e.id} className="evt-row" onClick={() => setSelectedId(e.id)}>
                  <div className="evt-time">{fmtDateShort(e.startAt)}<div className="tiny muted" style={{ fontWeight: 500 }}>{fmtTime(e.startAt)}</div></div>
                  <span className={cn('evt-stripe', e.isOnline && 'online')} />
                  <div className="grow">
                    <div className="strong" style={{ fontSize: 13.5 }}>{e.title}</div>
                    <div className="tiny muted">{e.organizerEmail}</div>
                    <div className="row wrap mt-4" style={{ gap: 4 }}>
                      {e.isOnline && <Badge tone="purple">Teams</Badge>}
                      {e.myResponse && <Badge tone={RESPONSE_TONE[e.myResponse] || 'gray'}>{e.myResponse === 'needsAction' ? 'Awaiting RSVP' : e.myResponse}</Badge>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {responded.length > 0 && (
            <div className="card">
              <div className="card-header"><div className="card-title">Recently answered</div><span className="tiny muted">{responded.length}</span></div>
              <div className="card-body flush">
                {responded.slice(0, 5).map((inv) => (
                  <div key={inv.id} className="evt-row" onClick={() => setSelectedId(inv.id)}>
                    <div className="grow">
                      <div className="strong small">{inv.title}</div>
                      <div className="tiny muted">{fmtDateShort(inv.startAt)} · {inv.organizerName}</div>
                    </div>
                    <Badge tone={RESPONSE_TONE[inv.myResponse] || 'gray'}>{inv.myResponse}</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {selectedId != null && (
        <Drawer
          onClose={() => setSelectedId(null)}
          header={detail ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                {detail.isOnline && <Badge tone="purple"><Icon name="video" size={11} /> Teams online meeting</Badge>}
                {detail.status === 'cancelled' && <Badge tone="red">Cancelled</Badge>}
                {detail.organizerEmail.toLowerCase() === email.toLowerCase() ? <Badge tone="blue">You are the organizer</Badge> : <Badge>Organizer: {detail.organizerName}</Badge>}
              </div>
              <div style={{ fontSize: 19, fontWeight: 700, lineHeight: 1.3 }}>{detail.title}</div>
              <div className="small muted mt-4">{fmtDate(detail.startAt)} · {fmtTime(detail.startAt)}–{fmtTime(detail.endAt)} ({fmtDuration(detail.startAt, detail.endAt)}) · {detail.timezone}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={detail ? (
            <>
              {detail.organizerEmail.toLowerCase() === email.toLowerCase() && detail.status === 'confirmed' && (
                <>
                  <button className="btn btn-danger" onClick={() => cancelEvent(detail.id)}><Icon name="ban" /> Cancel meeting</button>
                  <span className="spacer" />
                  <button className="btn btn-primary" onClick={() => openEdit(detail)}><Icon name="edit" /> Edit</button>
                </>
              )}
              <button className="btn" onClick={() => setSelectedId(null)}>Close</button>
            </>
          ) : undefined}
        >
          {!detail ? <Loading /> : (
            <div className="col gap-16">
              {detail.isOnline && detail.status === 'confirmed' && (
                <div className="card" style={{ borderColor: '#cfc4f3', background: 'linear-gradient(135deg,#f7f4ff,#f2f7ff)' }}>
                  <div className="card-body">
                    <div className="row" style={{ alignItems: 'flex-start' }}>
                      <span className="service-icon" style={{ background: '#6b4fd8' }}><Icon name="video" size={17} /></span>
                      <div className="grow">
                        <div className="strong">Microsoft Teams meeting</div>
                        <div className="small muted">Meeting code <span className="mono strong">{detail.meetingCode}</span> · Dial-in {detail.dialIn}</div>
                      </div>
                      <Link href={`/teams/${detail.meetingCode}`} className="btn btn-primary" target="_blank"><Icon name="video" /> Join meeting</Link>
                    </div>
                    <div className="endpoint-box mt-12" style={{ fontSize: 11.5 }}>{detail.joinUrl}</div>
                  </div>
                </div>
              )}

              {canRsvp && (
                <div className="card">
                  <div className="card-body">
                    <div className="row-between mb-8"><span className="strong small">Your response</span><Badge tone={RESPONSE_TONE[myAttendee.response] || 'gray'} dot>{myAttendee.response === 'needsAction' ? 'Awaiting your response' : myAttendee.response}</Badge></div>
                    <div className="row">
                      <button className={cn('btn btn-sm grow', myAttendee.response === 'accepted' ? 'btn-primary' : '')} onClick={() => respond(detail.id, 'accepted')}>Accept</button>
                      <button className={cn('btn btn-sm grow', myAttendee.response === 'tentative' ? 'btn-primary' : '')} onClick={() => respond(detail.id, 'tentative')}>Tentative</button>
                      <button className={cn('btn btn-sm grow', myAttendee.response === 'declined' ? 'btn-primary' : '')} onClick={() => respond(detail.id, 'declined')}>Decline</button>
                    </div>
                  </div>
                </div>
              )}

              {detail.description && (
                <div>
                  <div className="section-title" style={{ fontSize: 13 }}>Details</div>
                  <div className="desc-block">{detail.description}</div>
                </div>
              )}

              <div className="card"><div className="card-body">
                <dl className="kv">
                  <dt>When</dt><dd>{fmtDateTime(detail.startAt)} → {fmtDateTime(detail.endAt)}</dd>
                  <dt>Organizer</dt><dd>{detail.organizerName} · {detail.organizerEmail}</dd>
                  <dt>Location</dt><dd>{detail.isOnline ? 'Microsoft Teams (online)' : detail.location || '—'}</dd>
                  {detail.location && detail.isOnline && (<><dt>Room</dt><dd>{detail.location}</dd></>)}
                  <dt>Event ID</dt><dd><span className="id-chip">{detail.id}</span></dd>
                </dl>
              </div></div>

              <div>
                <div className="section-title" style={{ fontSize: 13 }}>Attendees ({detail.attendees.length})</div>
                <div className="card"><div className="card-body" style={{ padding: '6px 14px' }}>
                  {detail.attendees.map((a: any) => (
                    <div key={a.email} className="row" style={{ padding: '7px 0', borderBottom: '1px solid var(--line-100)' }}>
                      <Avatar name={a.name || a.email} size="sm" color={users.find((u) => u.email === a.email)?.avatarColor} />
                      <div className="grow" style={{ minWidth: 0 }}>
                        <div className="strong small truncate">{a.name || a.email}{a.email.toLowerCase() === email.toLowerCase() ? ' (you)' : ''}</div>
                        <div className="tiny muted truncate">{a.email}{a.jobTitle ? ` · ${a.jobTitle}` : ''}</div>
                      </div>
                      {a.role === 'optional' && <Badge outline>Optional</Badge>}
                      {a.role === 'organizer' ? <Badge tone="blue">Organizer</Badge> : <Badge tone={RESPONSE_TONE[a.response] || 'gray'} dot>{a.response === 'needsAction' ? 'No response' : a.response}</Badge>}
                    </div>
                  ))}
                </div></div>
              </div>

              {detail.isOnline && (
                <div>
                  <div className="section-title" style={{ fontSize: 13 }}><Icon name="chat" size={14} /> Meeting chat ({chat.length})</div>
                  <div className="card"><div className="card-body" style={{ padding: '8px 14px' }}>
                    {chat.length === 0 && <div className="small muted" style={{ padding: '8px 0' }}>No messages yet. Start the conversation.</div>}
                    {chat.map((m: any) => (
                      <div key={m.id} className="comment">
                        <Avatar name={m.authorName} size="sm" color={users.find((u) => u.email === m.authorEmail)?.avatarColor} />
                        <div className="grow">
                          <div className="row" style={{ gap: 6 }}><span className="strong small">{m.authorName}</span><span className="tiny muted">{fmtRelative(m.createdAt)}</span></div>
                          <div className="comment-body">{m.body}</div>
                        </div>
                      </div>
                    ))}
                    {myAttendee && detail.status === 'confirmed' && (
                      <div className="row mt-8" style={{ paddingTop: 10, borderTop: '1px solid var(--line-100)' }}>
                        <input className="input" placeholder="Message the meeting…" value={chatText} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') sendChat(); }} />
                        <button className="btn btn-primary" onClick={sendChat} disabled={!chatText.trim()}><Icon name="send" /></button>
                      </div>
                    )}
                  </div></div>
                </div>
              )}
            </div>
          )}
        </Drawer>
      )}

      {form && (
        <Modal
          title={form.id ? 'Edit event' : 'New event'} size="lg" onClose={() => setForm(null)}
          footer={<><button className="btn" onClick={() => setForm(null)} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submitForm} disabled={busy}><Icon name="send" /> {busy ? 'Saving…' : form.id ? 'Save changes' : 'Send invitations'}</button></>}
        >
          <div className="form-grid">
            {formError && <ErrorBox message={formError} />}
            <div className="field"><label className="field-label">Title *</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Weekly Engineering Sync" autoFocus /></div>
            <div className="field-row">
              <div className="field"><label className="field-label">Starts</label><input type="datetime-local" className="input" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} /></div>
              <div className="field"><label className="field-label">Ends</label><input type="datetime-local" className="input" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} /></div>
            </div>
            <div className="field">
              <label className="field-label">Attendees</label>
              <RecipientInput value={form.attendees} onChange={(attendees) => setForm({ ...form, attendees })} users={users.filter((u) => u.email !== email)} placeholder="Add required attendees…" />
              <div className="field-hint">Attendees receive an invitation (status: needsAction) and can accept, tentatively accept or decline.</div>
            </div>
            <div className="field">
              <label className="checkbox-row" style={{ padding: '8px 10px', border: form.onlineMeeting ? '1px solid #b9a8ef' : '1px solid var(--line-200)', borderRadius: 8, background: form.onlineMeeting ? '#f7f4ff' : '#fff' }}>
                <input type="checkbox" checked={form.onlineMeeting} onChange={(e) => setForm({ ...form, onlineMeeting: e.target.checked })} />
                <Icon name="video" size={15} style={{ color: '#6b4fd8' }} />
                <span><b>Teams meeting</b> — generate a join link, meeting code and dial-in for this event</span>
              </label>
            </div>
            <div className="field-row">
              <div className="field"><label className="field-label">Location / room</label><input className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Optional (e.g. Room 4B)" /></div>
              <div className="field"><label className="field-label">All day</label>
                <label className="checkbox-row" style={{ height: 34 }}><input type="checkbox" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} /> All-day event</label>
              </div>
            </div>
            <div className="field"><label className="field-label">Description / agenda</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Agenda, preparation notes, dial-in details…" /></div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function CalendarPageWrapper() {
  return (
    <Suspense fallback={<div className="page"><Loading /></div>}>
      <CalendarPage />
    </Suspense>
  );
}
