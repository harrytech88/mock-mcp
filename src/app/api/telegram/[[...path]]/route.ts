import { guard } from '@/lib/auth/server';
import { actorFrom, fail, json, num, qp, readBody } from '@/lib/http';
import * as telegram from '@/lib/services/telegram';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };
const seg = (s: string) => decodeURIComponent(s);

async function handleGET(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    const q = qp(req);
    if (path.length === 1 && path[0] === 'summary') return json(await telegram.summary());
    if (path.length === 0 || (path.length === 1 && path[0] === 'bots')) return json(await telegram.listBots());
    if (path.length === 2 && path[0] === 'bots') return json(await telegram.getBot(seg(path[1])));
    if (path.length === 1 && path[0] === 'chats') {
      return json(await telegram.listChats({
        email: q.get('email') ?? undefined, bot: q.get('bot') ?? undefined, type: q.get('type') ?? undefined,
        q: q.get('q') ?? undefined, limit: num(q.get('limit')),
      }));
    }
    if (path.length === 2 && path[0] === 'chats') return json(await telegram.getChat(seg(path[1]), q.get('email') ?? undefined));
    if (path.length === 3 && path[0] === 'chats' && path[2] === 'messages') {
      return json(await telegram.listMessages({
        chatId: seg(path[1]), limit: num(q.get('limit')), beforeMessageId: num(q.get('beforeMessageId') ?? q.get('before') ?? undefined),
        afterMessageId: num(q.get('afterMessageId') ?? q.get('after') ?? undefined), email: q.get('email') ?? undefined,
      }));
    }
    if (path.length === 1 && path[0] === 'updates') {
      const allowed = q.get('allowedUpdates');
      return json(await telegram.getUpdates({
        bot: q.get('bot') ?? undefined, offset: num(q.get('offset')), limit: num(q.get('limit')),
        timeoutSeconds: num(q.get('timeoutSeconds') ?? q.get('timeout') ?? undefined),
        allowedUpdates: allowed ? allowed.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      }));
    }
    if (path.length === 1 && path[0] === 'search') {
      return json(await telegram.searchMessages({
        q: q.get('q') ?? '', chatId: q.get('chatId') ?? undefined, bot: q.get('bot') ?? undefined,
        email: q.get('email') ?? undefined, limit: num(q.get('limit')),
      }));
    }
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
    if (path.length === 1 && path[0] === 'bots') return json(await telegram.registerBot({ ...body, actor }), 201);
    if (path.length === 1 && path[0] === 'chats') return json(await telegram.openChat({ ...body, email: body.email || actor, actor }), 201);
    if (path.length === 3 && path[0] === 'chats' && path[2] === 'messages') {
      return json(await telegram.sendUserMessage({
        chatId: seg(path[1]), email: body.email || actor, text: body.text,
        replyToMessageId: body.replyToMessageId ?? body.replyToMessageID ?? body.reply_to_message_id ?? null,
      }), 201);
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return guard(req, 'telegram', () => handleGET(req, ctx));
}
export async function POST(req: Request, ctx: Ctx) {
  return guard(req, 'telegram', () => handlePOST(req, ctx));
}
