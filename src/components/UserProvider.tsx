'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/lib/client';
import { useAuth } from './AuthProvider';

export interface DirectoryUser {
  id: number;
  email: string;
  name: string;
  jobTitle: string;
  department: string;
  location: string;
  avatarColor: string;
  status?: string;
  managerEmail?: string | null;
}

interface UserContextValue {
  users: DirectoryUser[];
  user: DirectoryUser | null;
  email: string;
  setEmail: (email: string) => void;
  ready: boolean;
}

const DEFAULT_EMAIL = 'alex.chen@acme.com';
const STORAGE_KEY = 'acme.mock.actingUser';

const UserContext = createContext<UserContextValue>({ users: [], user: null, email: DEFAULT_EMAIL, setEmail: () => {}, ready: false });

export function UserProvider({ children }: { children: ReactNode }) {
  const { status, auth } = useAuth();
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [email, setEmailState] = useState(DEFAULT_EMAIL);
  const [ready, setReady] = useState(false);

  // Load the directory once authenticated; the acting user defaults to the API key owner.
  useEffect(() => {
    if (status !== 'authed') {
      setReady(false);
      return;
    }
    if (auth?.key?.ownerEmail) setEmailState(auth.key.ownerEmail);
    api<DirectoryUser[]>('/api/users')
      .then((list) => setUsers(list))
      .catch(() => {})
      .finally(() => setReady(true));
  }, [status, auth]);

  const setEmail = useCallback((next: string) => {
    setEmailState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  const user = useMemo(() => users.find((u) => u.email === email) || users[0] || null, [users, email]);
  const value = useMemo(() => ({ users, user, email: user?.email || email, setEmail, ready }), [users, user, email, setEmail, ready]);

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useUser() {
  return useContext(UserContext);
}
