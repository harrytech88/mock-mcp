import { randomUUID } from 'node:crypto';
import { query, one, tx, isSqlite } from '../db';
import { AppError, badRequest, notFound } from '../errors';
import { requireUser, getUser, userMap } from './directory';
import * as mail from './mail';

export const DEVICE_TYPES = ['case_pc', 'laptop', 'monitor', 'thinclient'] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  case_pc: 'Case PC',
  laptop: 'Laptop',
  monitor: 'Monitor',
  thinclient: 'ThinClient',
};

/** Base per-employee quota. Monitors get +1 bonus allowance while the employee holds a ThinClient (max 3). */
export const BASE_QUOTA: Record<DeviceType, number> = {
  case_pc: 1,
  laptop: 1,
  monitor: 2,
  thinclient: 1,
};
export const MONITOR_BONUS_PER_THINCLIENT = 1;

export const ASSET_STATUSES = ['in_stock', 'reserved', 'assigned', 'maintenance', 'retired'] as const;
export const TICKET_STATUSES = ['created', 'checked', 'approved', 'assigned', 'provisioned', 'closed', 'cancelled'] as const;
export const ACTIVE_TICKET_STATUSES = ['created', 'checked', 'approved', 'assigned', 'provisioned'] as const;

export const IT_ASSET_EMAIL = 'david.okafor@acme.com';
export const IT_ASSET_NAME = 'IT Asset Desk';

const LIKE = isSqlite() ? 'LIKE' : 'ILIKE';
const ASSET_PREFIX: Record<DeviceType, string> = {
  case_pc: 'ACME-PC',
  laptop: 'ACME-LT',
  monitor: 'ACME-MN',
  thinclient: 'ACME-TC',
};

function checkEnum<T extends string>(value: string, allowed: readonly T[], label: string): T {
  const match = allowed.find((a) => a.toLowerCase() === String(value).toLowerCase());
  if (!match) throw new AppError(`Invalid ${label} "${value}". Valid values: ${allowed.join(', ')}`, 400);
  return match;
}

/** Accept the canonical key as well as friendly aliases ("Case PC", "thin-client", "desktop", …). */
export function normalizeDeviceType(value: unknown): DeviceType {
  const raw = String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const aliases: Record<string, DeviceType> = {
    casepc: 'case_pc',
    pc: 'case_pc',
    desktop: 'case_pc',
    case: 'case_pc',
    laptop: 'laptop',
    notebook: 'laptop',
    monitor: 'monitor',
    screen: 'monitor',
    thinclient: 'thinclient',
    thin: 'thinclient',
  };
  const found = aliases[raw];
  if (!found) {
    throw new AppError(`Invalid device type "${value}". Valid types: case_pc (Case PC), laptop (Laptop), monitor (Monitor), thinclient (ThinClient).`, 400);
  }
  return found;
}

function checkDate(v: string | undefined | null, label: string): string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) badRequest(`${label} must be a date in YYYY-MM-DD format`);
  const d = new Date(`${v}T00:00:00Z`);
  if (isNaN(d.getTime())) badRequest(`${label} is not a valid date: ${v}`);
  return String(v);
}

function cleanOptionalDate(v: unknown, label: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  return checkDate(String(v), label);
}

