import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, downloadUrl, tokenStore } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queries } from '../lib/queries';
import { Avatar, Badge, Button, EmptyState, Field, Input, Modal, Select, Spinner, Tabs, useToast } from '../components/ui';
import { formatDate } from '../lib/format';

type Tab = 'members' | 'invitations' | 'labels' | 'webhooks' | 'data' | 'audit';

const WEBHOOK_EVENTS = ['task.created', 'task.updated', 'task.deleted', 'comment.created', 'comment.updated', 'comment.deleted', 'sprint.started', 'sprint.completed'];

export function OrgSettingsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const { organizations } = useAuth();
  const org = organizations.find((item) => item.id === orgId);
  const [tab, setTab] = useState<Tab>('members');
  const isAdmin = org?.role === 'OWNER' || org?.role === 'ADMIN';

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div>
        <h1 className="text-lg font-semibold">{org?.name} settings</h1>
        <p className="text-xs text-muted">Your role: {org?.role.toLowerCase()}</p>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { value: 'members', label: 'Members' },
          { value: 'invitations', label: 'Invitations' },
          { value: 'labels', label: 'Labels' },
          { value: 'webhooks', label: 'Webhooks' },
          { value: 'data', label: 'Import / export' },
          { value: 'audit', label: 'Audit log' },
        ]}
      />
      {tab === 'members' ? <MembersTab orgId={orgId!} isAdmin={isAdmin} /> : null}
      {tab === 'invitations' ? <InvitationsTab orgId={orgId!} isAdmin={isAdmin} /> : null}
      {tab === 'labels' ? <LabelsTab orgId={orgId!} /> : null}
      {tab === 'webhooks' ? <WebhooksTab orgId={orgId!} isAdmin={isAdmin} /> : null}
      {tab === 'data' ? <DataTab orgId={orgId!} isAdmin={isAdmin} /> : null}
      {tab === 'audit' ? <AuditTab orgId={orgId!} isAdmin={isAdmin} /> : null}
    </div>
  );
}

