import { guard } from '@/lib/auth/server';
import { fail, json, qp } from '@/lib/http';
import * as dashboard from '@/lib/services/dashboard';

export const dynamic = 'force-dynamic';

async function handleGET(req: Request) {
  try {
    return json(await dashboard.dashboard(qp(req).get('email') ?? undefined));
  } catch (e) {
    return fail(e);
  }
}

export async function GET(req: Request) {
  return guard(req, 'workspace', () => handleGET(req));
}