function checkInt(v: unknown, label: string, opts: { min?: number; max?: number } = {}): number {
  const n = Number(v);
  if (!Number.isFinite(n)) badRequest(`${label} must be a number`);
  if (!Number.isInteger(n)) badRequest(`${label} must be an integer`);
  if (opts.min !== undefined && n < opts.min) badRequest(`${label} must be >= ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) badRequest(`${label} must be <= ${opts.max}`);
  return n;
}

/* ───────────────────────────── shapes & lookups ───────────────────────────── */

const ASSET_SELECT = `SELECT a.id, a.asset_code AS "assetCode", a.device_type AS "deviceType", a.brand, a.model,
  a.serial_number AS "serialNumber", a.status, a.holder_email AS "holderEmail", a.location,
  a.purchase_date AS "purchaseDate", a.warranty_until AS "warrantyUntil", a.notes,
  a.assigned_at AS "assignedAt", a.provisioned_at AS "provisionedAt", a.retired_at AS "retiredAt",
  a.created_at AS "createdAt", a.updated_at AS "updatedAt",
  u.name AS "holderName", u.job_title AS "holderJobTitle", u.department AS "holderDepartment", u.avatar_color AS "holderAvatarColor"
  FROM dev_assets a LEFT JOIN users u ON lower(u.email) = lower(a.holder_email)`;

function shapeAsset(row: any) {
  const deviceType = row.deviceType as DeviceType;
  return {
    ...row,
    deviceType,
    deviceTypeLabel: DEVICE_TYPE_LABELS[deviceType] || deviceType,
    statusLabel: String(row.status || '').replace(/_/g, ' '),
    holderName: row.holderName || row.holderEmail || null,
  };
}

const TICKET_COLS = `t.id, t.ticket_no AS "ticketNo", t.employee_email AS "employeeEmail", t.requested_by AS "requestedBy",
  t.reason, t.status, t.check_result AS "checkResult",
  t.checked_by AS "checkedBy", t.checked_at AS "checkedAt",
  t.approved_by AS "approvedBy", t.approved_at AS "approvedAt", t.approval_note AS "approvalNote",
  t.assigned_by AS "assignedBy", t.assigned_at AS "assignedAt",
  t.provisioned_by AS "provisionedBy", t.provisioned_at AS "provisionedAt",
  t.closed_by AS "closedBy", t.closed_at AS "closedAt",
  t.cancelled_by AS "cancelledBy", t.cancelled_at AS "cancelledAt", t.cancel_reason AS "cancelReason",
  t.created_at AS "createdAt", t.updated_at AS "updatedAt"`;

async function resolveAsset(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('asset is required (id or asset code, e.g. "ACME-LT-0001")');
  const row = /^\d+$/.test(s)
    ? await one<any>(`${ASSET_SELECT} WHERE a.id = $1`, [Number(s)])
    : await one<any>(`${ASSET_SELECT} WHERE upper(a.asset_code) = upper($1)`, [s]);
  if (!row) notFound(`Device asset "${s}"`);
  return shapeAsset(row);
}

async function resolveTicket(ref: string | number) {
  const s = String(ref ?? '').trim();
  if (!s) badRequest('ticket is required (id or ticket number, e.g. "PRV-2026-0001")');
  const row = /^\d+$/.test(s)
    ? await one<any>(`SELECT ${TICKET_COLS} FROM dev_tickets t WHERE t.id = $1`, [Number(s)])
    : await one<any>(`SELECT ${TICKET_COLS} FROM dev_tickets t WHERE upper(t.ticket_no) = upper($1)`, [s]);
  if (!row) notFound(`Device provisioning ticket "${s}"`);
  return row;
}

async function getTicketItems(ticketId: number) {
  const rows = await query<any>(
    `SELECT id, ticket_id AS "ticketId", device_type AS "deviceType", quantity, note FROM dev_ticket_items WHERE ticket_id = $1 ORDER BY id`,
    [ticketId],
  );
  return rows.map((r) => ({
    ...r,
    deviceType: r.deviceType as DeviceType,
    deviceTypeLabel: DEVICE_TYPE_LABELS[r.deviceType as DeviceType] || r.deviceType,
    quantity: Number(r.quantity),
  }));
}

async function getTicketAssets(ticketId: number) {
  const rows = await query<any>(
    `SELECT ta.id, ta.ticket_id AS "ticketId", ta.asset_id AS "assetId", ta.device_type AS "deviceType",
       ta.assigned_at AS "assignedAt", ta.released_at AS "releasedAt",
       a.asset_code AS "assetCode", a.brand, a.model, a.serial_number AS "serialNumber", a.status AS "assetStatus"
     FROM dev_ticket_assets ta JOIN dev_assets a ON a.id = ta.asset_id
     WHERE ta.ticket_id = $1 ORDER BY ta.id`,
    [ticketId],
  );
  return rows.map((r) => ({
    ...r,
    deviceType: r.deviceType as DeviceType,
    deviceTypeLabel: DEVICE_TYPE_LABELS[r.deviceType as DeviceType] || r.deviceType,
    active: !r.releasedAt,
  }));
}

/* ───────────────────────────── quotas & stock checks ───────────────────────────── */

interface UsageRow { assigned: number; reserved: number; pending: number }
type Usage = Record<DeviceType, UsageRow>;

function emptyUsage(): Usage {
  return Object.fromEntries(DEVICE_TYPES.map((t) => [t, { assigned: 0, reserved: 0, pending: 0 }])) as Usage;
}

/**
 * Assets held by the employee (reserved = asset code assigned to the account, awaiting handover;
 * assigned = provisioned/active) plus requests from other active tickets that have not been assigned assets yet.
 */
async function usageBreakdown(employeeEmail: string, excludeTicketId?: number): Promise<Usage> {
  const usage = emptyUsage();
  const held = await query<any>(
    `SELECT device_type AS "deviceType", status, count(*)::int AS count
     FROM dev_assets WHERE lower(holder_email) = lower($1) AND status IN ('reserved', 'assigned')
     GROUP BY device_type, status`,
    [employeeEmail],
  );
  for (const r of held) {
    const t = r.deviceType as DeviceType;
    if (!usage[t]) continue;
    if (r.status === 'assigned') usage[t].assigned = Number(r.count);
    if (r.status === 'reserved') usage[t].reserved = Number(r.count);
  }
  const params: unknown[] = [employeeEmail];
  let exclude = '';
  if (excludeTicketId !== undefined && excludeTicketId !== null) {
    params.push(excludeTicketId);
    exclude = ` AND t.id <> $2`;
  }
  const pending = await query<any>(
    `SELECT i.device_type AS "deviceType", coalesce(sum(i.quantity), 0)::int AS qty
     FROM dev_ticket_items i JOIN dev_tickets t ON t.id = i.ticket_id
     WHERE lower(t.employee_email) = lower($1) AND t.status IN ('created', 'checked', 'approved')${exclude}
     GROUP BY i.device_type`,
    params,
  );
  for (const r of pending) {
    const t = r.deviceType as DeviceType;
    if (usage[t]) usage[t].pending = Number(r.qty);
  }
  return usage;
}

function quotaRows(usage: Usage, requested?: Partial<Record<DeviceType, number>>) {
  const thinTotal = usage.thinclient.assigned + usage.thinclient.reserved + usage.thinclient.pending + (requested?.thinclient ?? 0);
  const thinClientBonus = thinTotal > 0 ? MONITOR_BONUS_PER_THINCLIENT : 0;
  const monitorLimit = BASE_QUOTA.monitor + thinClientBonus;
  const rows = DEVICE_TYPES.map((t) => {
    const u = usage[t];
    const req = requested?.[t] ?? 0;
    const held = u.assigned + u.reserved;
    const committed = held + u.pending;
    const projected = committed + req;
    const limit = t === 'monitor' ? monitorLimit : BASE_QUOTA[t];
    return {
      deviceType: t,
      label: DEVICE_TYPE_LABELS[t],
      assigned: u.assigned,
      reserved: u.reserved,
      pending: u.pending,
      requested: req,
      held,
      committed,
      projected,
      limit,
      remaining: Math.max(0, limit - projected),
      withinLimit: projected <= limit,
    };
  });
  return { rows, monitorLimit, thinClientBonus, thinClientCount: thinTotal };
}

export function quotaRules() {
  return [
    { deviceType: 'case_pc', label: 'Case PC', limit: 1, description: 'Maximum 1 Case PC per employee.' },
    { deviceType: 'laptop', label: 'Laptop', limit: 1, description: 'Maximum 1 Laptop per employee.' },
    { deviceType: 'monitor', label: 'Monitor', limit: 2, bonus: 1, description: 'Maximum 2 Monitors per employee, plus 1 extra Monitor when the employee holds a ThinClient (max 3 Monitors).' },
    { deviceType: 'thinclient', label: 'ThinClient', limit: 1, description: 'Maximum 1 ThinClient per employee; each ThinClient comes with +1 Monitor allowance.' },
  ];
}

async function validateTicket(ticketId: number, employeeEmail: string, items: { deviceType: DeviceType; quantity: number }[]) {
  const requested: Partial<Record<DeviceType, number>> = {};
  for (const it of items) requested[it.deviceType] = (requested[it.deviceType] ?? 0) + Number(it.quantity);

  const usage = await usageBreakdown(employeeEmail, ticketId);
  const quota = quotaRows(usage, requested);

  const stockRows = await query<any>(
    `SELECT device_type AS "deviceType", count(*)::int AS count FROM dev_assets WHERE status = 'in_stock' GROUP BY device_type`,
  );
  const stockByType = new Map<string, number>(stockRows.map((r) => [r.deviceType, Number(r.count)]));

  const demandRows = await query<any>(
    `SELECT i.device_type AS "deviceType", coalesce(sum(i.quantity), 0)::int AS qty
     FROM dev_ticket_items i JOIN dev_tickets t ON t.id = i.ticket_id
     WHERE t.id <> $1 AND t.status IN ('checked', 'approved')
     GROUP BY i.device_type`,
    [ticketId],
  );
  const demandByType = new Map<string, number>(demandRows.map((r) => [r.deviceType, Number(r.qty)]));

  const issues: string[] = [];
  const stock = DEVICE_TYPES.map((t) => {
    const req = requested[t] ?? 0;
    if (!req) return null;
    const inStock = stockByType.get(t) ?? 0;
    const heldByOtherTickets = demandByType.get(t) ?? 0;
    const available = Math.max(0, inStock - heldByOtherTickets);
    const ok = available >= req;
    const message = ok ? null : `Insufficient stock for ${DEVICE_TYPE_LABELS[t]}: requested ${req}, available ${available} (${inStock} in stock, ${heldByOtherTickets} held by other pending tickets).`;
    if (message) issues.push(message);
    return { deviceType: t, label: DEVICE_TYPE_LABELS[t], requested: req, inStock, heldByOtherTickets, available, ok, message };
  }).filter(Boolean);

  const quotaChecks = quota.rows.filter((r) => r.requested > 0).map((r) => {
    let message: string | null = null;
    if (!r.withinLimit) {
      message = `${r.label} quota exceeded: ${r.projected} total (${r.assigned} assigned, ${r.reserved} reserved, ${r.pending} pending, ${r.requested} requested) but limit is ${r.limit}.`;
      if (r.deviceType === 'monitor' && quota.thinClientBonus === 0) message += ' A ThinClient adds +1 Monitor allowance (max 3).';
      issues.push(message);
    }
    return r;
  });

  return {
    ok: issues.length === 0,
    issues,
    stock,
    quota: quotaChecks,
    quotaSummary: quota.rows,
  };
}

function itemsSummaryText(items: { deviceType: DeviceType; quantity: number }[]) {
  return items.map((i) => `${DEVICE_TYPE_LABELS[i.deviceType]} ×${i.quantity}`).join(', ');
}

function itemsLines(items: { deviceType: DeviceType; quantity: number; note?: string }[]) {
  return items.map((i) => `  - ${DEVICE_TYPE_LABELS[i.deviceType]} × ${i.quantity}${i.note ? ` (${i.note})` : ''}`).join('\n');
}

async function sendTicketEmail(ticket: { id: number; ticketNo: string; employeeEmail: string }, subject: string, body: string) {
  const res = await mail.sendEmail({ from: IT_ASSET_EMAIL, to: [ticket.employeeEmail], subject, body, importance: 'normal' });
  const details = { to: [ticket.employeeEmail], subject, emailId: res.sent?.id ?? null, body };
  await query(
    `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details) VALUES ($1, 'email_sent', $2, $3, $4::jsonb)`,
    [ticket.id, IT_ASSET_EMAIL, subject, JSON.stringify(details)],
  );
  return details;
}

function signature(ticketNo: string) {
  return `\n\n${IT_ASSET_NAME}\nAcme Corp · Ticket ${ticketNo}`;
}

async function addEvent(ticketId: number, action: string, actorEmail: string | null, note: string, details?: unknown) {
  await query(
    `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details) VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [ticketId, action, actorEmail, note, details === undefined ? null : JSON.stringify(details)],
  );
}