function MembersTab({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => queries.members(orgId) });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invite, setInvite] = useState({ email: '', role: 'MEMBER' });

  const changeRole = useMutation({
    mutationFn: (input: { userId: string; role: string }) => api(`/organizations/${orgId}/members/${input.userId}`, { method: 'PATCH', body: { role: input.role } }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['members', orgId] }); toast.push('Role updated', 'success'); },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const remove = useMutation({
    mutationFn: (userId: string) => api(`/organizations/${orgId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['members', orgId] }),
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const sendInvite = useMutation({
    mutationFn: () => api<{ link: string }>(`/organizations/${orgId}/invitations`, { method: 'POST', body: { email: invite.email || undefined, role: invite.role } }),
    onSuccess: async (data) => {
      setInviteOpen(false);
      setInvite({ email: '', role: 'MEMBER' });
      await queryClient.invalidateQueries({ queryKey: ['invitations', orgId] });
      await navigator.clipboard.writeText(data.link).catch(() => undefined);
      toast.push('Invitation created; link copied to clipboard', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  if (members.isLoading) return <Spinner />;

  return (
    <div className="card">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <p className="text-xs font-semibold text-muted">{members.data?.total} member(s)</p>
        {isAdmin ? <Button size="sm" onClick={() => setInviteOpen(true)}>Invite</Button> : null}
      </div>
      {members.data?.items.map((member) => (
        <div key={member.id} className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm last:border-0">
          <Avatar name={member.user.name} url={member.user.avatarUrl} size={24} />
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">{member.user.name}{member.userId === member.userId ? '' : ''}</p>
            <p className="truncate text-[11px] text-muted">{member.user.email}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {isAdmin && member.role !== 'OWNER' ? (
              <Select className="h-7 w-28 py-0 text-xs" value={member.role} onChange={(event) => changeRole.mutate({ userId: member.userId, role: event.target.value })}>
                <option value="ADMIN">Admin</option>
                <option value="MEMBER">Member</option>
                <option value="VIEWER">Viewer</option>
              </Select>
            ) : (
              <Badge>{member.role.toLowerCase()}</Badge>
            )}
            {isAdmin && member.role !== 'OWNER' ? (
              <button className="text-[11px] text-red-400 hover:underline" onClick={() => { if (confirm(`Remove ${member.user.name}?`)) remove.mutate(member.userId); }}>
                Remove
              </button>
            ) : null}
          </div>
        </div>
      ))}

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite to organization">
        <Field label="Email (optional)" hint="Leave empty to create a reusable link you can share.">
          <Input type="email" value={invite.email} onChange={(event) => setInvite({ ...invite, email: event.target.value })} placeholder="teammate@company.com" />
        </Field>
        <Field label="Role">
          <Select value={invite.role} onChange={(event) => setInvite({ ...invite, role: event.target.value })}>
            <option value="MEMBER">Member — can work with tasks</option>
            <option value="ADMIN">Admin — can manage the organization</option>
            <option value="VIEWER">Viewer — read only</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setInviteOpen(false)}>Cancel</Button>
          <Button onClick={() => sendInvite.mutate()} disabled={sendInvite.isPending}>Create invitation</Button>
        </div>
      </Modal>
    </div>
  );
}

function InvitationsTab({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const invitations = useQuery({ queryKey: ['invitations', orgId], queryFn: () => queries.invitations(orgId) });

  const revoke = useMutation({
    mutationFn: (id: string) => api(`/organizations/${orgId}/invitations/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['invitations', orgId] }),
  });

  if (!isAdmin) return <EmptyState title="Admins only" description="Your role cannot view invitations." />;
  if (invitations.isLoading) return <Spinner />;

  return (
    <div className="card">
      {invitations.data?.items.length === 0 ? <EmptyState title="No pending invitations" /> : null}
      {invitations.data?.items.map((invitation) => (
        <div key={invitation.id} className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs last:border-0">
          <span>{invitation.email ?? 'Shareable link'}</span>
          <Badge>{invitation.role.toLowerCase()}</Badge>
          <span className="text-muted">expires {formatDate(invitation.expiresAt)}</span>
          <div className="ml-auto flex gap-2">
            {invitation.link ? (
              <button className="text-accent hover:underline" onClick={() => { void navigator.clipboard.writeText(invitation.link!); toast.push('Link copied', 'success'); }}>
                Copy link
              </button>
            ) : null}
            <button className="text-red-400 hover:underline" onClick={() => revoke.mutate(invitation.id)}>Revoke</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function LabelsTab({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const labels = useQuery({ queryKey: ['labels', orgId], queryFn: () => queries.labels(orgId) });
  const [name, setName] = useState('');
  const [color, setColor] = useState('#64748b');

  const create = useMutation({
    mutationFn: () => api(`/organizations/${orgId}/labels`, { method: 'POST', body: { name, color } }),
    onSuccess: () => {
      setName('');
      void queryClient.invalidateQueries({ queryKey: ['labels', orgId] });
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/organizations/${orgId}/labels/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['labels', orgId] }),
  });

  return (
    <div className="space-y-3">
      <form className="card flex items-end gap-2 p-3" onSubmit={(event) => { event.preventDefault(); if (name.trim()) create.mutate(); }}>
        <div className="flex-1"><span className="label">Label name</span><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="bug" /></div>
        <div><span className="label">Color</span><input type="color" className="h-9 w-12 rounded border border-border bg-surface" value={color} onChange={(event) => setColor(event.target.value)} /></div>
        <Button type="submit">Add label</Button>
      </form>
      <div className="card">
        {labels.data?.map((label) => (
          <div key={label.id} className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs last:border-0">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: label.color }} />
            <span>{label.name}</span>
            <span className="text-muted">{label.taskCount ?? 0} tasks</span>
            <button className="ml-auto text-red-400 hover:underline" onClick={() => remove.mutate(label.id)}>Delete</button>
          </div>
        ))}
        {labels.data?.length === 0 ? <EmptyState title="No labels yet" /> : null}
      </div>
    </div>
  );
}

function WebhooksTab({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const webhooks = useQuery({ queryKey: ['webhooks', orgId], queryFn: () => queries.webhooks(orgId) });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ url: '', events: ['task.created', 'task.updated'] as string[] });
  const [secret, setSecret] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<{ webhookId: string; items: Array<{ id: string; event: string; success: boolean; statusCode: number | null; attempts: number; createdAt: string }> } | null>(null);

  const create = useMutation({
    mutationFn: () => api<{ secret: string }>(`/organizations/${orgId}/webhooks`, { method: 'POST', body: form }),
    onSuccess: (data) => {
      setSecret(data.secret);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['webhooks', orgId] });
    },
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/organizations/${orgId}/webhooks/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['webhooks', orgId] }),
  });

  const test = useMutation({
    mutationFn: (id: string) => api(`/organizations/${orgId}/webhooks/${id}/test`, { method: 'POST' }),
    onSuccess: () => toast.push('Test delivery queued', 'success'),
    onError: (error) => toast.push((error as Error).message, 'error'),
  });

  if (!isAdmin) return <EmptyState title="Admins only" description="Your role cannot manage webhooks." />;

  return (
    <div className="space-y-3">
      <div className="card">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <p className="text-xs font-semibold text-muted">Webhook endpoints</p>
          <Button size="sm" onClick={() => setOpen(true)}>Add webhook</Button>
        </div>
        {webhooks.data?.map((webhook) => (
          <div key={webhook.id} className="border-b border-border px-3 py-2 last:border-0">
            <div className="flex items-center gap-2 text-xs">
              <span className="truncate font-mono">{webhook.url}</span>
              <Badge>{webhook.isActive ? 'active' : 'paused'}</Badge>
              <span className="text-muted">{webhook.deliveryCount} deliveries</span>
              <div className="ml-auto flex gap-2">
                <button className="text-accent hover:underline" onClick={() => test.mutate(webhook.id)}>Send test</button>
                <button
                  className="text-accent hover:underline"
                  onClick={async () => {
                    const data = await api<{ items: typeof deliveries extends null ? never : NonNullable<typeof deliveries>['items'] }>(`/organizations/${orgId}/webhooks/${webhook.id}/deliveries`);
                    setDeliveries({ webhookId: webhook.id, items: data.items });
                  }}
                >
                  Deliveries
                </button>
                <button className="text-red-400 hover:underline" onClick={() => remove.mutate(webhook.id)}>Delete</button>
              </div>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {webhook.events.map((event) => <span key={event} className="chip">{event}</span>)}
            </div>
            {deliveries?.webhookId === webhook.id ? (
              <div className="mt-2 rounded border border-border bg-surface-2/40 p-2 text-[11px]">
                {deliveries.items.length === 0 ? <p className="text-muted">No deliveries yet.</p> : null}
                {deliveries.items.map((delivery) => (
                  <div key={delivery.id} className="flex items-center gap-2">
                    <span className={delivery.success ? 'text-emerald-400' : 'text-red-400'}>{delivery.success ? 'ok' : 'fail'}</span>
                    <span>{delivery.event}</span>
                    <span className="text-muted">HTTP {delivery.statusCode ?? '—'}</span>
                    <span className="text-muted">{delivery.attempts} attempt(s)</span>
                    <span className="ml-auto text-muted">{formatDate(delivery.createdAt)}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {webhooks.data?.length === 0 ? <EmptyState title="No webhooks" description="Send task events to your own service with an HMAC signature." /> : null}
      </div>

      {secret ? (
        <div className="card border-amber-500/40 bg-amber-500/5 p-3 text-xs">
          <p className="mb-1 font-medium text-amber-300">Signing secret (shown once)</p>
          <code className="break-all">{secret}</code>
          <p className="mt-2 text-muted">Verify with HMAC-SHA256 over <code>{'{timestamp}.{body}'}</code> from <code>X-Taskflow-Timestamp</code> and compare to <code>X-Taskflow-Signature</code>.</p>
        </div>
      ) : null}

      <Modal open={open} onClose={() => setOpen(false)} title="New webhook">
        <Field label="Endpoint URL"><Input value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} placeholder="https://example.com/hooks/taskflow" /></Field>
        <span className="label">Events</span>
        <div className="mb-3 grid grid-cols-2 gap-1">
          {WEBHOOK_EVENTS.map((event) => (
            <label key={event} className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={form.events.includes(event)}
                onChange={(checked) =>
                  setForm({ ...form, events: checked.target.checked ? [...form.events, event] : form.events.filter((item) => item !== event) })
                }
              />
              {event}
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => create.mutate()} disabled={!form.url || form.events.length === 0}>Create</Button>
        </div>
      </Modal>
    </div>
  );
}

function DataTab({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => queries.projects(orgId) });
  const [projectId, setProjectId] = useState('');
  const [dryRun, setDryRun] = useState(true);
  const [result, setResult] = useState<unknown>(null);
  const toast = useToast();

  const exportCsv = async () => {
    const response = await fetch(downloadUrl(`/organizations/${orgId}/export/tasks.csv${projectId ? `?projectId=${projectId}` : ''}`), {
      headers: { Authorization: `Bearer ${tokenStore.get()}` },
    });
    if (!response.ok) return toast.push('Export failed', 'error');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `taskflow-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importCsv = async (file: File) => {
    const body = new FormData();
    body.append('file', file);
    try {
      const data = await api(`/organizations/${orgId}/import/tasks?projectId=${projectId}&dryRun=${dryRun}`, { method: 'POST', rawBody: body });
      setResult(data);
      toast.push(dryRun ? 'Dry run finished' : 'Import finished', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-3">
      <div className="card p-3">
        <p className="mb-2 text-xs font-semibold text-muted">Project</p>
        <Select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">All projects (export only)</option>
          {projects.data?.items.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </Select>
      </div>

      <div className="card flex items-center gap-2 p-3 text-xs">
        <div className="flex-1">
          <p className="font-medium">Export tasks to CSV</p>
          <p className="text-muted">Includes labels, assignee emails, sprints and parent keys.</p>
        </div>
        <Button onClick={() => void exportCsv()}>Download CSV</Button>
      </div>

      <div className="card p-3 text-xs">
        <p className="font-medium">Import tasks from CSV</p>
        <p className="mb-2 text-muted">Max 2000 rows. Unknown statuses, labels and emails are reported per row.</p>
        {!isAdmin ? <p className="text-muted">Your role cannot import tasks.</p> : (
          <>
            <label className="mb-2 flex items-center gap-2">
              <input type="checkbox" checked={dryRun} onChange={(event) => setDryRun(event.target.checked)} /> Dry run (validate only)
            </label>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={!projectId}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importCsv(file);
              }}
            />
            {!projectId ? <p className="mt-1 text-muted">Choose a target project first.</p> : null}
          </>
        )}
        {result ? <pre className="mt-2 max-h-64 overflow-auto rounded bg-surface-2 p-2 text-[10px]">{JSON.stringify(result, null, 2)}</pre> : null}
      </div>
    </div>
  );
}

function AuditTab({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const logs = useQuery({
    queryKey: ['audit', orgId],
    queryFn: () => api<{ items: Array<{ id: string; action: string; target: string | null; createdAt: string; actor: { name: string } | null }> }>(`/organizations/${orgId}/audit-logs`, { params: { pageSize: 100 } }),
    enabled: isAdmin,
  });

  if (!isAdmin) return <EmptyState title="Admins only" description="Audit log is available to admins and the owner." />;
  if (logs.isLoading) return <Spinner />;

  return (
    <div className="card">
      {logs.data?.items.map((log) => (
        <div key={log.id} className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[11px] last:border-0">
          <span className="font-mono text-accent">{log.action}</span>
          <span>{log.actor?.name ?? 'system'}</span>
          {log.target ? <span className="text-muted">{log.target}</span> : null}
          <span className="ml-auto text-muted">{formatDate(log.createdAt)}</span>
        </div>
      ))}
      {logs.data?.items.length === 0 ? <EmptyState title="No audit records yet" /> : null}
    </div>
  );
}
