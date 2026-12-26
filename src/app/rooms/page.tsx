'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { RecipientInput } from '@/components/RecipientInput';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { addDays, cn, fmtDate, fmtDateShort, ymd } from '@/lib/format';

const SLOT = 30;
const AMENITIES = ['tv', 'video-conference', 'whiteboard', 'projector', 'conference-phone'];
const ALL_TIMES: string[] = [];
for (let t = 0; t < 24 * 60; t += SLOT) ALL_TIMES.push(fmtMin(t));

function toMin(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function fmtMin(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
function rangeSlots(open: string, close: string): string[] {
  const out: string[] = [];
  for (let t = toMin(open); t + SLOT <= toMin(close); t += SLOT) out.push(fmtMin(t));
  return out;
}
function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart < bEnd && aEnd > bStart;
}

const ROOM_TONE: Record<string, 'green' | 'amber' | 'gray'> = { active: 'green', maintenance: 'amber', inactive: 'gray' };

export default function RoomsPage() {
  const { email, users, user } = useUser();
  const toast = useToast();
  const [summary, setSummary] = useState<any>(null);
  const [rooms, setRooms] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [date, setDate] = useState(() => ymd(new Date()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [bookingForm, setBookingForm] = useState<any | null>(null);
  const [roomForm, setRoomForm] = useState<any | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/rooms/summary'),
      api('/api/rooms'),
      api(`/api/rooms/bookings${qs({ date, includeCancelled: 1, limit: 500 })}`),
    ]).then(([s, r, b]) => { if (!cancelled) { setSummary(s); setRooms(r); setBookings(b); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [date, tick]);

  const today = ymd(new Date());
  const activeRooms = useMemo(() => rooms.filter((r) => r.status === 'active'), [rooms]);
  const confirmed = useMemo(() => bookings.filter((b) => b.status === 'confirmed'), [bookings]);
  const minOpen = useMemo(() => (activeRooms.length ? Math.min(...activeRooms.map((r) => toMin(r.openTime))) : 8 * 60), [activeRooms]);
  const maxClose = useMemo(() => (activeRooms.length ? Math.max(...activeRooms.map((r) => toMin(r.closeTime))) : 18 * 60), [activeRooms]);
  const slots: number[] = useMemo(() => { const arr: number[] = []; for (let t = minOpen; t + SLOT <= maxClose; t += SLOT) arr.push(t); return arr; }, [minOpen, maxClose]);

  const detail = detailId != null ? bookings.find((b) => b.id === detailId) || null : null;
  const dayBookings = useMemo(() => [...bookings].sort((a, b) => a.startTime.localeCompare(b.startTime) || String(a.roomName).localeCompare(String(b.roomName))), [bookings]);
  const confirmedCount = confirmed.length;

  function openNewBooking(room: any, startTime: string) {
    const openMin = toMin(room.openTime);
    const closeMin = toMin(room.closeTime);
    const s = Math.max(openMin, Math.min(toMin(startTime), closeMin - SLOT));
    const sStr = fmtMin(s);
    const hourEnd = fmtMin(Math.min(s + 60, closeMin));
    const roomBookings = confirmed.filter((b) => b.roomId === room.id);
    const blockedNext = roomBookings.some((b) => overlaps(sStr, hourEnd, b.startTime, b.endTime));
    setBookingForm({
      roomId: room.id, title: '', date, startTime: sStr, endTime: blockedNext ? fmtMin(s + SLOT) : hourEnd,
      organizer: email, attendees: [], purpose: '',
    });
  }

  function editBooking(b: any) {
    setDetailId(null);
    setBookingForm({ id: b.id, roomId: b.roomId, title: b.title, date: b.date, startTime: b.startTime, endTime: b.endTime, organizer: b.organizerEmail, attendees: b.attendees || [], purpose: b.purpose || '' });
  }

  async function cancelBooking(b: any) {
    if (!window.confirm(`Cancel booking "${b.title}" (${b.roomName}, ${b.date} ${b.startTime}–${b.endTime})?`)) return;
    try {
      await api(`/api/rooms/bookings/${b.id}${qs({ actor: email, reason: 'Cancelled from UI' })}`, { method: 'DELETE' });
      toast.push('Booking cancelled — the slot is free again', 'success');
      setDetailId(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const displayDate = fmtDate(date);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#0e7490', width: 30, height: 30, borderRadius: 8 }}><Icon name="door" size={16} /></span> Room Booking</div>
          <div className="page-subtitle">Meeting rooms with a name, maximum seats and opening hours on 30-minute blocks (e.g. 08:30–11:00). Every booking belongs to an account (organizer) and can include a list of participants from the shared employee directory. Click a free slot to book it.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setRoomForm({ name: '', capacity: 6, location: '', openTime: '08:30', closeTime: '17:30', amenities: [], extraAmenities: '', description: '', status: 'active' })}><Icon name="plus" /> New room</button>
          <button className="btn btn-primary" onClick={() => activeRooms.length && openNewBooking(activeRooms[0], activeRooms[0].openTime)} disabled={!activeRooms.length}><Icon name="plus" /> New booking</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12"><div className="card-body">
          <div className="stat-tiles">
            <div className="stat-tile"><div className="v">{summary.rooms.active} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/ {summary.rooms.total} rooms</span></div><div className="l">Active rooms · {summary.rooms.totalSeats} seats</div></div>
            <div className="stat-tile"><div className="v">{summary.today.bookings}</div><div className="l">Confirmed bookings today</div></div>
            <div className="stat-tile"><div className="v">{summary.today.utilization}%</div><div className="l">Slot utilization today ({summary.today.bookedSlots}/{summary.today.totalSlots} blocks)</div></div>
            <div className="stat-tile"><div className="v">{summary.bookings.next7Days}</div><div className="l">Bookings in the next 7 days</div></div>
          </div>
        </div></div>
      )}

      <div className="card mb-12">
        <div className="card-body" style={{ padding: '10px 12px' }}>
          <div className="toolbar">
            <button className="btn btn-sm btn-icon" onClick={() => setDate(ymd(addDays(new Date(`${date}T00:00:00`), -1)))} title="Previous day"><Icon name="chevronLeft" /></button>
            <button className={cn('btn btn-sm', date === today && 'btn-primary')} onClick={() => setDate(today)}>Today</button>
            <button className="btn btn-sm btn-icon" onClick={() => setDate(ymd(addDays(new Date(`${date}T00:00:00`), 1)))} title="Next day"><Icon name="chevronRight" /></button>
            <input type="date" className="input input-sm" style={{ width: 160 }} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <span className="strong" style={{ marginLeft: 6 }}>{displayDate}</span>
            <span className="pill">{confirmedCount} confirmed booking{confirmedCount === 1 ? '' : 's'}</span>
            <span className="spacer" />
            <span className="tiny muted">Blocks are 30 minutes · times are office local time</span>
            {loading && <span className="spinner" />}
          </div>
        </div>
      </div>

      <div className="card mb-16" style={{ overflow: 'hidden' }}>
        <div className="card-header">
          <div className="card-title">Schedule board</div>
          <div className="row wrap" style={{ gap: 10 }}>
            <span className="row tiny muted" style={{ gap: 5 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: '#0972d3', display: 'inline-block' }} /> Your booking</span>
            <span className="row tiny muted" style={{ gap: 5 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: '#0e7490', display: 'inline-block' }} /> Colleague booking</span>
            <span className="row tiny muted" style={{ gap: 5 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: '#eef1f4', display: 'inline-block' }} /> Outside opening hours</span>
          </div>
        </div>
        {!summary && loading ? <Loading label="Loading rooms…" /> : rooms.length === 0 ? (
          <EmptyState icon="door" title="No rooms yet" hint="Create the first meeting room." action={<button className="btn btn-primary" onClick={() => setRoomForm({ name: '', capacity: 6, location: '', openTime: '08:30', closeTime: '17:30', amenities: [], extraAmenities: '', description: '', status: 'active' })}><Icon name="plus" /> New room</button>} />
        ) : (
          <div className="rb-scroll">
            <div className="rb-grid" style={{ gridTemplateColumns: `210px repeat(${slots.length}, minmax(46px, 1fr))`, minWidth: 210 + slots.length * 48 }}>
              <div className="rb-corner">Room / time</div>
              {slots.map((t) => (
                <div key={t} className={cn('rb-time', t % 60 === 0 && 'hour')}>{fmtMin(t)}</div>
              ))}
              {activeRooms.map((room, ri) => {
                const openMin = toMin(room.openTime);
                const closeMin = toMin(room.closeTime);
                const rBook = confirmed.filter((b) => b.roomId === room.id);
                return (
                  <div key={room.id} style={{ display: 'contents' }}>
                    <button type="button" className="rb-room" style={{ gridColumn: 1, gridRow: ri + 2 }} onClick={() => setRoomForm({ id: room.id, name: room.name, capacity: room.capacity, location: room.location || '', openTime: room.openTime, closeTime: room.closeTime, amenities: room.amenities || [], extraAmenities: '', description: room.description || '', status: room.status })} title="Edit room">
                      <span className="strong">{room.name}</span>
                      <span className="tiny muted truncate">{room.openTime}–{room.closeTime} · {room.capacity} seats</span>
                      <span className="tiny muted truncate">{room.location}</span>
                    </button>
                    {slots.map((t, k) => {
                      const s = fmtMin(t), e = fmtMin(t + SLOT);
                      const inHours = t >= openMin && t + SLOT <= closeMin;
                      const busy = rBook.some((b) => overlaps(s, e, b.startTime, b.endTime));
                      if (!inHours) return <div key={k} className="rb-slot off" style={{ gridColumn: k + 2, gridRow: ri + 2 }} />;
                      return (
                        <button key={k} type="button" className={cn('rb-slot', busy && 'busy')} style={{ gridColumn: k + 2, gridRow: ri + 2 }} onClick={() => openNewBooking(room, s)} title={busy ? `${room.name} · ${s}–${e} (booked)` : `Book ${room.name} at ${s}`} aria-label={`Book ${room.name} from ${s}`} />
                      );
                    })}
                    {rBook.map((b) => {
                      const startIdx = Math.round((toMin(b.startTime) - minOpen) / SLOT);
                      const span = Math.max(1, Math.round((toMin(b.endTime) - toMin(b.startTime)) / SLOT));
                      const mine = b.organizerEmail.toLowerCase() === email.toLowerCase();
                      return (
                        <button
                          key={b.id} type="button" className={cn('rb-booking', mine && 'mine')} style={{ gridColumn: `${2 + startIdx} / span ${span}`, gridRow: ri + 2 }}
                          onClick={() => setDetailId(b.id)} title={`${b.title} · ${b.startTime}–${b.endTime} · ${b.organizerName} · ${b.participantCount}/${room.capacity} participants`}
                        >
                          <span className="rb-booking-title">{b.title}</span>
                          <span className="rb-booking-meta">{b.startTime}–{b.endTime} · {b.organizerName?.split(' ')[0]} · {b.participantCount}p</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="dash-grid">
        <div className="card">
          <div className="card-header">
            <div className="card-title"><Icon name="list" size={15} /> Bookings on {fmtDateShort(date)}</div>
            <span className="tiny muted">{dayBookings.length} record{dayBookings.length === 1 ? '' : 's'} (incl. cancelled)</span>
          </div>
          <div className="card-body flush">
            {dayBookings.length === 0 ? <EmptyState icon="door" title="No bookings on this day" hint="Pick a free slot on the board to create one." /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Time</th><th>Room</th><th>Booking</th><th>Organizer</th><th className="num">People</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {dayBookings.map((b) => (
                      <tr key={b.id} className={cn('clickable', b.status === 'cancelled' && 'muted')} onClick={() => setDetailId(b.id)}>
                        <td className="small strong nowrap">{b.startTime}–{b.endTime}<div className="cell-sub">{b.durationMinutes} min</div></td>
                        <td className="small">{b.roomName}<div className="cell-sub">{b.roomLocation}</div></td>
                        <td><div className="cell-main">{b.title}</div>{b.purpose && <div className="cell-sub truncate" style={{ maxWidth: 260 }}>{b.purpose}</div>}</td>
                        <td className="small">{b.organizerName}</td>
                        <td className="num small">{b.participantCount}/{b.capacity ?? '—'}</td>
                        <td><Badge tone={b.status === 'confirmed' ? 'green' : 'gray'} dot>{b.status}</Badge></td>
                        <td onClick={(e) => e.stopPropagation()}>
                          {b.status === 'confirmed' && (
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                              <button className="btn btn-sm" onClick={() => editBooking(b)}>Edit</button>
                              <button className="btn btn-sm btn-danger" onClick={() => cancelBooking(b)}>Cancel</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title"><Icon name="door" size={15} /> Rooms</div>
            <button className="btn btn-sm" onClick={() => setRoomForm({ name: '', capacity: 6, location: '', openTime: '08:30', closeTime: '17:30', amenities: [], extraAmenities: '', description: '', status: 'active' })}><Icon name="plus" /> New room</button>
          </div>
          <div className="card-body flush">
            {rooms.map((r) => {
              const count = confirmed.filter((b) => b.roomId === r.id).length;
              return (
                <div key={r.id} className="dash-item" style={{ alignItems: 'flex-start' }}>
                  <span className="service-icon" style={{ background: r.status === 'active' ? '#0e7490' : r.status === 'maintenance' ? '#946200' : '#5f6b7a', width: 30, height: 30, borderRadius: 8 }}><Icon name="door" size={15} /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <span className="strong">{r.name}</span>
                      <Badge tone={ROOM_TONE[r.status] || 'gray'} dot>{r.status}</Badge>
                      <Badge outline>{r.capacity} seats</Badge>
                      <Badge tone="teal">{r.openTime}–{r.closeTime} · {r.slotsPerDay} blocks</Badge>
                    </div>
                    <div className="small muted">{r.location}{r.description ? ` · ${r.description}` : ''}</div>
                    <div className="row wrap mt-4" style={{ gap: 4 }}>
                      {(r.amenities || []).map((a: string) => <span key={a} className="tag">{a}</span>)}
                      <span className="tiny muted">· {count} booking{count === 1 ? '' : 's'} on {fmtDateShort(date)}</span>
                    </div>
                  </div>
                  <button className="btn btn-sm" onClick={() => setRoomForm({ id: r.id, name: r.name, capacity: r.capacity, location: r.location || '', openTime: r.openTime, closeTime: r.closeTime, amenities: r.amenities || [], extraAmenities: '', description: r.description || '', status: r.status })}><Icon name="edit" /> Edit</button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {bookingForm && (
        <BookingModal
          initial={bookingForm} rooms={rooms} users={users} email={email}
          onClose={() => setBookingForm(null)}
          onSaved={() => { setBookingForm(null); refresh(); }}
        />
      )}

      {roomForm && (
        <RoomModal
          initial={roomForm}
          onClose={() => setRoomForm(null)}
          onSaved={() => { setRoomForm(null); refresh(); }}
        />
      )}

      {detail && (
        <Modal
          title={detail.title} subtitle={`${detail.roomName} · ${fmtDate(detail.date)} · ${detail.startTime}–${detail.endTime} (${detail.durationMinutes} min)`} onClose={() => setDetailId(null)}
          footer={
            <>
              {detail.status === 'confirmed' && <button className="btn btn-danger" onClick={() => cancelBooking(detail)}><Icon name="ban" /> Cancel booking</button>}
              <span className="spacer" />
              <button className="btn" onClick={() => setDetailId(null)}>Close</button>
              {detail.status === 'confirmed' && <button className="btn btn-primary" onClick={() => editBooking(detail)}><Icon name="edit" /> Edit booking</button>}
            </>
          }
        >
          <div className="col gap-12">
            <div className="row wrap" style={{ gap: 6 }}>
              <Badge tone={detail.status === 'confirmed' ? 'green' : 'gray'} dot>{detail.status}</Badge>
              <Badge outline><Icon name="door" size={11} /> {detail.roomName}</Badge>
              <Badge tone="teal">{detail.roomLocation}</Badge>
              <Badge tone="blue">{detail.participantCount}/{detail.capacity ?? '—'} participants</Badge>
              <Badge outline>Booking #{detail.id}</Badge>
            </div>
            {detail.cancelReason && <div className="alert alert-warn"><Icon name="info" size={15} /><div>Cancelled: {detail.cancelReason}</div></div>}
            <dl className="kv">
              <dt>Date</dt><dd>{fmtDate(detail.date)}</dd>
              <dt>Time</dt><dd>{detail.startTime} – {detail.endTime} ({detail.durationMinutes} minutes = {detail.durationMinutes / SLOT} blocks of {SLOT} min)</dd>
              <dt>Organizer (account)</dt><dd>{detail.organizerName} · {detail.organizerEmail}</dd>
              <dt>Purpose</dt><dd>{detail.purpose || '—'}</dd>
              <dt>Created by</dt><dd>{detail.createdBy || '—'}</dd>
            </dl>
            <div>
              <div className="field-label mb-8">Participants ({detail.participantCount})</div>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="recipient-chip">{detail.organizerName} · organizer</span>
                {(detail.attendeeDetails || []).map((a: any) => (
                  <span key={a.email} className="recipient-chip" title={a.jobTitle || a.email}>{a.name}</span>
                ))}
                {(detail.attendeeDetails || []).length === 0 && <span className="small muted">No additional participants assigned.</span>}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ───────────────────────────── Booking modal ───────────────────────────── */

function BookingModal({ initial, rooms, users, email, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const room = rooms.find((r: any) => r.id === Number(form.roomId)) || rooms[0];
  const openMin = toMin(room.openTime);
  const closeMin = toMin(room.closeTime);
  const startOptions = rangeSlots(room.openTime, room.closeTime);
  const endOptions: string[] = [];
  for (let t = toMin(form.startTime) + SLOT; t <= closeMin; t += SLOT) endOptions.push(fmtMin(t));

  useEffect(() => {
    const s = toMin(form.startTime);
    const e = toMin(form.endTime);
    if (s < openMin || s + SLOT > closeMin) {
      const ns = fmtMin(openMin);
      setForm((f: any) => ({ ...f, startTime: ns, endTime: fmtMin(Math.min(openMin + 60, closeMin)) }));
    } else if (!(e > s) || e > closeMin) {
      setForm((f: any) => ({ ...f, endTime: fmtMin(Math.min(s + SLOT, closeMin)) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.roomId]);

  const participants = useMemo(() => {
    const list = [String(form.organizer || '').toLowerCase(), ...(form.attendees || []).map((a: string) => a.toLowerCase()).filter((a: string) => a !== String(form.organizer || '').toLowerCase())];
    return [...new Set(list)].filter(Boolean);
  }, [form.organizer, form.attendees]);
  const overCapacity = participants.length > room.capacity;
  const duration = toMin(form.endTime) - toMin(form.startTime);

  function changeStart(startTime: string) {
    const s = toMin(startTime);
    const curEnd = toMin(form.endTime);
    const nextEnd = curEnd > s && curEnd <= closeMin ? curEnd : Math.min(s + 60, closeMin);
    setForm({ ...form, startTime, endTime: fmtMin(nextEnd) });
  }

  async function submit() {
    if (!form.title.trim()) { setErr('Title is required'); return; }
    if (!(toMin(form.endTime) > toMin(form.startTime))) { setErr('End time must be after start time'); return; }
    setBusy(true); setErr(null);
    try {
      const body = { room: room.id, title: form.title, date: form.date, startTime: form.startTime, endTime: form.endTime, organizer: form.organizer, attendees: form.attendees, purpose: form.purpose, actor: email };
      if (form.id) await api(`/api/rooms/bookings/${form.id}`, { method: 'PATCH', body });
      else await api('/api/rooms/bookings', { method: 'POST', body });
      toast.push(form.id ? 'Booking updated' : `Booked ${room.name} · ${form.startTime}–${form.endTime}`, 'success');
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title={form.id ? 'Edit booking' : 'Book a meeting room'} size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || overCapacity}><Icon name="check" /> {busy ? 'Saving…' : form.id ? 'Save changes' : `Book ${form.startTime}–${form.endTime}`}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field">
          <label className="field-label">Room *</label>
          <select className="select" value={form.roomId} onChange={(e) => setForm({ ...form, roomId: Number(e.target.value) })}>
            {rooms.filter((r: any) => r.status === 'active' || r.id === Number(form.roomId)).map((r: any) => (
              <option key={r.id} value={r.id}>{r.name} — {r.capacity} seats · {r.openTime}–{r.closeTime} · {r.location}</option>
            ))}
          </select>
          <div className="field-hint">Available in 30-minute blocks: {room.openTime} → {room.closeTime} ({rangeSlots(room.openTime, room.closeTime).length} blocks/day).</div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Title *</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Sprint planning" autoFocus /></div>
          <div className="field"><label className="field-label">Date *</label><input type="date" className="input" value={form.date} min={ymd(new Date())} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Start (30-min block)</label>
            <select className="select" value={form.startTime} onChange={(e) => changeStart(e.target.value)}>{startOptions.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">End</label>
            <select className="select" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })}>{endOptions.includes(form.endTime) ? null : <option value={form.endTime}>{form.endTime}</option>}{endOptions.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Duration</label><div className="input mono" style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-subtle)' }}>{duration > 0 ? `${duration} min · ${duration / SLOT} blocks` : '—'}</div></div>
        </div>
        <div className="field">
          <label className="field-label">Organizer (account) *</label>
          <select className="select" value={form.organizer} onChange={(e) => setForm({ ...form, organizer: e.target.value })}>
            {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} ({u.email})</option>)}
          </select>
          <div className="field-hint">Every booking belongs to an account from the shared employee directory; the organizer is counted as a participant.</div>
        </div>
        <div className="field">
          <label className="field-label">Participants (assign attendees)</label>
          <RecipientInput value={form.attendees} onChange={(attendees) => setForm({ ...form, attendees })} users={users.filter((u: any) => u.email !== form.organizer)} placeholder="Add participants by name or email…" />
          <div className={cn('field-hint', overCapacity && 'strong')} style={overCapacity ? { color: 'var(--red-600)' } : undefined}>
            {participants.length} / {room.capacity} seats used{overCapacity ? ` — too many participants for ${room.name}. Remove ${participants.length - room.capacity} or pick a larger room.` : ` · ${Math.max(0, room.capacity - participants.length)} seat(s) left`}
          </div>
        </div>
        <div className="field"><label className="field-label">Purpose / agenda</label><textarea className="textarea" style={{ minHeight: 64 }} value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="What is the meeting about?" /></div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Room modal ───────────────────────────── */

function RoomModal({ initial, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const slotsPerDay = Math.max(0, Math.round((toMin(form.closeTime) - toMin(form.openTime)) / SLOT));
  const validRange = toMin(form.closeTime) > toMin(form.openTime) && toMin(form.openTime) % SLOT === 0 && toMin(form.closeTime) % SLOT === 0;

  function toggleAmenity(a: string) {
    const list: string[] = form.amenities || [];
    setForm({ ...form, amenities: list.includes(a) ? list.filter((x) => x !== a) : [...list, a] });
  }

  async function submit() {
    if (!form.name.trim()) { setErr('Room name is required'); return; }
    if (!validRange) { setErr('Closing time must be after opening time (30-minute blocks)'); return; }
    setBusy(true); setErr(null);
    try {
      const extra = String(form.extraAmenities || '').split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean);
      const amenities = [...new Set([...(form.amenities || []), ...extra])];
      const body = { name: form.name, capacity: Number(form.capacity), location: form.location, openTime: form.openTime, closeTime: form.closeTime, amenities, description: form.description, status: form.status };
      if (form.id) await api(`/api/rooms/rooms/${form.id}`, { method: 'PATCH', body });
      else await api('/api/rooms/rooms', { method: 'POST', body });
      toast.push(form.id ? `Room "${form.name}" updated` : `Room "${form.name}" created`, 'success');
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  async function remove() {
    if (!window.confirm(`Delete room "${form.name}"? Rooms with booking history can only be deactivated.`)) return;
    setBusy(true); setErr(null);
    try {
      await api(`/api/rooms/rooms/${form.id}`, { method: 'DELETE' });
      toast.push(`Room "${form.name}" deleted`, 'success');
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal
      title={form.id ? `Edit room — ${form.name}` : 'New meeting room'} size="lg" onClose={onClose}
      footer={<>{form.id && <button className="btn btn-danger" onClick={remove} disabled={busy}><Icon name="trash" /> Delete</button>}<span className="spacer" /><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !validRange}>{busy ? 'Saving…' : form.id ? 'Save changes' : 'Create room'}</button></>}
    >
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Room name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Orchard" autoFocus /></div>
          <div className="field"><label className="field-label">Location</label><input className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Building / floor / office" /></div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Max seats *</label><input type="number" min={1} max={500} className="input" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} /></div>
          <div className="field"><label className="field-label">Opening time (30-min block)</label>
            <select className="select" value={form.openTime} onChange={(e) => setForm({ ...form, openTime: e.target.value })}>{ALL_TIMES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Closing time</label>
            <select className="select" value={form.closeTime} onChange={(e) => setForm({ ...form, closeTime: e.target.value })}>{ALL_TIMES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
          </div>
        </div>
        <div className="alert alert-info" style={{ padding: '8px 10px' }}>
          <Icon name="clock" size={15} style={{ flex: 'none', marginTop: 1 }} />
          <div>{validRange ? <>Bookable window <b>{form.openTime} – {form.closeTime}</b> = <b>{slotsPerDay}</b> blocks of 30 minutes per day. Bookings must start and end on :00 or :30 inside this window.</> : <b style={{ color: 'var(--red-600)' }}>Closing time must be after opening time.</b>}</div>
        </div>
        <div className="field">
          <label className="field-label">Amenities</label>
          <div className="row wrap" style={{ gap: 6 }}>
            {AMENITIES.map((a) => (
              <button key={a} type="button" className={cn('btn btn-sm', (form.amenities || []).includes(a) && 'btn-primary')} onClick={() => toggleAmenity(a)}>{a}</button>
            ))}
          </div>
          <input className="input input-sm mt-8" value={form.extraAmenities} onChange={(e) => setForm({ ...form, extraAmenities: e.target.value })} placeholder="Other amenities (comma-separated), e.g. standing-desk, phone-booth" />
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Status</label>
            <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active — bookable</option><option value="maintenance">Maintenance — not bookable</option><option value="inactive">Inactive — not bookable</option></select>
          </div>
          <div className="field"><label className="field-label">Description</label><input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional note" /></div>
        </div>
      </div>
    </Modal>
  );
}
