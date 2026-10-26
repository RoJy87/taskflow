import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { queries, Sprint } from '../lib/queries';
import { Badge, Button, EmptyState, Field, Input, Modal, Spinner, StatusDot, useToast } from '../components/ui';
import { formatDate, PRIORITY_META } from '../lib/format';

export function SprintsPage() {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [completeTarget, setCompleteTarget] = useState<Sprint | null>(null);
  const [form, setForm] = useState({ name: '', goal: '', startDate: '', endDate: '' });

  const sprints = useQuery({ queryKey: ['sprints', projectId], queryFn: () => queries.sprints(projectId!), enabled: Boolean(projectId) });
  const backlog = useQuery({ queryKey: ['backlog', projectId], queryFn: () => queries.backlog(projectId!), enabled: Boolean(projectId) });
  const velocity = useQuery({ queryKey: ['velocity', projectId], queryFn: () => queries.velocity(projectId!), enabled: Boolean(projectId) });

  const active = sprints.data?.find((sprint) => sprint.status === 'ACTIVE') ?? null;
  const burndown = useQuery({
    queryKey: ['burndown', active?.id],
    queryFn: () => queries.burndown(active!.id),
    enabled: Boolean(active) });
  const activeTasks = useQuery({
    queryKey: ['tasks', projectId, { sprintId: active?.id }],
    queryFn: () => queries.tasks(projectId!, { sprintId: active!.id, pageSize: 100 }),
    enabled: Boolean(active) });

  const create = useMutation({
    mutationFn: () =>
      api(`/projects/${projectId}/sprints`, {
        method: 'POST',
        body: { name: form.name, goal: form.goal || undefined, startDate: form.startDate || undefined, endDate: form.endDate || undefined } }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({ name: '', goal: '', startDate: '', endDate: '' });
      void queryClient.invalidateQueries({ queryKey: ['sprints', projectId] });
      toast.push('Sprint created', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const start = useMutation({
    mutationFn: (sprintId: string) => api(`/sprints/${sprintId}/start`, { method: 'POST', body: {} }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['sprints', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
      toast.push('Sprint started', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const complete = useMutation({
    mutationFn: (input: { sprintId: string; targetSprintId?: string }) =>
      api(`/sprints/${input.sprintId}/complete`, { method: 'POST', body: input.targetSprintId ? { targetSprintId: input.targetSprintId } : {} }),
    onSuccess: () => {
      setCompleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['sprints', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['backlog', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['velocity', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
      toast.push('Sprint completed', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const addToSprint = useMutation({
    mutationFn: (input: { sprintId: string; taskIds: string[] }) => api(`/sprints/${input.sprintId}/tasks`, { method: 'POST', body: { taskIds: input.taskIds } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['backlog', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['sprints', projectId] });
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  if (sprints.isLoading) return <Spinner />;

  const planned = sprints.data?.filter((sprint) => sprint.status === 'PLANNED') ?? [];
  const completed = sprints.data?.filter((sprint) => sprint.status === 'COMPLETED') ?? [];
  const target = planned[0] ?? active;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Sprints</h1>
          <p className="text-xs text-muted">{active ? `Active: ${active.name}` : 'No active sprint'}</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>New sprint</Button>
      </div>

      {active ? (
        <div className="grid gap-3 lg:grid-cols-[1.2fr_1fr]">
          <div className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold">{active.name}</p>
                <p className="text-[11px] text-muted">
                  {formatDate(active.startDate)} → {formatDate(active.endDate)} · {active.doneCount}/{active.taskCount} done
                </p>
              </div>
              <div className="flex gap-1">
                <Button variant="secondary" size="sm" onClick={() => setCompleteTarget(active)}>Complete</Button>
              </div>
            </div>
            {burndown.data ? <BurndownChart days={burndown.data.days} totalPoints={burndown.data.totalPoints} /> : <Spinner />}
          </div>

          <div className="card p-4">
            <p className="mb-2 text-xs font-semibold text-muted">Sprint scope</p>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {activeTasks.data?.items.map((task) => (
                <Link key={task.id} to={`/org/${orgId}/projects/${projectId}/tasks/${task.id}`} className="flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-surface-2">
                  <StatusDot color={task.status?.color ?? '#888'} />
                  <span className="text-muted">{task.key}</span>
                  <span className="truncate">{task.title}</span>
                  <span className="ml-auto text-[10px] text-muted">{task.estimate ?? '—'} pt</span>
                </Link>
              ))}
              {activeTasks.data?.items.length === 0 ? <p className="text-[11px] text-muted">No tasks in this sprint yet.</p> : null}
            </div>
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">Backlog ({backlog.data?.total ?? 0})</p>
            {target ? <span className="text-[10px] text-muted">Adds to {target.name}</span> : null}
          </div>
          <div className="max-h-96 space-y-1 overflow-y-auto">
            {backlog.data?.items.map((task) => (
              <div key={task.id} className="flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-surface-2">
                <StatusDot color={task.status.color} />
                <span className="text-muted">{task.number}</span>
                <Link to={`/org/${orgId}/projects/${projectId}/tasks/${task.id}`} className="truncate hover:underline">{task.title}</Link>
                <span className="ml-auto text-[10px] text-muted">{PRIORITY_META[task.priority]?.label}</span>
                {target ? (
                  <Button variant="ghost" size="sm" onClick={() => addToSprint.mutate({ sprintId: target.id, taskIds: [task.id] })}>Add</Button>
                ) : null}
              </div>
            ))}
            {backlog.data?.items.length === 0 ? <EmptyState title="Backlog is empty" description="Tasks without a sprint appear here." /> : null}
          </div>
        </div>

        <div className="space-y-3">
          <div className="card p-4">
            <p className="mb-2 text-xs font-semibold text-muted">Planned</p>
            {planned.length === 0 ? <p className="text-[11px] text-muted">No planned sprints.</p> : null}
            {planned.map((sprint) => (
              <div key={sprint.id} className="flex items-center gap-2 py-1 text-xs">
                <Badge>{sprint.name}</Badge>
                <span className="text-muted">{sprint.taskCount ?? 0} tasks</span>
                <Button variant="secondary" size="sm" className="ml-auto" onClick={() => start.mutate(sprint.id)} disabled={Boolean(active)}>
                  Start
                </Button>
              </div>
            ))}
          </div>

          <div className="card p-4">
            <p className="mb-2 text-xs font-semibold text-muted">Velocity (avg {velocity.data?.averagePoints ?? 0} pts)</p>
            <div className="flex h-24 items-end gap-2">
              {velocity.data?.sprints.map((sprint) => (
                <div key={sprint.sprintId} className="flex flex-1 flex-col items-center gap-1" title={`${sprint.name}: ${sprint.points} pts`}>
                  <div className="w-full rounded-t bg-accent/70" style={{ height: `${Math.max(8, Math.min(100, sprint.points * 6 + 4))}%` }} />
                  <span className="text-[9px] text-muted">{sprint.points}p</span>
                </div>
              ))}
              {velocity.data?.sprints.length === 0 ? <p className="text-[11px] text-muted">Complete a sprint to see velocity.</p> : null}
            </div>
          </div>

          <div className="card p-4">
            <p className="mb-2 text-xs font-semibold text-muted">Completed</p>
            {completed.map((sprint) => (
              <div key={sprint.id} className="flex items-center gap-2 py-1 text-xs text-muted">
                <span>{sprint.name}</span>
                <span className="ml-auto">{sprint.doneCount}/{sprint.taskCount}</span>
              </div>
            ))}
            {completed.length === 0 ? <p className="text-[11px] text-muted">No completed sprints yet.</p> : null}
          </div>
        </div>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New sprint">
        <form onSubmit={(event) => { event.preventDefault(); create.mutate(); }}>
          <Field label="Name"><Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Sprint 3" /></Field>
          <Field label="Goal"><Input value={form.goal} onChange={(event) => setForm({ ...form, goal: event.target.value })} placeholder="What should be true at the end?" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Start"><Input type="date" value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></Field>
            <Field label="End"><Input type="date" value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={create.isPending}>Create</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(completeTarget)} onClose={() => setCompleteTarget(null)} title={`Complete ${completeTarget?.name ?? ''}`}>
        <p className="mb-3 text-xs text-muted">Unfinished tasks move to the backlog unless you pick another sprint.</p>
        <Field label="Move unfinished tasks to">
          <select className="input" id="target-sprint" defaultValue="">
            <option value="">Backlog</option>
            {sprints.data?.filter((sprint) => sprint.id !== completeTarget?.id && sprint.status !== 'COMPLETED').map((sprint) => (
              <option key={sprint.id} value={sprint.id}>{sprint.name}</option>
            ))}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setCompleteTarget(null)}>Cancel</Button>
          <Button
            onClick={() => {
              const value = (document.getElementById('target-sprint') as HTMLSelectElement | null)?.value;
              if (completeTarget) complete.mutate({ sprintId: completeTarget.id, targetSprintId: value || undefined });
            }}
          >
            Complete sprint
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function BurndownChart({ days, totalPoints }: { days: Array<{ date: string; remaining: number; ideal: number }>; totalPoints: number }) {
  if (!days.length) return <p className="text-xs text-muted">Not enough data for a burndown.</p>;
  const width = 520;
  const height = 160;
  const max = Math.max(totalPoints, 1);
  const step = days.length > 1 ? width / (days.length - 1) : width;
  const point = (index: number, value: number) => `${index * step},${height - (value / max) * (height - 20) - 10}`;
  const remaining = days.map((day, index) => point(index, day.remaining)).join(' ');
  const ideal = days.map((day, index) => point(index, day.ideal)).join(' ');

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-40 w-full">
        <line x1="0" y1={height - 10} x2={width} y2={height - 10} stroke="rgb(var(--border))" strokeWidth="1" />
        <polyline points={ideal} fill="none" stroke="rgb(var(--muted))" strokeDasharray="4 4" strokeWidth="1.5" />
        <polyline points={remaining} fill="none" stroke="rgb(var(--accent))" strokeWidth="2" />
        {days.map((day, index) => (
          <circle key={day.date} cx={index * step} cy={height - (day.remaining / max) * (height - 20) - 10} r="2.5" fill="rgb(var(--accent))" />
        ))}
      </svg>
      <div className="flex justify-between text-[10px] text-muted">
        <span>{days[0].date}</span>
        <span>{totalPoints} pts total</span>
        <span>{days[days.length - 1].date}</span>
      </div>
    </div>
  );
}
