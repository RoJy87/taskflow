import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, refreshSession, setUnauthorizedHandler, tokenStore } from './api';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  timezone: string;
  locale: string;
  createdAt: string;
}

export interface Membership {
  id: string;
  name: string;
  slug: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
  memberCount?: number;
  projectCount?: number;
}

interface AuthContextValue {
  user: User | null;
  organizations: Membership[];
  status: 'loading' | 'authenticated' | 'anonymous';
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshOrganizations: () => Promise<void>;
  setUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [organizations, setOrganizations] = useState<Membership[]>([]);
  const [status, setStatus] = useState<'loading' | 'authenticated' | 'anonymous'>('loading');

  const loadOrganizations = useCallback(async () => {
    const list = await api<Membership[]>('/users/me/organizations');
    setOrganizations(list);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      tokenStore.set(null);
      setUserState(null);
      setOrganizations([]);
      setStatus('anonymous');
    });

    (async () => {
      try {
        const refreshed = await refreshSession();
        if (!refreshed) {
          setStatus('anonymous');
          return;
        }
        const me = await api<User>('/users/me');
        setUserState(me);
        await loadOrganizations();
        setStatus('authenticated');
      } catch {
        setStatus('anonymous');
      }
    })();
  }, [loadOrganizations]);

  const finishAuth = async (payload: { accessToken: string; user: User }) => {
    tokenStore.set(payload.accessToken);
    setUserState(payload.user);
    await loadOrganizations();
    setStatus('authenticated');
  };

  const login = async (email: string, password: string) => {
    const response = await api<{ accessToken: string; user: User }>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipRetry: true,
    });
    await finishAuth(response);
  };

  const register = async (email: string, name: string, password: string) => {
    const response = await api<{ accessToken: string; user: User }>('/auth/register', {
      method: 'POST',
      body: { email, name, password },
      skipRetry: true,
    });
    await finishAuth(response);
  };

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    tokenStore.set(null);
    setUserState(null);
    setOrganizations([]);
    setStatus('anonymous');
  };

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      organizations,
      status,
      login,
      register,
      logout,
      refreshOrganizations: loadOrganizations,
      setUser: (next: User) => setUserState(next),
    }),
    [user, organizations, status, loadOrganizations],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export function useOrgRole(): Membership['role'] | null {
  const { organizations } = useAuth();
  const match = window.location.pathname.match(/\/org\/([^/]+)/);
  if (!match) return organizations[0]?.role ?? null;
  return organizations.find((org) => org.id === match[1])?.role ?? null;
}
