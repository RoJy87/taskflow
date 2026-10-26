import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queries } from '../lib/queries';
import { Badge, Button, Field, Input, Spinner, useToast } from '../components/ui';
import { formatDate, relativeTime } from '../lib/format';

export function ProfilePage() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [name, setName] = useState(user?.name ?? '');
  const [timezone, setTimezone] = useState(user?.timezone ?? 'UTC');
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [tokenName, setTokenName] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);

  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api<Array<{ id: string; userAgent: string | null; ip: string | null; createdAt: string; lastUsedAt: string; current: boolean }>>('/users/me/sessions'),
  });
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: queries.tokens });

  const saveProfile = useMutation({
    mutationFn: () => api<{ name: string; timezone: string }>('/users/me', { method: 'PATCH', body: { name, timezone } }),
    onSuccess: (updated) => {
      setUser({ ...user!, ...updated });
      toast.push('Profile updated', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const changePassword = useMutation({
    mutationFn: () => api('/auth/change-password', { method: 'POST', body: passwords }),
    onSuccess: () => {
      setPasswords({ currentPassword: '', newPassword: '' });
      toast.push('Password changed, other sessions signed out', 'success');
      queryClient.invalidateQueries({ queryKey: ['sessions'] });
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const revokeSession = useMutation({
    mutationFn: (id: string) => api(`/users/me/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sessions'] }),
  });

  const createToken = useMutation({
    mutationFn: () => api<{ token: string; prefix: string }>('/tokens', { method: 'POST', body: { name: tokenName } }),
    onSuccess: (data) => {
      setNewToken(data.token);
      setTokenName('');
      queryClient.invalidateQueries({ queryKey: ['tokens'] });
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const revokeToken = useMutation({
    mutationFn: (id: string) => api(`/tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tokens'] }),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4">
      <h1 className="text-lg font-semibold">Profile & security</h1>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Profile</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Name"><Input value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <Field label="Email"><Input value={user?.email ?? ''} disabled /></Field>
          <Field label="Timezone"><Input value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder="Europe/Moscow" /></Field>
        </div>
        <Button onClick={() => saveProfile.mutate()} disabled={saveProfile.isPending}>Save profile</Button>
      </div>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Change password</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Current password"><Input type="password" value={passwords.currentPassword} onChange={(event) => setPasswords({ ...passwords, currentPassword: event.target.value })} /></Field>
          <Field label="New password" hint="At least 10 characters with a letter and a digit."><Input type="password" value={passwords.newPassword} onChange={(event) => setPasswords({ ...passwords, newPassword: event.target.value })} /></Field>
        </div>
        <Button onClick={() => changePassword.mutate()} disabled={changePassword.isPending || !passwords.currentPassword || passwords.newPassword.length < 10}>
          Update password
        </Button>
      </div>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Active sessions</p>
        {sessions.isLoading ? <Spinner /> : (
          <div className="space-y-1">
            {sessions.data?.map((session) => (
              <div key={session.id} className="flex items-center gap-2 border-b border-border py-1.5 text-xs last:border-0">
                <span className="truncate">{session.userAgent ?? 'Unknown device'}</span>
                {session.current ? <Badge>this device</Badge> : null}
                <span className="ml-auto text-muted">{session.ip}</span>
                <span className="text-muted">{relativeTime(session.lastUsedAt)}</span>
                {!session.current ? (
                  <button className="text-red-400 hover:underline" onClick={() => revokeSession.mutate(session.id)}>Revoke</button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card p-4">
        <p className="mb-1 text-xs font-semibold text-muted">API tokens</p>
        <p className="mb-3 text-[11px] text-muted">Use with <code>Authorization: Bearer tf_…</code>. Tokens inherit your role in each organization.</p>
        <div className="mb-3 flex gap-2">
          <Input placeholder="Token name, e.g. ci" value={tokenName} onChange={(event) => setTokenName(event.target.value)} />
          <Button onClick={() => createToken.mutate()} disabled={!tokenName.trim()}>Create token</Button>
        </div>
        {newToken ? (
          <div className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            <p className="mb-1 font-medium text-amber-300">Copy this token now — it is shown once:</p>
            <code className="break-all text-[11px]">{newToken}</code>
          </div>
        ) : null}
        {tokens.data?.map((token) => (
          <div key={token.id} className="flex items-center gap-2 border-b border-border py-1.5 text-xs last:border-0">
            <span className="font-medium">{token.name}</span>
            <code className="text-muted">{token.prefix}…</code>
            <span className="text-muted">{token.scopes.join('+')}</span>
            <span className="ml-auto text-muted">{token.lastUsedAt ? `used ${relativeTime(token.lastUsedAt)}` : `created ${formatDate(token.createdAt)}`}</span>
            <button className="text-red-400 hover:underline" onClick={() => revokeToken.mutate(token.id)}>Revoke</button>
          </div>
        ))}
      </div>
    </div>
  );
}
