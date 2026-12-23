import { NextResponse } from 'next/server';
import { AppError } from './errors';

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json({ error: err.message, details: err.details ?? undefined }, { status: err.status });
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[api]', err);
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function readBody(req: Request): Promise<any> {
  try {
    const text = await req.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    throw new AppError('Invalid JSON body', 400);
  }
}

/** Extract the actor identity from headers (?actor=, x-user-email) or body */
export function actorFrom(req: Request, body?: any): string | undefined {
  const url = new URL(req.url);
  const fromQuery = url.searchParams.get('actor');
  const fromHeader = req.headers.get('x-user-email');
  return body?.actor || fromQuery || fromHeader || undefined;
}

export function qp(req: Request): URLSearchParams {
  return new URL(req.url).searchParams;
}

export function num(v: string | null | undefined, fallback?: number): number | undefined {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
