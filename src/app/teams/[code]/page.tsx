'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, ErrorBox, Loading, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api } from '@/lib/client';
import { fmtDate, fmtDuration, fmtRelative, fmtTime } from '@/lib/format';

export default function TeamsMeetingPage() {
  const params = useParams<{ code: string }>();
  const code = decodeURIComponent(String(params.code || ''));
  const { email, users } = useUser();
  const toast = useToast();
  const [meeting, setMeeting] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(true);
  const [chatText, setChatText] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    api(`/api/calendar/meetings/${encodeURIComponent(code)}`).then((m) => { setMeeting(m); setError(null); }).catch((e) => setError(e.message));
  }, [code]);

  useEffect(() => { load(); }, [load]);

  const isParticipant = meeting?.attendees?.some((a: any) => a.email.toLowerCase() === email.toLowerCase());

  async function send() {
    if (!chatText.trim()) return;
    setSending(true);
    try {
      await api(`/api/calendar/meetings/${encodeURIComponent(code)}/chat`, { method: 'POST', body: { author: email, body: chatText } });
      setChatText('');
      load();
    } catch (e: any) {
      toast.push(e.message, 'error');
    } finally {
      setSending(false);
    }
  }

  if (error) {
    return (
      <div className="page">
        <ErrorBox message={error} />
        <div className="mt-12"><Link href="/calendar" className="btn"><Icon name="chevronLeft" /> Back to calendar</Link></div>
      </div>
    );
  }
  if (!meeting) return <div className="page"><Loading label="Joining Teams meeting…" /></div>;

  const cancelled = meeting.status === 'cancelled';

  return (
    <div className="page">
      <div className="crumbs"><Link href="/calendar">Calendar &amp; Teams</Link><Icon name="chevronRight" /><span>Meeting lobby</span></div>

      <div className="hero" style={{ background: 'linear-gradient(120deg, #2b1d5c 0%, #4b2f9e 55%, #5b4bd6 100%)' }}>
        <div>
          <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
            <Badge tone="purple" dot>Microsoft Teams meeting</Badge>
            {cancelled && <Badge tone="red">Cancelled</Badge>}
            <span className="tiny mono" style={{ color: '#d9d2ff' }}>{meeting.meetingCode}</span>
          </div>
          <h2>{meeting.title}</h2>
          <p>{fmtDate(meeting.startAt)} · {fmtTime(meeting.startAt)}–{fmtTime(meeting.endAt)} ({fmtDuration(meeting.startAt, meeting.endAt)}) · Organized by {meeting.organizerName}</p>
          <div className="row wrap mt-12" style={{ gap: 8 }}>
            {!joined ? (
              <button className="btn btn-primary" disabled={cancelled} onClick={() => { setJoined(true); toast.push('Joined the meeting lobby (mock)', 'success'); }}><Icon name="video" /> Join now</button>
            ) : (
              <>
                <button className="btn" onClick={() => setMuted((v) => !v)}><Icon name={muted ? 'ban' : 'phone'} /> {muted ? 'Unmute' : 'Mute'}</button>
                <button className="btn" onClick={() => setCamOff((v) => !v)}><Icon name="video" /> {camOff ? 'Start camera' : 'Stop camera'}</button>
                <button className="btn btn-danger" onClick={() => setJoined(false)}><Icon name="close" /> Leave</button>
              </>
            )}
            <Link href="/calendar" className="btn"><Icon name="calendar" /> Calendar</Link>
          </div>
        </div>
        <div style={{ textAlign: 'right', position: 'relative', zIndex: 1 }}>
          <div className="tiny" style={{ color: '#c9c0ff', textTransform: 'uppercase', letterSpacing: '.08em', fontWeight: 700 }}>Dial-in</div>
          <div className="mono strong" style={{ marginTop: 2 }}>{meeting.dialIn}</div>
          {joined && <div className="mt-8"><Badge tone="green" dot>Connected as {users.find((u) => u.email === email)?.name || email}</Badge></div>}
        </div>
      </div>

      <div className="dash-grid">
        <div className="col gap-16">
          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="video" size={15} style={{ color: '#6b4fd8' }} /> {joined ? 'Meeting stage' : 'Lobby'}</div><span className="tiny muted">{meeting.attendees.length} participants</span></div>
            <div className="card-body">
              {joined ? (
                <div style={{ background: '#101827', borderRadius: 10, aspectRatio: '16 / 8', display: 'grid', placeItems: 'center', color: '#cfd8e6', position: 'relative', overflow: 'hidden' }}>
                  <div style={{ textAlign: 'center' }}>
                    <Avatar name={users.find((u) => u.email === email)?.name || email} size="lg" color={users.find((u) => u.email === email)?.avatarColor} />
                    <div className="strong mt-8" style={{ color: '#fff' }}>{users.find((u) => u.email === email)?.name || email}</div>
                    <div className="tiny" style={{ color: '#93a4bb' }}>{camOff ? 'Camera off · ' : ''}{muted ? 'Muted' : 'Mic on'} · mock stage</div>
                  </div>
                  <div className="row" style={{ position: 'absolute', left: 12, bottom: 10, gap: 6 }}>
                    <Badge tone="purple" dot>Teams mock</Badge>
                    <Badge>{meeting.meetingCode}</Badge>
                  </div>
                </div>
              ) : (
                <div className="empty" style={{ padding: '28px 12px' }}>
                  <div className="empty-icon" style={{ background: '#efeafd', color: '#6b4fd8' }}><Icon name="video" size={20} /></div>
                  <div className="strong" style={{ color: 'var(--ink-700)' }}>{cancelled ? 'This meeting was cancelled' : 'You are in the lobby'}</div>
                  <div className="small">Click <b>Join now</b> to enter the mock meeting stage. Chat is available on the right.</div>
                </div>
              )}
              {meeting.description && <div className="desc-block mt-12">{meeting.description}</div>}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="users" size={15} /> Participants</div><span className="tiny muted">{meeting.attendees.length}</span></div>
            <div className="card-body flush">
              {meeting.attendees.map((a: any) => (
                <div key={a.email} className="dash-item" style={{ alignItems: 'center' }}>
                  <Avatar name={a.name || a.email} size="sm" color={users.find((u) => u.email === a.email)?.avatarColor} />
                  <div className="grow">
                    <div className="strong small">{a.name || a.email}{a.email.toLowerCase() === email.toLowerCase() ? ' (you)' : ''}</div>
                    <div className="tiny muted">{a.email}{a.jobTitle ? ` · ${a.jobTitle}` : ''}</div>
                  </div>
                  {a.role === 'organizer' && <Badge tone="blue">Organizer</Badge>}
                  <Badge tone={a.response === 'accepted' ? 'green' : a.response === 'declined' ? 'red' : a.response === 'tentative' ? 'amber' : 'gray'} dot>{a.response === 'needsAction' ? 'Not responded' : a.response}</Badge>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><div className="card-title"><Icon name="chat" size={15} style={{ color: '#6b4fd8' }} /> Meeting chat</div><span className="tiny muted">{meeting.messages.length} messages</span></div>
          <div className="card-body" style={{ maxHeight: 440, overflowY: 'auto' }}>
            {meeting.messages.length === 0 && <div className="small muted">No messages yet. Say hello 👋</div>}
            {meeting.messages.map((m: any) => (
              <div key={m.id} className="comment">
                <Avatar name={m.authorName} size="sm" color={users.find((u) => u.email === m.authorEmail)?.avatarColor} />
                <div className="grow">
                  <div className="row" style={{ gap: 6 }}><span className="strong small">{m.authorName}</span><span className="tiny muted">{fmtRelative(m.createdAt)}</span></div>
                  <div className="comment-body">{m.body}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="card-footer" style={{ borderRadius: '0 0 10px 10px' }}>
            {isParticipant ? (
              <div className="row">
                <input className="input" placeholder="Type a message…" value={chatText} onChange={(e) => setChatText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} />
                <button className="btn btn-primary" onClick={send} disabled={sending || !chatText.trim()}><Icon name="send" /></button>
              </div>
            ) : (
              <div className="small">Acting as <b>{email}</b>, who is not an attendee of this meeting. Switch to a participant (e.g. alex.chen@acme.com) to post in the chat.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