/* ───────────────────────────── inventory / assets ───────────────────────────── */

async function nextAssetCode(type: DeviceType): Promise<string> {
  const prefix = ASSET_PREFIX[type];
  const rows = await query<any>(`SELECT asset_code AS "assetCode" FROM dev_assets WHERE asset_code LIKE $1`, [`${prefix}-%`]);
  let max = 0;
  for (const r of rows) {
    const m = /-(\d+)$/.exec(String(r.assetCode || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  let next = max + 1;
  while (true) {
    const code = `${prefix}-${String(next).padStart(4, '0')}`;
    const dup = await one(`SELECT 1 FROM dev_assets WHERE upper(asset_code) = upper($1)`, [code]);
    if (!dup) return code;
    next++;
  }
}

export async function listAssets(opts: { deviceType?: string; status?: string; holder?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.deviceType) {
    params.push(normalizeDeviceType(opts.deviceType));
    where.push(`a.device_type = $${params.length}`);
  }
  if (opts.status) {
    params.push(checkEnum(opts.status, ASSET_STATUSES, 'asset status'));
    where.push(`a.status = $${params.length}`);
  }
  if (opts.holder) {
    params.push(opts.holder);
    where.push(`lower(a.holder_email) = lower($${params.length})`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(a.asset_code ${LIKE} $${params.length} OR a.serial_number ${LIKE} $${params.length} OR a.brand ${LIKE} $${params.length} OR a.model ${LIKE} $${params.length} OR a.holder_email ${LIKE} $${params.length} OR u.name ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 200, 500));
  const rows = await query<any>(
    `${ASSET_SELECT}
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY CASE a.device_type WHEN 'case_pc' THEN 0 WHEN 'laptop' THEN 1 WHEN 'monitor' THEN 2 ELSE 3 END, a.asset_code
     LIMIT $${params.length}`,
    params,
  );
  return rows.map(shapeAsset);
}

export async function getAsset(ref: string | number) {
  const asset = await resolveAsset(ref);
  const history = await query<any>(
    `SELECT ta.id, ta.ticket_id AS "ticketId", t.ticket_no AS "ticketNo", t.status AS "ticketStatus",
       t.employee_email AS "employeeEmail", u.name AS "employeeName", ta.device_type AS "deviceType",
       ta.assigned_at AS "assignedAt", ta.released_at AS "releasedAt"
     FROM dev_ticket_assets ta JOIN dev_tickets t ON t.id = ta.ticket_id
     LEFT JOIN users u ON lower(u.email) = lower(t.employee_email)
     WHERE ta.asset_id = $1 ORDER BY ta.assigned_at DESC, ta.id DESC`,
    [asset.id],
  );
  return { ...asset, ticketHistory: history };
}

export async function registerAsset(input: {
  assetCode?: string;
  deviceType: string;
  brand?: string;
  model?: string;
  serialNumber: string;
  location?: string;
  purchaseDate?: string | null;
  warrantyUntil?: string | null;
  notes?: string;
  status?: string;
}) {
  const deviceType = normalizeDeviceType(input.deviceType);
  const serialNumber = String(input.serialNumber ?? '').trim();
  if (!serialNumber) badRequest('serialNumber is required');
  const status = input.status ? checkEnum(input.status, ['in_stock', 'maintenance'] as const, 'asset status') : 'in_stock';
  const purchaseDate = cleanOptionalDate(input.purchaseDate, 'purchaseDate') ?? null;
  const warrantyUntil = cleanOptionalDate(input.warrantyUntil, 'warrantyUntil') ?? null;
  if (purchaseDate && warrantyUntil && warrantyUntil < purchaseDate) badRequest('warrantyUntil must be on or after purchaseDate');
  const dupSerial = await one(`SELECT 1 FROM dev_assets WHERE lower(serial_number) = lower($1)`, [serialNumber]);
  if (dupSerial) throw new AppError(`A device asset with serial number "${serialNumber}" already exists.`, 409);

  let assetCode: string;
  if (input.assetCode !== undefined && String(input.assetCode).trim() !== '') {
    assetCode = String(input.assetCode).trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(assetCode)) badRequest('assetCode must be 2-40 characters of uppercase letters, digits, hyphen or underscore (e.g. "ACME-LT-0042")');
    const dupCode = await one(`SELECT 1 FROM dev_assets WHERE upper(asset_code) = upper($1)`, [assetCode]);
    if (dupCode) throw new AppError(`Asset code "${assetCode}" already exists.`, 409);
  } else {
    assetCode = await nextAssetCode(deviceType);
  }

  const row = await one<any>(
    `INSERT INTO dev_assets (asset_code, device_type, brand, model, serial_number, status, location, purchase_date, warranty_until, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
    [assetCode, deviceType, input.brand ?? '', input.model ?? '', serialNumber, status, input.location ?? '', purchaseDate, warrantyUntil, input.notes ?? ''],
  );
  return getAsset(row!.id);
}

export async function updateAsset(ref: string | number, patch: {
  brand?: string;
  model?: string;
  serialNumber?: string;
  location?: string;
  purchaseDate?: string | null;
  warrantyUntil?: string | null;
  notes?: string;
  status?: string;
}) {
  const asset = await resolveAsset(ref);
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  if (patch.brand !== undefined) set('brand', patch.brand);
  if (patch.model !== undefined) set('model', patch.model);
  if (patch.location !== undefined) set('location', patch.location);
  if (patch.notes !== undefined) set('notes', patch.notes);
  if (patch.serialNumber !== undefined) {
    const serial = String(patch.serialNumber).trim();
    if (!serial) badRequest('serialNumber cannot be empty');
    const dup = await one(`SELECT 1 FROM dev_assets WHERE lower(serial_number) = lower($1) AND id <> $2`, [serial, asset.id]);
    if (dup) throw new AppError(`A device asset with serial number "${serial}" already exists.`, 409);
    set('serial_number', serial);
  }
  const purchaseDate = cleanOptionalDate(patch.purchaseDate, 'purchaseDate');
  const warrantyUntil = cleanOptionalDate(patch.warrantyUntil, 'warrantyUntil');
  if (purchaseDate !== undefined) set('purchase_date', purchaseDate);
  if (warrantyUntil !== undefined) set('warranty_until', warrantyUntil);
  const finalPurchase = purchaseDate !== undefined ? purchaseDate : asset.purchaseDate;
  const finalWarranty = warrantyUntil !== undefined ? warrantyUntil : asset.warrantyUntil;
  if (finalPurchase && finalWarranty && String(finalWarranty) < String(finalPurchase)) {
    badRequest('warrantyUntil must be on or after purchaseDate');
  }
  if (patch.status !== undefined) {
    const nextStatus = checkEnum(patch.status, ['in_stock', 'maintenance', 'retired'] as const, 'asset status');
    if (asset.status === 'reserved' || asset.status === 'assigned') {
      throw new AppError(`Asset ${asset.assetCode} is currently ${asset.status} (holder: ${asset.holderEmail}). Release or cancel its provisioning ticket before changing the status.`, 409);
    }
    set('status', nextStatus);
    if (nextStatus === 'retired') {
      params.push(new Date().toISOString());
      sets.push(`retired_at = $${params.length}`);
    } else {
      set('retired_at', null);
    }
  }
  if (sets.length) {
    sets.push('updated_at = now()');
    params.push(asset.id);
    await query(`UPDATE dev_assets SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
  }
  return getAsset(asset.id);
}

export async function retireAsset(ref: string | number, opts: { note?: string; actor?: string } = {}) {
  const asset = await resolveAsset(ref);
  if (opts.actor) await requireUser(opts.actor);
  if (asset.status === 'reserved' || asset.status === 'assigned') {
    throw new AppError(`Asset ${asset.assetCode} is currently ${asset.status} (holder: ${asset.holderEmail}). Cancel or close its provisioning ticket first.`, 409);
  }
  if (asset.status === 'retired') return getAsset(asset.id);
  const notes = opts.note && opts.note.trim() ? (asset.notes ? `${asset.notes}\n${opts.note.trim()}` : opts.note.trim()) : asset.notes;
  await query(`UPDATE dev_assets SET status = 'retired', retired_at = now(), notes = $2, updated_at = now() WHERE id = $1`, [asset.id, notes]);
  return getAsset(asset.id);
}

export async function deleteAsset(ref: string | number) {
  const asset = await resolveAsset(ref);
  if (asset.status === 'reserved' || asset.status === 'assigned') {
    throw new AppError(`Asset ${asset.assetCode} is currently ${asset.status}. Cannot delete an asset that is held or assigned; cancel the ticket or retire it instead.`, 409);
  }
  const used = await one<{ count: number }>(`SELECT count(*)::int AS count FROM dev_ticket_assets WHERE asset_id = $1`, [asset.id]);
  if ((used?.count ?? 0) > 0) {
    throw new AppError(`Asset ${asset.assetCode} appears in ${used!.count} ticket record(s). Retire it instead of deleting to keep history.`, 409);
  }
  await query(`DELETE FROM dev_assets WHERE id = $1`, [asset.id]);
  return { deleted: true, id: asset.id, assetCode: asset.assetCode };
}

/* ───────────────────────────── tickets / workflow ───────────────────────────── */

export async function listTickets(opts: { status?: string; employee?: string; q?: string; limit?: number } = {}) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.status) {
    params.push(checkEnum(opts.status, TICKET_STATUSES, 'ticket status'));
    where.push(`t.status = $${params.length}`);
  }
  if (opts.employee) {
    params.push(opts.employee);
    where.push(`lower(t.employee_email) = lower($${params.length})`);
  }
  if (opts.q) {
    params.push(`%${opts.q}%`);
    where.push(`(t.ticket_no ${LIKE} $${params.length} OR t.employee_email ${LIKE} $${params.length} OR u.name ${LIKE} $${params.length} OR t.reason ${LIKE} $${params.length})`);
  }
  params.push(Math.min(opts.limit ?? 100, 500));
  const rows = await query<any>(
    `SELECT ${TICKET_COLS}, u.name AS "employeeName", u.job_title AS "employeeJobTitle", u.department AS "employeeDepartment", u.avatar_color AS "employeeAvatarColor"
     FROM dev_tickets t LEFT JOIN users u ON lower(u.email) = lower(t.employee_email)
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY t.created_at DESC, t.id DESC LIMIT $${params.length}`,
    params,
  );
  const people = await userMap(rows.flatMap((r) => [r.requestedBy, r.checkedBy, r.approvedBy, r.assignedBy, r.provisionedBy, r.closedBy, r.cancelledBy]).filter(Boolean));
  let itemsByTicket = new Map<number, any[]>();
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    const itemRows = await query<any>(
      `SELECT ticket_id AS "ticketId", id, device_type AS "deviceType", quantity, note FROM dev_ticket_items WHERE ticket_id = ANY($1) ORDER BY id`,
      [ids],
    );
    itemsByTicket = itemRows.reduce((map, r) => {
      const type = r.deviceType as DeviceType;
      const list = map.get(r.ticketId) || [];
      list.push({ ...r, deviceType: type, deviceTypeLabel: DEVICE_TYPE_LABELS[type] || type, quantity: Number(r.quantity) });
      map.set(r.ticketId, list);
      return map;
    }, new Map<number, any[]>());
  }
  return rows.map((r) => {
    const items = itemsByTicket.get(r.id) || [];
    return {
      ...r,
      items,
      itemSummary: items.map((i) => `${i.deviceTypeLabel} ×${i.quantity}`).join(', '),
      requestedByName: people[r.requestedBy]?.name || r.requestedBy,
      employeeName: r.employeeName || r.employeeEmail,
    };
  });
}

