import { NextResponse } from 'next/server';
import { AppError } from '@/lib/errors';
import * as telegram from '@/lib/services/telegram';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path?: string[] }> };

function tgError(errorCode: number, description: string) {
  return NextResponse.json({ ok: false, error_code: errorCode, description }, { status: errorCode });
}

async function readParams(req: Request): Promise<Record<string, any>> {
  const url = new URL(req.url);
  const params: Record<string, any> = {};
  for (const [k, v] of url.searchParams.entries()) params[k] = v;
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') return params;
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('multipart/form-data')) {
    try {
      const form = await req.formData();
      for (const [k, v] of form.entries()) if (typeof v === 'string') params[k] = v;
    } catch { /* ignore malformed form */ }
    return params;
  }
  const text = await req.text();
  if (!text) return params;
  if (ct.includes('application/x-www-form-urlencoded')) {
    for (const [k, v] of new URLSearchParams(text).entries()) params[k] = v;
    return params;
  }
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) Object.assign(params, body);
  } catch {
    throw new AppError('Invalid JSON body', 400);
  }
  return params;
}

function parseIntList(value: any): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value)) return value.map(String);
  const s = String(value).trim();
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      return Array.isArray(arr) ? arr.map(String) : undefined;
    } catch { return undefined; }
  }
  return s.split(',').map((x) => x.trim()).filter(Boolean);
}

function parseReplyToMessageId(p: Record<string, any>): number | undefined {
  if (p.reply_to_message_id !== undefined && p.reply_to_message_id !== null && p.reply_to_message_id !== '') return Number(p.reply_to_message_id);
  if (p.reply_parameters !== undefined) {
    let rp = p.reply_parameters;
    if (typeof rp === 'string') {
      try { rp = JSON.parse(rp); } catch { return undefined; }
    }
    if (rp && typeof rp === 'object' && rp.message_id !== undefined) return Number(rp.message_id);
  }
  return undefined;
}

async function handle(req: Request, ctx: Ctx) {
  try {
    const { path = [] } = await ctx.params;
    if (path.length < 2) return tgError(404, 'Not Found');
    const token = decodeURIComponent(path[0]);
    const method = decodeURIComponent(path[1]);
    const bot = await telegram.getBotByToken(token);
    if (!bot) return tgError(401, 'Unauthorized');
    if (bot.status !== 'active') return tgError(401, 'Unauthorized: bot is disabled');
    const p = await readParams(req);
    const chatId = p.chat_id ?? p.chatId;

    let result: unknown;
    switch (method) {
      case 'getMe':
        result = await telegram.botApiGetMe(bot);
        break;
      case 'getUpdates':
        result = await telegram.botApiGetUpdates(bot, {
          offset: p.offset !== undefined && p.offset !== null && p.offset !== '' ? Number(p.offset) : undefined,
          limit: p.limit !== undefined && p.limit !== null && p.limit !== '' ? Number(p.limit) : undefined,
          timeoutSeconds: p.timeout !== undefined ? Number(p.timeout) : p.timeoutSeconds !== undefined ? Number(p.timeoutSeconds) : undefined,
          allowedUpdates: parseIntList(p.allowed_updates ?? p.allowedUpdates),
        });
        break;
      case 'sendMessage':
        if (!chatId) return tgError(400, 'Bad Request: chat_id is required');
        if (p.text === undefined) return tgError(400, 'Bad Request: text is required');
        result = await telegram.botApiSendMessage(bot, {
          chatId, text: String(p.text), replyToMessageId: parseReplyToMessageId(p),
          parseMode: p.parse_mode !== undefined ? String(p.parse_mode) : p.parseMode !== undefined ? String(p.parseMode) : undefined,
        });
        break;
      case 'editMessageText':
        if (!chatId) return tgError(400, 'Bad Request: chat_id is required');
        if (p.message_id === undefined) return tgError(400, 'Bad Request: message_id is required');
        if (p.text === undefined) return tgError(400, 'Bad Request: text is required');
        result = await telegram.botApiEditMessageText(bot, {
          chatId, messageId: Number(p.message_id), text: String(p.text),
          parseMode: p.parse_mode !== undefined ? String(p.parse_mode) : p.parseMode !== undefined ? String(p.parseMode) : undefined,
        });
        break;
      case 'deleteMessage':
        if (!chatId) return tgError(400, 'Bad Request: chat_id is required');
        if (p.message_id === undefined) return tgError(400, 'Bad Request: message_id is required');
        result = await telegram.botApiDeleteMessage(bot, { chatId, messageId: Number(p.message_id) });
        break;
      case 'sendChatAction':
        if (!chatId) return tgError(400, 'Bad Request: chat_id is required');
        if (!p.action) return tgError(400, 'Bad Request: action is required');
        result = await telegram.botApiSendChatAction(bot, { chatId, action: String(p.action) });
        break;
      case 'getChat':
        if (!chatId) return tgError(400, 'Bad Request: chat_id is required');
        result = await telegram.botApiGetChat(bot, chatId);
        break;
      default:
        return tgError(404, `Not Found: method "${method}" is not supported by the mock Telegram Bot API (supported: getMe, getUpdates, sendMessage, editMessageText, deleteMessage, sendChatAction, getChat)`);
    }
    return NextResponse.json({ ok: true, result });
  } catch (e) {
    if (e instanceof AppError) return tgError(e.status || 400, e.message);
    console.error('[telegram bot api]', e);
    return tgError(500, e instanceof Error ? e.message : 'Internal Server Error');
  }
}

export async function GET(req: Request, ctx: Ctx) {
  return handle(req, ctx);
}
export async function POST(req: Request, ctx: Ctx) {
  return handle(req, ctx);
}
