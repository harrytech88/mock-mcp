import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as rooms from '@/lib/services/rooms';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };
const seg = (s: string) => decodeURIComponent(s);

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await rooms.summary());
    if (path.length === 0 || (path.length === 1 && path[0] === 'rooms')) {
      return json(await rooms.listRooms({ minCapacity: num(q.get('minCapacity')), location: q.get('location') ?? undefined, amenity: q.get('amenity') ?? undefined, status: q.get('status') ?? undefined, q: q.get('q') ?? undefined }));
    }
    if (path.length === 2 && path[0] === 'rooms') return json(await rooms.getRoom(seg(path[1])));
    if (path.length === 1 && path[0] === 'availability') {
      const amenities = q.get('amenities');
      return json(await rooms.availability({ date: q.get('date') ?? '', startTime: q.get('startTime') ?? undefined, endTime: q.get('endTime') ?? undefined, minCapacity: num(q.get('minCapacity')), amenities: amenities ? amenities.split(',').filter(Boolean) : undefined }));
    }
    if (path.length === 1 && path[0] === 'bookings') {
      return json(await rooms.listBookings({
        date: q.get('date') ?? undefined, from: q.get('from') ?? undefined, to: q.get('to') ?? undefined, room: q.get('room') ?? undefined,
        organizer: q.get('organizer') ?? undefined, attendee: q.get('attendee') ?? undefined, includeCancelled: q.get('includeCancelled') === '1' || q.get('includeCancelled') === 'true',
        q: q.get('q') ?? undefined, limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'bookings') return json(await rooms.getBooking(Number(path[1])));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePOST(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 1 && path[0] === 'rooms') return json(await rooms.createRoom(body), 201);
    if (path.length === 1 && path[0] === 'bookings') return json(await rooms.createBooking({ ...body, actor }), 201);
    if (path.length === 3 && path[0] === 'bookings' && path[2] === 'cancel') return json(await rooms.cancelBooking(Number(path[1]), { actor, reason: body.reason }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handlePATCH(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 2 && path[0] === 'rooms') return json(await rooms.updateRoom(seg(path[1]), body));
    if (path.length === 2 && path[0] === 'bookings') return json(await rooms.updateBooking(Number(path[1]), { ...body, actor }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    const actor = actorFrom(req);
    if (path.length === 2 && path[0] === 'rooms') return json(await rooms.deleteRoom(seg(path[1])));
    if (path.length === 2 && path[0] === 'bookings') return json(await rooms.cancelBooking(Number(path[1]), { actor, reason: q.get('reason') ?? undefined }));
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'rooms', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'rooms', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'rooms', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'rooms', () => handleDELETE(req, ctx));
}