export async function getTicket(ref: string | number) {
  const t = await resolveTicket(ref);
  const employee = await getUser(t.employeeEmail);
  const people = await userMap([t.requestedBy, t.checkedBy, t.approvedBy, t.assignedBy, t.provisionedBy, t.closedBy, t.cancelledBy].filter(Boolean));
  const items = await getTicketItems(t.id);
  const assets = await getTicketAssets(t.id);
  const eventRows = await query<any>(
    `SELECT id, action, actor_email AS "actorEmail", note, details, created_at AS "createdAt"
     FROM dev_ticket_events WHERE ticket_id = $1 ORDER BY created_at, id`,
    [t.id],
  );
  const eventPeople = await userMap(eventRows.map((e) => e.actorEmail).filter(Boolean));
  const events = eventRows.map((e) => ({
    ...e,
    actorName: e.actorEmail ? (eventPeople[e.actorEmail]?.name || e.actorEmail) : null,
  }));
  const notifications = events
    .filter((e) => e.action === 'email_sent')
    .map((e) => ({
      id: e.id,
      subject: e.details?.subject || e.note,
      to: e.details?.to || [t.employeeEmail],
      emailId: e.details?.emailId ?? null,
      body: e.details?.body || '',
      sentAt: e.createdAt,
    }));
  return {
    ...t,
    employee: employee
      ? { email: employee.email, name: employee.name, jobTitle: employee.jobTitle, department: employee.department, location: employee.location, managerEmail: employee.managerEmail, avatarColor: employee.avatarColor }
      : { email: t.employeeEmail, name: t.employeeEmail },
    employeeName: employee?.name || t.employeeEmail,
    requestedByName: people[t.requestedBy]?.name || t.requestedBy,
    checkedByName: t.checkedBy ? (people[t.checkedBy]?.name || t.checkedBy) : null,
    approvedByName: t.approvedBy ? (people[t.approvedBy]?.name || t.approvedBy) : null,
    assignedByName: t.assignedBy ? (people[t.assignedBy]?.name || t.assignedBy) : null,
    provisionedByName: t.provisionedBy ? (people[t.provisionedBy]?.name || t.provisionedBy) : null,
    closedByName: t.closedBy ? (people[t.closedBy]?.name || t.closedBy) : null,
    cancelledByName: t.cancelledBy ? (people[t.cancelledBy]?.name || t.cancelledBy) : null,
    items,
    itemSummary: items.map((i) => `${i.deviceTypeLabel} ×${i.quantity}`).join(', '),
    assignedAssets: assets,
    events,
    notifications,
  };
}

