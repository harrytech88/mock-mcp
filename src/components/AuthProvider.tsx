'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { clearStoredApiKey, getStoredApiKey, persistApiKey } from '@/lib/client';

export interface AuthInfo {
  authenticated: boolean;
  via: string;
  key: {
    id: number;
    name: string;
    description: string;
    prefix: string;
    maskedKey: string;
    ownerEmail: string;
    ownerName?: string;
    ownerJobTitle?: string | null;
    scopes: string[];
    status: string;
    effectiveStatus: string;
    expired: boolean;
    createdAt: string;
    lastUsedAt: string | null;
    expiresAt: string | null;
    revokedAt: string | null;
    requestCount: number;
  };
  owner: { email: string; name: string; jobTitle: string; department: string; avatarColor: string } | null;
  scopes: string[];
  scopeCatalog: { system: string; label: string; description: string; read: string; write: string }[];
}

interface AuthContextValue {
  status: 'loading' | 'authed' | 'anon';
  auth: AuthInfo | null;
  notice: string | null;
  signIn: (rawKey: string) => Promise<void>;
  signOut: () => void;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextValue>({ status: 'loading', auth: null, notice: null, signIn: async () => {}, signOut: () => {}, refresh: () => {} });

async function validateKey(rawKey: string): Promise<AuthInfo> {
  const res = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${rawKey}` }, cache: 'no-store' });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  if (!res.ok) throw new Error(data?.error || `Authentication failed (${res.status})`);
  return data as AuthInfo;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'authed' | 'anon'>('loading');
  const [auth, setAuth] = useState<AuthInfo | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const checkStored = useCallback(async () => {
    const stored = getStoredApiKey();
    if (!stored) {
      setStatus('anon');
      setAuth(null);
      return;
    }
    try {
      const info = await validateKey(stored);
      setAuth(info);
      setStatus('authed');
      setNotice(null);
    } catch {
      clearStoredApiKey();
      setAuth(null);
      setStatus('anon');
    }
  }, []);

  useEffect(() => {
    checkStored();
  }, [checkStored]);

  useEffect(() => {
    const onUnauthorized = () => {
      clearStoredApiKey();
      setAuth(null);
      setStatus('anon');
      setNotice('Your API key was rejected (revoked, expired or invalid). Sign in again with a valid key.');
    };
    window.addEventListener('acme:unauthorized', onUnauthorized);
    return () => window.removeEventListener('acme:unauthorized', onUnauthorized);
  }, []);

  const signIn = useCallback(async (rawKey: string) => {
    const key = rawKey.trim();
    if (!key) throw new Error('Enter an API key');
    const info = await validateKey(key);
    persistApiKey(key);
    setAuth(info);
    setStatus('authed');
    setNotice(null);
  }, []);

  const signOut = useCallback(() => {
    clearStoredApiKey();
    setAuth(null);
    setStatus('anon');
    setNotice(null);
  }, []);

  const refresh = useCallback(() => {
    checkStored();
  }, [checkStored]);

  const value = useMemo(() => ({ status, auth, notice, signIn, signOut, refresh }), [status, auth, notice, signIn, signOut, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
