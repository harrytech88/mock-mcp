import { NextResponse } from 'next/server';
import { authenticate } from '@/lib/auth/server';
import * as apiKeys from '@/lib/services/apiKeys';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Returns the API key + owner + scopes for the key used to authenticate (any valid key). */
export async function GET(req: Request) {
  try {
    const auth = await authenticate(req);
    if (auth instanceof NextResponse) return auth;
    return NextResponse.json(await apiKeys.describeAuth(auth));
  } catch (e) {
    return fail(e);
  }
}