function normalizeTicketItems(rawItems: unknown): { deviceType: DeviceType; quantity: number; note: string }[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    badRequest('items is required: at least one { deviceType, quantity } entry (case_pc, laptop, monitor or thinclient)');
  }
  const merged = new Map<DeviceType, { deviceType: DeviceType; quantity: number; note: string }>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') badRequest('Each ticket item must be an object like { deviceType: "laptop", quantity: 1 }');
    const item = raw as any;
    const deviceType = normalizeDeviceType(item.deviceType ?? item.type);
    const quantity = checkInt(item.quantity ?? 1, 'quantity', { min: 1, max: 10 });
    const note = String(item.note ?? '').trim();
    const existing = merged.get(deviceType);
    if (existing) {
      existing.quantity += quantity;
      if (existing.quantity > 10) badRequest(`Total quantity for ${DEVICE_TYPE_LABELS[deviceType]} cannot exceed 10`);
      if (!existing.note && note) existing.note = note;
    } else {
      merged.set(deviceType, { deviceType, quantity, note });
    }
  }
  return [...merged.values()];
}

export async function createTicket(input: { employeeEmail: string; items: unknown; reason?: string; actor?: string }) {
  if (!input.employeeEmail) badRequest('employeeEmail is required');
  const employee = await requireUser(input.employeeEmail);
  const actor = await requireUser(input.actor);
  const items = normalizeTicketItems(input.items);
  const reason = String(input.reason ?? '').trim();

  const created = await tx(async (client) => {
    const tmp = `TMP-${randomUUID()}`;
    const r = await client.query(
      `INSERT INTO dev_tickets (ticket_no, employee_email, requested_by, reason) VALUES ($1,$2,$3,$4) RETURNING id`,
      [tmp, employee.email, actor.email, reason],
    );
    const id = Number(r.rows[0].id);
    const ticketNo = `PRV-${new Date().getFullYear()}-${String(id).padStart(4, '0')}`;
    await client.query(`UPDATE dev_tickets SET ticket_no = $1 WHERE id = $2`, [ticketNo, id]);
    for (const it of items) {
      await client.query(`INSERT INTO dev_ticket_items (ticket_id, device_type, quantity, note) VALUES ($1,$2,$3,$4)`, [id, it.deviceType, it.quantity, it.note]);
    }
    await client.query(
      `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note) VALUES ($1, 'created', $2, $3)`,
      [id, actor.email, `Requested ${itemsSummaryText(items)}${reason ? ` — ${reason}` : ''}`],
    );
    return { id, ticketNo };
  });

  const ticket = { id: created.id, ticketNo: created.ticketNo, employeeEmail: employee.email };
  const subject = `[${ticket.ticketNo}] Device provisioning ticket created`;
  const body = `Hello ${employee.name},\n\nA device provisioning ticket has been created for you by ${actor.name}.\n\nTicket: ${ticket.ticketNo}\nStatus: Created (pending stock & quota check)\nItems:\n${itemsLines(items)}${reason ? `\nReason: ${reason}` : ''}\n\nNext step: IT will check stock availability and your per-employee device quota before approval. You will receive another email at every step.${signature(ticket.ticketNo)}`;
  await sendTicketEmail(ticket, subject, body);
  return getTicket(created.id);
}

