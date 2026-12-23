import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as mail from '@/lib/services/mail';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    const mailbox = q.get('mailbox') ?? undefined;
    if (path.length === 1 && path[0] === 'folders') return json(await mail.listFolders(mailbox));
    if (path.length === 1 && path[0] === 'messages') {
      return json(await mail.listMessages({
        mailbox, folder: q.get('folder') ?? undefined, q: q.get('q') ?? undefined,
        unread: q.get('unread') === '1' || q.get('unread') === 'true' || undefined,
        starred: q.get('starred') === '1' || q.get('starred') === 'true' || undefined,
        limit: num(q.get('limit')), offset: num(q.get('offset')),
      }));
    }
    if (path.length === 2 && path[0] === 'messages') return json(await mail.getMessage(Number(path[1]), mailbox));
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
    if (path.length === 1 && path[0] === 'messages') {
      return json(await mail.sendEmail({ ...body, from: body.from || actor, actor }), 201);
    }
    if (path.length === 3 && path[0] === 'messages' && path[2] === 'reply') {
      return json(await mail.replyToEmail({ id: Number(path[1]), mailbox: body.mailbox || actor, body: body.body, replyAll: body.replyAll }), 201);
    }
    if (path.length === 3 && path[0] === 'messages' && path[2] === 'move') {
      return json(await mail.moveMessage(Number(path[1]), body.mailbox || actor, body.folder));
    }
    if (path.length === 1 && path[0] === 'drafts') {
      return json(await mail.saveDraft({ ...body, from: body.from || body.mailbox || actor, actor }), 201);
    }
    if (path.length === 3 && path[0] === 'drafts' && path[2] === 'send') {
      return json(await mail.sendDraft(Number(path[1]), body.mailbox || actor), 201);
    }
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
      return json(await mail.updateMessage(Number(path[1]), body.mailbox || actor, { isRead: body.isRead, isStarred: body.isStarred, folder: body.folder }));
    }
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
    if (path.length === 2 && path[0] === 'messages') {
      return json(await mail.deleteMessage(Number(path[1]), q.get('mailbox') || actor, q.get('permanent') === '1' || q.get('permanent') === 'true'));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'mail', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'mail', () => handlePOST(req, ctx));
}
export async function PATCH(req: Request, ctx: Ctx) {
  return guard(req, 'mail', () => handlePATCH(req, ctx));
}
export async function DELETE(req: Request, ctx: Ctx) {
  return guard(req, 'mail', () => handleDELETE(req, ctx));
}
