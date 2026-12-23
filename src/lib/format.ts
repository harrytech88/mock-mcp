export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function initials(name?: string | null): string {
  if (!name) return '?';
  const parts = name.replace(/[^\p{L}\p{N} ._-]/gu, '').split(/[\s._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const D = (iso?: string | null) => (iso ? new Date(iso) : null);

export function fmtDateTime(iso?: string | null): string {
  const d = D(iso);
  if (!d || isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function fmtDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function fmtTime(iso?: string | null): string {
  const d = D(iso);
  if (!d || isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function fmtRelative(iso?: string | null): string {
  const d = D(iso);
  if (!d || isNaN(d.getTime())) return '—';
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const abs = Math.abs(diff);
  if (abs < 60_000) return diff >= 0 ? 'just now' : 'in <1m';
  if (abs < 3_600_000) return diff >= 0 ? `${Math.floor(abs / 60_000)}m ago` : `in ${Math.floor(abs / 60_000)}m`;
  if (abs < 86_400_000) return diff >= 0 ? `${Math.floor(abs / 3_600_000)}h ago` : `in ${Math.floor(abs / 3_600_000)}h`;
  if (abs < 7 * 86_400_000) return diff >= 0 ? `${Math.floor(abs / 86_400_000)}d ago` : `in ${Math.floor(abs / 86_400_000)}d`;
  return fmtDateShort(iso);
}

export function fmtBytes(n?: number | null): string {
  const v = Number(n || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} KB`;
  return `${(v / (1024 * 1024)).toFixed(1)} MB`;
}

export function fmtMoney(n?: number | null): string {
  const v = Number(n || 0);
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${Math.round(v).toLocaleString('en-US')}`;
  return `$${v.toLocaleString('en-US')}`;
}

export function fmtMoneyExact(n?: number | null): string {
  return `$${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

export function fmtDuration(startIso: string, endIso: string): string {
  const mins = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 42-cell month grid starting on Monday. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const dow = (first.getDay() + 6) % 7; // Monday = 0
  const start = addDays(first, -dow);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Value for <input type="datetime-local"> from an ISO string or Date. */
export function toLocalInput(value?: string | Date | null): string {
  const d = value ? new Date(value) : new Date();
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Round a Date up to the next 30-minute boundary. */
export function nextHalfHour(d: Date = new Date()): Date {
  const c = new Date(d);
  c.setSeconds(0, 0);
  c.setMinutes(c.getMinutes() + (30 - (c.getMinutes() % 30)));
  return c;
}

export function shortEmail(email?: string | null): string {
  return (email || '').split('@')[0];
}

export function localpart(email?: string | null): string {
  return shortEmail(email);
}