export async function checkTicket(ref: string | number, input: { actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status !== 'created') {
    throw new AppError(`Ticket ${t.ticketNo} is "${t.status}". Only a newly created ticket can be checked.`, 409);
  }
  const items = await getTicketItems(t.id);
  const validation = await validateTicket(t.id, t.employeeEmail, items);
  if (!validation.ok) {
    await addEvent(t.id, 'check_failed', actor.email, validation.issues.join('; '), validation);
    await query(`UPDATE dev_tickets SET updated_at = now() WHERE id = $1`, [t.id]);
    throw new AppError(`Check failed for ${t.ticketNo}: ${validation.issues.join('; ')}`, 409, validation);
  }
  await query(
    `UPDATE dev_tickets SET status = 'checked', check_result = $2::jsonb, checked_by = $3, checked_at = now(), updated_at = now() WHERE id = $1`,
    [t.id, JSON.stringify(validation), actor.email],
  );
  await addEvent(t.id, 'checked', actor.email, 'Stock availability and employee quota check passed', validation);
  const subject = `[${t.ticketNo}] Stock & quota check passed — awaiting approval`;
  const body = `Hello ${t.fullName || t.employeeEmail},\n\nYour device provisioning ticket ${t.ticketNo} passed the stock availability and quota check.\n\nItems:\n${itemsLines(items)}\n\nStatus: Checked — waiting for approval.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

export async function approveTicket(ref: string | number, input: { note?: string; actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status !== 'checked') {
    throw new AppError(`Ticket ${t.ticketNo} is "${t.status}". The ticket must pass the check step (status "checked") before it can be approved.`, 409);
  }
  const items = await getTicketItems(t.id);
  const validation = await validateTicket(t.id, t.employeeEmail, items);
  if (!validation.ok) {
    await query(`UPDATE dev_tickets SET status = 'created', check_result = NULL, checked_by = NULL, checked_at = NULL, updated_at = now() WHERE id = $1`, [t.id]);
    await addEvent(t.id, 'check_failed', actor.email, `Approval re-check failed: ${validation.issues.join('; ')}`, validation);
    throw new AppError(`Approval re-check failed for ${t.ticketNo}: ${validation.issues.join('; ')}`, 409, validation);
  }
  const note = String(input.note ?? '').trim();
  await query(
    `UPDATE dev_tickets SET status = 'approved', approved_by = $2, approved_at = now(), approval_note = $3, check_result = $4::jsonb, updated_at = now() WHERE id = $1`,
    [t.id, actor.email, note, JSON.stringify(validation)],
  );
  await addEvent(t.id, 'approved', actor.email, note ? `Approved: ${note}` : 'Approved', { note });
  const employee = await getUser(t.employeeEmail);
  const subject = `[${t.ticketNo}] Device provisioning ticket approved`;
  const body = `Hello ${employee?.name || t.employeeEmail},\n\nYour device provisioning ticket ${t.ticketNo} has been approved by ${actor.name}.${note ? `\nApproval note: ${note}` : ''}\n\nItems:\n${itemsLines(items)}\n\nNext step: IT will assign the concrete device asset codes to your employee account and email you the codes.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

export async function assignAssets(ref: string | number, input: { assetCodes?: string[]; actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status !== 'approved') {
    throw new AppError(`Ticket ${t.ticketNo} is "${t.status}". The ticket must be approved before device asset codes can be assigned.`, 409);
  }
  const items = await getTicketItems(t.id);
  const validation = await validateTicket(t.id, t.employeeEmail, items);
  if (!validation.ok) {
    await addEvent(t.id, 'check_failed', actor.email, `Assignment re-check failed: ${validation.issues.join('; ')}`, validation);
    throw new AppError(`Cannot assign devices for ${t.ticketNo}: ${validation.issues.join('; ')}`, 409, validation);
  }
  const demand = new Map<DeviceType, number>();
  for (const it of items) demand.set(it.deviceType, (demand.get(it.deviceType) ?? 0) + Number(it.quantity));
  const totalRequested = [...demand.values()].reduce((a, b) => a + b, 0);

  let chosen: any[] = [];
  if (input.assetCodes !== undefined && input.assetCodes !== null) {
    if (!Array.isArray(input.assetCodes)) badRequest('assetCodes must be an array of asset codes (e.g. ["ACME-LT-0015"])');
    const codes = [...new Set(input.assetCodes.map((c) => String(c).trim().toUpperCase()).filter(Boolean))];
    if (codes.length !== input.assetCodes.length) badRequest('assetCodes contains duplicate or empty codes');
    if (codes.length !== totalRequested) badRequest(`assetCodes must list exactly ${totalRequested} asset(s) to match the ticket items (${itemsSummaryText(items)})`);
    for (const code of codes) {
      const asset = await one<any>(`${ASSET_SELECT} WHERE upper(a.asset_code) = upper($1)`, [code]);
      if (!asset) throw new AppError(`Asset code "${code}" does not exist`, 404);
      if (asset.status !== 'in_stock') throw new AppError(`Asset ${asset.assetCode} is not available in stock (status: ${asset.status}).`, 409);
      chosen.push(shapeAsset(asset));
    }
    const chosenByType = new Map<DeviceType, number>();
    for (const a of chosen) chosenByType.set(a.deviceType, (chosenByType.get(a.deviceType) ?? 0) + 1);
    for (const [type, qty] of demand) {
      if ((chosenByType.get(type) ?? 0) !== qty) {
        badRequest(`assetCodes must include exactly ${qty} × ${DEVICE_TYPE_LABELS[type]} (got ${chosenByType.get(type) ?? 0}).`);
      }
    }
  } else {
    for (const [type, qty] of demand) {
      const rows = await query<any>(
        `${ASSET_SELECT} WHERE a.device_type = $1 AND a.status = 'in_stock' ORDER BY a.created_at, a.id LIMIT $2`,
        [type, qty],
      );
      if (rows.length < qty) throw new AppError(`Insufficient stock for ${DEVICE_TYPE_LABELS[type]}: need ${qty}, only ${rows.length} in stock.`, 409);
      chosen.push(...rows.map(shapeAsset));
    }
  }

  const codes = chosen.map((a) => a.assetCode);
  await tx(async (client) => {
    for (const a of chosen) {
      const upd = await client.query(
        `UPDATE dev_assets SET status = 'reserved', holder_email = $2, assigned_at = now(), provisioned_at = NULL, updated_at = now() WHERE id = $1 AND status = 'in_stock' RETURNING id`,
        [a.id, t.employeeEmail],
      );
      if (!upd.rows.length) throw new AppError(`Asset ${a.assetCode} is no longer available in stock.`, 409);
      await client.query(
        `INSERT INTO dev_ticket_assets (ticket_id, asset_id, device_type, assigned_at) VALUES ($1,$2,$3,now())`,
        [t.id, a.id, a.deviceType],
      );
    }
    await client.query(
      `UPDATE dev_tickets SET status = 'assigned', assigned_by = $2, assigned_at = now(), updated_at = now() WHERE id = $1`,
      [t.id, actor.email],
    );
    await client.query(
      `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details) VALUES ($1, 'assigned', $2, $3, $4::jsonb)`,
      [t.id, actor.email, `Assigned asset code(s): ${codes.join(', ')}`, JSON.stringify({ assetCodes: codes })],
    );
  });

  const employee = await getUser(t.employeeEmail);
  const subject = `[${t.ticketNo}] Device asset codes assigned to your account: ${codes.join(', ')}`;
  const body = `Hello ${employee?.name || t.employeeEmail},\n\nDevice asset codes have been assigned to your account for ticket ${t.ticketNo} by ${actor.name}.\n\nAssigned devices:\n${chosen.map((a) => `  - ${DEVICE_TYPE_LABELS[a.deviceType as DeviceType]}: ${a.assetCode} (${[a.brand, a.model].filter(Boolean).join(' ') || 'standard model'}, S/N ${a.serialNumber})`).join('\n')}\n\nStatus: Assigned — waiting for handover/provisioning.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

export async function provisionTicket(ref: string | number, input: { actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status !== 'assigned') {
    throw new AppError(`Ticket ${t.ticketNo} is "${t.status}". Device asset codes must be assigned before provisioning/handover.`, 409);
  }
  const assets = (await getTicketAssets(t.id)).filter((a) => a.active);
  if (!assets.length) throw new AppError(`Ticket ${t.ticketNo} has no assigned devices to provision.`, 409);
  await tx(async (client) => {
    for (const a of assets) {
      const upd = await client.query(
        `UPDATE dev_assets SET status = 'assigned', provisioned_at = now(), updated_at = now() WHERE id = $1 AND status = 'reserved' RETURNING id`,
        [a.assetId],
      );
      if (!upd.rows.length) throw new AppError(`Asset ${a.assetCode} is not in reserved state and cannot be provisioned.`, 409);
    }
    await client.query(
      `UPDATE dev_tickets SET status = 'provisioned', provisioned_by = $2, provisioned_at = now(), updated_at = now() WHERE id = $1`,
      [t.id, actor.email],
    );
    await client.query(
      `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details) VALUES ($1, 'provisioned', $2, $3, $4::jsonb)`,
      [t.id, actor.email, `Provisioned/handed over: ${assets.map((a) => a.assetCode).join(', ')}`, JSON.stringify({ assetCodes: assets.map((a) => a.assetCode) })],
    );
  });
  const employee = await getUser(t.employeeEmail);
  const codes = assets.map((a) => a.assetCode);
  const subject = `[${t.ticketNo}] Devices provisioned / handed over: ${codes.join(', ')}`;
  const body = `Hello ${employee?.name || t.employeeEmail},\n\nYour devices for ticket ${t.ticketNo} have been provisioned and handed over by ${actor.name}.\n\nProvisioned devices:\n${assets.map((a) => `  - ${DEVICE_TYPE_LABELS[a.deviceType as DeviceType]}: ${a.assetCode} (S/N ${a.serialNumber})`).join('\n')}\n\nStatus: Provisioned — the ticket can now be closed.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

export async function closeTicket(ref: string | number, input: { note?: string; actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status !== 'provisioned') {
    throw new AppError(`Ticket ${t.ticketNo} is "${t.status}". Only a provisioned ticket can be closed.`, 409);
  }
  const note = String(input.note ?? '').trim();
  await query(
    `UPDATE dev_tickets SET status = 'closed', closed_by = $2, closed_at = now(), updated_at = now() WHERE id = $1`,
    [t.id, actor.email],
  );
  await addEvent(t.id, 'closed', actor.email, note ? `Closed: ${note}` : 'Ticket closed', { note });
  const employee = await getUser(t.employeeEmail);
  const subject = `[${t.ticketNo}] Device provisioning ticket closed`;
  const body = `Hello ${employee?.name || t.employeeEmail},\n\nYour device provisioning ticket ${t.ticketNo} has been closed by ${actor.name}.${note ? `\nNote: ${note}` : ''}\n\nThe devices are now assigned to your employee account. If you need additional or replacement devices, create a new provisioning ticket.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

export async function cancelTicket(ref: string | number, input: { reason?: string; actor?: string } = {}) {
  const t = await resolveTicket(ref);
  const actor = await requireUser(input.actor);
  if (t.status === 'closed' || t.status === 'cancelled') {
    throw new AppError(`Ticket ${t.ticketNo} is already ${t.status} and cannot be cancelled.`, 409);
  }
  const reason = String(input.reason ?? '').trim();
  const assets = (await getTicketAssets(t.id)).filter((a) => a.active);
  const codes = assets.map((a) => a.assetCode);
  await tx(async (client) => {
    if (assets.length) {
      await client.query(`UPDATE dev_ticket_assets SET released_at = now() WHERE ticket_id = $1 AND released_at IS NULL`, [t.id]);
      for (const a of assets) {
        await client.query(
          `UPDATE dev_assets SET status = 'in_stock', holder_email = NULL, assigned_at = NULL, provisioned_at = NULL, updated_at = now()
           WHERE id = $1 AND lower(holder_email) = lower($2) AND status IN ('reserved', 'assigned')`,
          [a.assetId, t.employeeEmail],
        );
      }
    }
    await client.query(
      `UPDATE dev_tickets SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3, updated_at = now() WHERE id = $1`,
      [t.id, actor.email, reason],
    );
    await client.query(
      `INSERT INTO dev_ticket_events (ticket_id, action, actor_email, note, details) VALUES ($1, 'cancelled', $2, $3, $4::jsonb)`,
      [t.id, actor.email, reason ? `Cancelled: ${reason}` : 'Cancelled', JSON.stringify({ reason, releasedAssets: codes })],
    );
  });
  const employee = await getUser(t.employeeEmail);
  const subject = `[${t.ticketNo}] Device provisioning ticket cancelled`;
  const body = `Hello ${employee?.name || t.employeeEmail},\n\nYour device provisioning ticket ${t.ticketNo} has been cancelled by ${actor.name}.${reason ? `\nReason: ${reason}` : ''}${codes.length ? `\n\nThe following device asset codes have been released back to inventory: ${codes.join(', ')}.` : ''}\n\nIf this was a mistake, please create a new provisioning ticket.${signature(t.ticketNo)}`;
  await sendTicketEmail({ id: t.id, ticketNo: t.ticketNo, employeeEmail: t.employeeEmail }, subject, body);
  return getTicket(t.id);
}

/* ───────────────────────────── employee profile & summary ───────────────────────────── */

export async function employeeProfile(email: string) {
  const user = await requireUser(email);
  const usage = await usageBreakdown(user.email);
  const quota = quotaRows(usage);
  const assets = (await listAssets({ holder: user.email })).filter((a) => a.status === 'reserved' || a.status === 'assigned');
  const tickets = await listTickets({ employee: user.email, limit: 100 });
  const limitMap = Object.fromEntries(quota.rows.map((r) => [r.deviceType, r.limit]));
  return {
    employee: { email: user.email, name: user.name, jobTitle: user.jobTitle, department: user.department, location: user.location, managerEmail: user.managerEmail, avatarColor: user.avatarColor },
    quota: {
      limits: limitMap,
      monitorLimit: quota.monitorLimit,
      thinClientBonus: quota.thinClientBonus,
      thinClientCount: quota.thinClientCount,
      devices: quota.rows,
      ok: quota.rows.every((r) => r.withinLimit),
      totalHeld: quota.rows.reduce((s, r) => s + r.held, 0),
      totalPending: quota.rows.reduce((s, r) => s + r.pending, 0),
    },
    devices: assets,
    tickets,
  };
}

export async function summary() {
  const assetRows = await query<any>(`SELECT device_type AS "deviceType", status, count(*)::int AS count FROM dev_assets GROUP BY device_type, status`);
  const byType = DEVICE_TYPES.map((t) => {
    const row: any = { deviceType: t, label: DEVICE_TYPE_LABELS[t], total: 0, inStock: 0, reserved: 0, assigned: 0, maintenance: 0, retired: 0 };
    for (const r of assetRows) {
      if (r.deviceType !== t) continue;
      const n = Number(r.count);
      row.total += n;
      if (r.status === 'in_stock') row.inStock = n;
      else if (r.status === 'reserved') row.reserved = n;
      else if (r.status === 'assigned') row.assigned = n;
      else if (r.status === 'maintenance') row.maintenance = n;
      else if (r.status === 'retired') row.retired = n;
    }
    return row;
  });
  const assets = {
    total: byType.reduce((s, r) => s + r.total, 0),
    inStock: byType.reduce((s, r) => s + r.inStock, 0),
    reserved: byType.reduce((s, r) => s + r.reserved, 0),
    assigned: byType.reduce((s, r) => s + r.assigned, 0),
    maintenance: byType.reduce((s, r) => s + r.maintenance, 0),
    retired: byType.reduce((s, r) => s + r.retired, 0),
    byType,
  };
  const ticketRows = await query<any>(`SELECT status, count(*)::int AS count FROM dev_tickets GROUP BY status`);
  const counts = Object.fromEntries(ticketRows.map((r) => [r.status, Number(r.count)])) as Record<string, number>;
  const byStatus = Object.fromEntries(TICKET_STATUSES.map((s) => [s, counts[s] ?? 0]));
  const ticketTotal = Object.values(byStatus).reduce((a: number, b: any) => a + Number(b), 0);
  const active = ACTIVE_TICKET_STATUSES.reduce((sum, s) => sum + Number(byStatus[s] ?? 0), 0);
  const emp = await one<{ count: number }>(
    `SELECT count(DISTINCT lower(holder_email))::int AS count FROM dev_assets WHERE holder_email IS NOT NULL AND status IN ('reserved', 'assigned')`,
  );
  const recentTickets = await listTickets({ limit: 6 });
  return {
    assets,
    tickets: { total: ticketTotal, active, byStatus, awaitingApproval: Number(byStatus.checked ?? 0), awaitingHandover: Number(byStatus.assigned ?? 0) },
    employees: { withDevices: emp?.count ?? 0 },
    recentTickets,
    quotaRules: quotaRules(),
  };
}

export async function searchAssets(opts: { q: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return [];
  return listAssets({ q, limit: Math.min(opts.limit ?? 5, 25) });
}

export async function searchTickets(opts: { q: string; limit?: number }) {
  const q = (opts.q || '').trim();
  if (!q) return [];
  return listTickets({ q, limit: Math.min(opts.limit ?? 5, 25) });
}
