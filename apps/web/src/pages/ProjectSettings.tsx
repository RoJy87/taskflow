import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { queries, TaskStatus } from '../lib/queries';
import { Button, Field, Input, Select, Spinner, useToast } from '../components/ui';
import { useAuth } from '../lib/auth';

const CATEGORIES = [
  { value: 'TODO', label: 'To do' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'DONE', label: 'Done' },
  { value: 'CANCELED', label: 'Canceled' },
];

export function ProjectSettingsPage() {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { organizations } = useAuth();
  const org = organizations.find((item) => item.id === orgId);
  const canManage = org?.role === 'OWNER' || org?.role === 'ADMIN';

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => queries.project(projectId!), enabled: Boolean(projectId) });
  const statuses = useQuery({ queryKey: ['statuses', projectId], queryFn: () => queries.statuses(projectId!), enabled: Boolean(projectId) });
  const [newStatus, setNewStatus] = useState({ name: '', color: '#94a3b8', category: 'TODO' });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['project', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['statuses', projectId] });
    void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
  };

  const updateProject = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/projects/${projectId}`, { method: 'PATCH', body }),
    onSuccess: () => { invalidate(); toast.push('Project updated', 'success'); },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const createStatus = useMutation({
    mutationFn: () => api(`/projects/${projectId}/statuses`, { method: 'POST', body: newStatus }),
    onSuccess: () => { setNewStatus({ name: '', color: '#94a3b8', category: 'TODO' }); invalidate(); },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const updateStatus = useMutation({
    mutationFn: (input: { id: string; body: Record<string, unknown> }) => api(`/projects/${projectId}/statuses/${input.id}`, { method: 'PATCH', body: input.body }),
    onSuccess: invalidate,
    onError: (error) => toast.push((error as Error).message, 'error') });

  const removeStatus = useMutation({
    mutationFn: (input: { id: string; moveToStatusId: string }) =>
      api(`/projects/${projectId}/statuses/${input.id}?moveToStatusId=${input.moveToStatusId}`, { method: 'DELETE' }),
    onSuccess: invalidate,
    onError: (error) => toast.push((error as Error).message, 'error') });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => api(`/projects/${projectId}/statuses/reorder`, { method: 'POST', body: { ids } }),
    onSuccess: invalidate,
    onError: (error) => toast.push((error as Error).message, 'error') });

  const deleteProject = useMutation({
    mutationFn: () => api(`/projects/${projectId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.push('Project deleted', 'success');
      navigate(`/org/${orgId}`);
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  if (project.isLoading || statuses.isLoading || !project.data) return <Spinner />;

  const workflow = project.data.workflow ?? { blockedTransitions: [], requireSubtasksDone: true };
  const list = statuses.data ?? [];

  const move = (status: TaskStatus, direction: -1 | 1) => {
    const index = list.findIndex((item) => item.id === status.id);
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const ids = list.map((item) => item.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    reorder.mutate(ids);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">{project.data.name} settings</h1>
          <p className="text-xs text-muted">{project.data.key} · {project.data.taskCount ?? 0} tasks</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => navigate(`/org/${orgId}/projects/${projectId}`)}>Back to board</Button>
      </div>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Project</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Name"><Input defaultValue={project.data.name} onBlur={(event) => event.target.value !== project.data!.name && updateProject.mutate({ name: event.target.value })} /></Field>
          <Field label="Description"><Input defaultValue={project.data.description ?? ''} onBlur={(event) => updateProject.mutate({ description: event.target.value })} /></Field>
        </div>
        <div className="mt-2 flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => updateProject.mutate({ isArchived: !project.data!.isArchived })}>
            {project.data.isArchived ? 'Unarchive project' : 'Archive project'}
          </Button>
          {canManage ? (
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                if (confirm(`Delete ${project.data!.name} with all tasks? This cannot be undone.`)) deleteProject.mutate();
              }}
            >
              Delete project
            </Button>
          ) : null}
        </div>
      </div>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Workflow statuses</p>
        <div className="space-y-1">
          {list.map((status, index) => (
            <div key={status.id} className="flex items-center gap-2 rounded border border-border px-2 py-1.5 text-xs">
              <span className="w-6 text-muted">{index + 1}</span>
              <input type="color" className="h-6 w-6 rounded border-0 bg-transparent p-0" value={status.color} onChange={(event) => updateStatus.mutate({ id: status.id, body: { color: event.target.value } })} disabled={!canManage} />
              <Input className="h-7 flex-1 py-0" defaultValue={status.name} onBlur={(event) => event.target.value !== status.name && updateStatus.mutate({ id: status.id, body: { name: event.target.value } })} disabled={!canManage} />
              <Select className="h-7 w-32 py-0" value={status.category} onChange={(event) => updateStatus.mutate({ id: status.id, body: { category: event.target.value } })} disabled={!canManage}>
                {CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
              </Select>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => move(status, -1)} disabled={!canManage || index === 0}>↑</Button>
                <Button variant="ghost" size="sm" onClick={() => move(status, 1)} disabled={!canManage || index === list.length - 1}>↓</Button>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={!canManage || list.length <= 1}
                onClick={() => {
                  const target = list.find((item) => item.id !== status.id);
                  if (target && confirm(`Delete "${status.name}"? Tasks move to "${target.name}".`)) removeStatus.mutate({ id: status.id, moveToStatusId: target.id });
                }}
              >
                <span className="text-red-400">Del</span>
              </Button>
            </div>
          ))}
        </div>
        {canManage ? (
          <form
            className="mt-3 flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (newStatus.name.trim()) createStatus.mutate();
            }}
          >
            <div className="flex-1"><span className="label">New status</span><Input value={newStatus.name} onChange={(event) => setNewStatus({ ...newStatus, name: event.target.value })} placeholder="QA" /></div>
            <div><span className="label">Color</span><input type="color" className="h-9 w-12 rounded border border-border bg-surface" value={newStatus.color} onChange={(event) => setNewStatus({ ...newStatus, color: event.target.value })} /></div>
            <div className="w-32"><span className="label">Category</span><Select value={newStatus.category} onChange={(event) => setNewStatus({ ...newStatus, category: event.target.value })}>{CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}</Select></div>
            <Button type="submit">Add</Button>
          </form>
        ) : <p className="mt-2 text-[11px] text-muted">Only admins can edit the workflow.</p>}
      </div>

      <div className="card p-4">
        <p className="mb-3 text-xs font-semibold text-muted">Workflow rules</p>
        <label className="mb-3 flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={workflow.requireSubtasksDone}
            disabled={!canManage}
            onChange={(event) => updateProject.mutate({ workflow: { ...workflow, requireSubtasksDone: event.target.checked } })}
          />
          Do not allow completing a task while it has open subtasks
        </label>

        <p className="mb-1 text-[11px] font-medium text-muted">Blocked transitions</p>
        <div className="space-y-1">
          {workflow.blockedTransitions.map((transition, index) => {
            const from = list.find((status) => status.id === transition.from);
            const to = list.find((status) => status.id === transition.to);
            return (
              <div key={`${transition.from}-${transition.to}`} className="flex items-center gap-2 text-xs">
                <span>{from?.name ?? '?'}</span>
                <span className="text-muted">→</span>
                <span>{to?.name ?? '?'}</span>
                {canManage ? (
                  <button
                    className="ml-auto text-red-400 hover:underline"
                    onClick={() => updateProject.mutate({ workflow: { ...workflow, blockedTransitions: workflow.blockedTransitions.filter((_, position) => position !== index) } })}
                  >
                    remove
                  </button>
                ) : null}
              </div>
            );
          })}
          {workflow.blockedTransitions.length === 0 ? <p className="text-[11px] text-muted">No restrictions. Any status can move to any other.</p> : null}
        </div>

        {canManage ? (
          <div className="mt-2 flex items-end gap-2">
            <div className="w-40"><span className="label">From</span><Select id="wf-from">{list.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}</Select></div>
            <div className="w-40"><span className="label">To</span><Select id="wf-to">{list.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}</Select></div>
            <Button
              size="sm"
              onClick={() => {
                const from = (document.getElementById('wf-from') as HTMLSelectElement).value;
                const to = (document.getElementById('wf-to') as HTMLSelectElement).value;
                if (from === to) return;
                if (workflow.blockedTransitions.some((transition) => transition.from === from && transition.to === to)) return;
                updateProject.mutate({ workflow: { ...workflow, blockedTransitions: [...workflow.blockedTransitions, { from, to }] } });
              }}
            >
              Block transition
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
