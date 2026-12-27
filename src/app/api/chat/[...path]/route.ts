import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as chat from '@/lib/services/chat';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    const email = q.get('email') ?? undefined;
    if (path.length === 1 && path[0] === 'channels') {
      return json(await chat.listChannels({ email, includeDms: q.get('includeDms') === '1' || q.get('includeDms') === 'true' }));
    }
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'members') return json(await chat.listMembers(decodeURIComponent(path[1])));
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'messages') {
      return json(await chat.listMessages({ channel: decodeURIComponent(path[1]), limit: num(q.get('limit')), beforeId: num(q.get('beforeId')), afterId: num(q.get('afterId')) }));
    }
    if (path.length === 3 && path[0] === 'messages' && path[2] === 'thread') return json(await chat.getThread(Number(path[1])));
    if (path.length === 1 && path[0] === 'dms') return json(await chat.listDms(email));
    if (path.length === 1 && path[0] === 'search') return json(await chat.searchMessages({ q: q.get('q') ?? '', channel: q.get('channel') ?? undefined, limit: num(q.get('limit')) }));
    if (path.length === 1 && path[0] === 'updates') {
      return json(await chat.getUpdates({
        afterId: num(q.get('afterId')), channel: q.get('channel') ?? undefined, email: q.get('email') ?? undefined,
        includeOwn: q.get('includeOwn') === '1' || q.get('includeOwn') === 'true', waitSeconds: num(q.get('waitSeconds')), limit: num(q.get('limit')),
      }));
    }
    if (path.length === 1 && path[0] === 'unread') return json(await chat.listUnread(q.get('email') ?? undefined));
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
    if (path.length === 1 && path[0] === 'channels') return json(await chat.createChannel({ ...body, createdBy: body.createdBy || actor }), 201);
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'messages') {
      return json(await chat.postMessage({ channel: decodeURIComponent(path[1]), body: body.body, author: body.author || actor, parentId: body.parentId, clientMsgId: body.clientMsgId }), 201);
    }
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'join') return json(await chat.joinChannel(decodeURIComponent(path[1]), body.email || actor));
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'leave') return json(await chat.leaveChannel(decodeURIComponent(path[1]), body.email || actor));
    if (path.length === 3 && path[0] === 'channels' && path[2] === 'read') return json(await chat.markChannelRead(decodeURIComponent(path[1]), body.email || actor));
    if (path.length === 3 && path[0] === 'messages' && path[2] === 'reactions') return json(await chat.addReaction({ messageId: Number(path[1]), emoji: body.emoji, email: body.email || actor }));
    if (path.length === 1 && path[0] === 'dms') return json(await chat.sendDm({ from: body.from || actor, to: body.to, body: body.body, clientMsgId: body.clientMsgId }), 201);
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
    if (path.length === 2 && path[0] === 'messages') {
      return json(await chat.editMessage({ messageId: Number(path[1]), body: body.body, actor: body.actor || body.editor || actor }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

async function handleDELETE(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const body = await readBody(req);
    const actor = actorFrom(req, body);
    if (path.length === 2 && path[0] === 'messages') {
      return json(await chat.deleteMessage({ messageId: Number(path[1]), actor: body.actor || actor }));
    }
    if (path.length === 4 && path[0] === 'messages' && path[2] === 'reactions') {
      return json(await chat.removeReaction({ messageId: Number(path[1]), emoji: decodeURIComponent(path[3]), email: body.email || actor }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'chat', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'chat', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'chat', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'chat', () => handleDELETE(req, ctx));
}
