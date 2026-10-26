import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Field, Input, Spinner, useToast } from '../components/ui';

function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-sm font-bold text-white">TF</div>
          <span className="text-lg font-semibold">Taskflow</span>
        </div>
        <div className="card p-6">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="mb-5 mt-1 text-xs text-muted">{subtitle}</p>
          {children}
        </div>
        {footer ? <div className="mt-4 text-center text-xs text-muted">{footer}</div> : null}
      </div>
    </div>
  );
}

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Something went wrong');
    }
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Welcome back to your team's workspace."
      footer={
        <>
          No account? <Link className="text-accent hover:underline" to="/register">Create one</Link>
        </>
      }
    >
      <form onSubmit={submit}>
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" />
        </Field>
        {error ? <p className="mb-3 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-400">{error}</p> : null}
        <Button className="w-full" type="submit">Sign in</Button>
        <div className="mt-3 text-center">
          <Link to="/forgot-password" className="text-[11px] text-muted hover:text-fg">Forgot password?</Link>
        </div>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const { register } = useAuth();
  const navigate = useNavigate();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await register(form.email, form.name, form.password);
      navigate('/onboarding');
    } catch (caught) {
      if (caught instanceof ApiError && Array.isArray(caught.details)) {
        setError((caught.details as Array<{ field: string; messages: string[] }>).map((item) => item.messages.join(', ')).join('; '));
      } else {
        setError(caught instanceof ApiError ? caught.message : 'Something went wrong');
      }
    }
  };

  return (
    <AuthShell
      title="Create account"
      subtitle="Start tracking work with your team in minutes."
      footer={
        <>
          Already have an account? <Link className="text-accent hover:underline" to="/login">Sign in</Link>
        </>
      }
    >
      <form onSubmit={submit}>
        <Field label="Name">
          <Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ada Lovelace" />
        </Field>
        <Field label="Email">
          <Input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@company.com" />
        </Field>
        <Field label="Password" hint="At least 10 characters, with a letter and a digit.">
          <Input type="password" required minLength={10} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
        </Field>
        {error ? <p className="mb-3 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-400">{error}</p> : null}
        <Button className="w-full" type="submit">Create account</Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    await api('/auth/forgot-password', { method: 'POST', body: { email }, skipRetry: true }).catch(() => undefined);
    setSent(true);
  };

  return (
    <AuthShell title="Reset password" subtitle="We will email you a link valid for 60 minutes." footer={<Link className="text-accent hover:underline" to="/login">Back to sign in</Link>}>
      {sent ? (
        <p className="text-sm text-muted">
          If an account exists for <span className="text-fg">{email}</span>, the email is on its way. In local development open{' '}
          <a className="text-accent" href="http://localhost:8025" target="_blank" rel="noreferrer">Mailpit</a>.
        </p>
      ) : (
        <form onSubmit={submit}>
          <Field label="Email">
            <Input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
          <Button className="w-full" type="submit">Send reset link</Button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [state, setState] = useState<'idle' | 'done' | 'error'>('idle');
  const token = params.get('token') ?? '';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password }, skipRetry: true });
      setState('done');
    } catch {
      setState('error');
    }
  };

  return (
    <AuthShell title="Choose a new password" subtitle="All other sessions will be signed out." footer={<Link className="text-accent hover:underline" to="/login">Sign in</Link>}>
      {state === 'done' ? (
        <p className="text-sm text-emerald-400">Password updated. You can sign in now.</p>
      ) : (
        <form onSubmit={submit}>
          <Field label="New password" hint="At least 10 characters, with a letter and a digit.">
            <Input type="password" required minLength={10} value={password} onChange={(event) => setPassword(event.target.value)} />
          </Field>
          {state === 'error' ? <p className="mb-3 text-xs text-red-400">This reset link is invalid or has expired.</p> : null}
          <Button className="w-full" type="submit">Update password</Button>
        </form>
      )}
    </AuthShell>
  );
}

export function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const { status, refreshOrganizations } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [state, setState] = useState<'loading' | 'ready' | 'accepted' | 'error'>('loading');
  const [preview, setPreview] = useState<{ orgName: string; role: string; invitedBy: string; email: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useState(() => {
    void (async () => {
      try {
        const data = await api<{ orgName: string; role: string; invitedBy: string; email: string | null }>(`/invitations/${token}`, { skipRetry: true });
        setPreview(data);
        setState('ready');
      } catch (caught) {
        setError(caught instanceof ApiError ? caught.message : 'Invitation is not valid');
        setState('error');
      }
    })();
  });

  const accept = async () => {
    try {
      const result = await api<{ orgId: string }>(`/invitations/${token}/accept`, { method: 'POST', body: {} });
      await refreshOrganizations();
      setState('accepted');
      toast.push('Invitation accepted', 'success');
      navigate(`/org/${result.orgId}`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not accept invitation');
      setState('error');
    }
  };

  return (
    <AuthShell title="Organization invitation" subtitle="You were invited to join a team on Taskflow.">
      {state === 'loading' ? <Spinner label="Checking invitation…" /> : null}
      {state === 'error' ? <p className="text-sm text-red-400">{error}</p> : null}
      {state === 'ready' && preview ? (
        <>
          <p className="mb-4 text-sm">
            <strong>{preview.invitedBy}</strong> invited you to <strong>{preview.orgName}</strong> as <strong>{preview.role.toLowerCase()}</strong>.
          </p>
          {status === 'anonymous' ? (
            <p className="text-xs text-muted">
              <Link className="text-accent" to="/login">Sign in</Link> or <Link className="text-accent" to="/register">create an account</Link> with{' '}
              {preview.email ?? 'any email'} to accept.
            </p>
          ) : (
            <Button className="w-full" onClick={accept}>Accept invitation</Button>
          )}
        </>
      ) : null}
    </AuthShell>
  );
}

export function OnboardingPage() {
  const [name, setName] = useState('');
  const { organizations, refreshOrganizations, user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const create = useMutation({
    mutationFn: () => api<{ id: string }>('/organizations', { method: 'POST', body: { name } }),
    onSuccess: async (org) => {
      await refreshOrganizations();
      toast.push('Organization created', 'success');
      navigate(`/org/${org.id}`);
    },
  });

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-xs font-bold text-white">TF</div>
            <span className="font-semibold">Taskflow</span>
          </div>
          <button className="text-xs text-muted hover:text-fg" onClick={() => void logout()}>Sign out</button>
        </div>
        <div className="card p-6">
          <h1 className="text-lg font-semibold">Create your workspace</h1>
          <p className="mb-5 mt-1 text-xs text-muted">Hi {user?.name}! Give your team a name. You can invite people later.</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Organization name">
              <Input required minLength={2} value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme Inc" />
            </Field>
            <Button className="w-full" type="submit" disabled={create.isPending}>Create organization</Button>
          </form>
          {create.error ? <p className="mt-3 text-xs text-red-400">{(create.error as ApiError).message}</p> : null}
        </div>
        {organizations.length > 0 ? (
          <div className="mt-4 text-center text-xs text-muted">
            Or open an existing one:{' '}
            {organizations.map((org) => (
              <Link key={org.id} to={`/org/${org.id}`} className="mr-2 text-accent hover:underline">{org.name}</Link>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
