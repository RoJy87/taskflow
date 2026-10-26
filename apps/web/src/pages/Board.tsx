import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Filter, MessageSquare, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queries, Task, TaskStatus, UserRef } from '../lib/queries';
import { useProjectRealtime } from '../lib/realtime';
import { Avatar, Badge, Button, EmptyState, Field, Input, Modal, PriorityIcon, Select, Spinner, StatusDot, Tabs, cn, useToast } from '../components/ui';
import { formatDate, isOverdue, PRIORITY_META, relativeTime } from '../lib/format';

interface Filters {
  assigneeId: string;
  priority: string;
  due: string;
  q: string;
  labelId: string;
}

const EMPTY_FILTERS: Filters = { assigneeId: '', priority: '', due: '', q: '', labelId: '' };

export function BoardPage() {
  const { orgId, projectId } = useParams<{ orgId: string; projectId: string }>();
  const location = useLocation();
  const isList = location.pathname.endsWith('/list');
  const navigate = useNavigate();

  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createStatus, setCreateStatus] = useState<string | null>(null);

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => queries.project(projectId!), enabled: Boolean(projectId) });
  const statuses = useQuery({ queryKey: ['statuses', projectId], queryFn: () => queries.statuses(projectId!), enabled: Boolean(projectId) });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => queries.members(orgId!), enabled: Boolean(orgId) });
  const labels = useQuery({ queryKey: ['labels', orgId], queryFn: () => queries.labels(orgId!), enabled: Boolean(orgId) });

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const { organizations } = useAuth();
  const role = organizations.find((org) => org.id === orgId)?.role;
  const canWrite = role !== 'VIEWER';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Link to={`/org/${orgId}`} className="text-sm text-muted hover:text-fg">{project.data?.name ?? 'Project'}</Link>
        <span className="chip">{project.data?.key}</span>
        <Tabs
          value={isList ? 'list' : 'board'}
          onChange={(value) => navigate(value === 'list' ? `/org/${orgId}/projects/${projectId}/list` : `/org/${orgId}/projects/${projectId}`)}
          options={[
            { value: 'board', label: 'Board' },
            { value: 'list', label: 'List' },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">
          <Link to={`/org/${orgId}/projects/${projectId}/sprints`} className="btn-secondary hidden sm:inline-flex">Sprints</Link>
          <Button variant={activeFilterCount ? 'primary' : 'secondary'} onClick={() => setShowFilters((value) => !value)}>
            <Filter size={14} /> Filters{activeFilterCount ? ` (${activeFilterCount})` : ''}
          </Button>
          {canWrite ? (
            <Button
              onClick={() => {
                setCreateStatus(null);
                setCreateOpen(true);
              }}
            >
              <Plus size={14} /> New task
            </Button>
          ) : null}
        </div>
      </div>

      {showFilters ? (
        <div className="flex flex-wrap items-end gap-2 border-b border-border bg-surface px-4 py-2">
          <div className="w-40">
            <span className="label">Search</span>
            <Input placeholder="title or description" value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} />
          </div>
          <div className="w-40">
            <span className="label">Assignee</span>
            <Select value={filters.assigneeId} onChange={(event) => setFilters({ ...filters, assigneeId: event.target.value })}>
              <option value="">Anyone</option>
              <option value="me">Assigned to me</option>
              <option value="none">Unassigned</option>
              {members.data?.items.map((member) => (
                <option key={member.userId} value={member.userId}>{member.user.name}</option>
              ))}
            </Select>
          </div>
          <div className="w-32">
            <span className="label">Priority</span>
            <Select value={filters.priority} onChange={(event) => setFilters({ ...filters, priority: event.target.value })}>
              <option value="">Any</option>
              {Object.entries(PRIORITY_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </Select>
          </div>
          <div className="w-32">
            <span className="label">Due</span>
            <Select value={filters.due} onChange={(event) => setFilters({ ...filters, due: event.target.value })}>
              <option value="">Any</option>
              <option value="overdue">Overdue</option>
              <option value="today">Today</option>
              <option value="week">This week</option>
              <option value="none">No due date</option>
            </Select>
          </div>
          <div className="w-36">
            <span className="label">Label</span>
            <Select value={filters.labelId} onChange={(event) => setFilters({ ...filters, labelId: event.target.value })}>
              <option value="">Any</option>
              {labels.data?.map((label) => (
                <option key={label.id} value={label.id}>{label.name}</option>
              ))}
            </Select>
          </div>
          {activeFilterCount ? (
            <Button variant="ghost" onClick={() => setFilters(EMPTY_FILTERS)}>
              <X size={14} /> Clear
            </Button>
          ) : null}
        </div>
      ) : null}

      {project.isLoading || statuses.isLoading ? (
        <Spinner />
      ) : isList ? (
        <ListView projectId={projectId!} orgId={orgId!} filters={filters} />
      ) : (
        <BoardView projectId={projectId!} orgId={orgId!} filters={filters} onCreateIn={(statusId) => { setCreateStatus(statusId); setCreateOpen(true); }} />
      )}

      <QuickCreate
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        projectId={projectId!}
        orgId={orgId!}
        statuses={statuses.data ?? []}
        members={members.data?.items ?? []}
        defaultStatusId={createStatus}
      />
    </div>
  );
}

function BoardView({
  projectId,
  orgId,
  filters,
  onCreateIn }: {
  projectId: string;
  orgId: string;
  filters: Filters;
  onCreateIn: (statusId: string) => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [columns, setColumns] = useState<Record<string, Task[]>>({});
  const [statuses, setStatuses] = useState<TaskStatus[]>([]);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const dragOrigin = useRef<{ taskId: string; statusId: string } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const params = {
    assigneeId: filters.assigneeId || undefined,
    priority: filters.priority || undefined,
    due: filters.due || undefined,
    q: filters.q || undefined,
    labelId: filters.labelId || undefined };

  const board = useQuery({
    queryKey: ['board', projectId, params],
    queryFn: () => queries.board(projectId, params),
    enabled: Boolean(projectId) });

  useProjectRealtime(projectId);

  useEffect(() => {
    if (!board.data) return;
    setStatuses(board.data.statuses);
    const next: Record<string, Task[]> = {};
    for (const column of board.data.columns) {
      next[column.statusId] = [...column.tasks].sort((a, b) => (a.rank < b.rank ? -1 : 1));
    }
    setColumns(next);
  }, [board.data]);

  const move = useMutation({
    mutationFn: (input: { taskId: string; statusId: string; afterTaskId: string | null; version: number }) =>
      api(`/tasks/${input.taskId}/move`, {
        method: 'POST',
        body: { statusId: input.statusId, afterTaskId: input.afterTaskId, version: input.version } }),
    onError: (error) => {
      toast.push((error as Error).message, 'error');
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    } });

  const findColumn = (taskId: string): string | null => {
    for (const [statusId, tasks] of Object.entries(columns)) {
      if (tasks.some((task) => task.id === taskId)) return statusId;
    }
    return null;
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const fromColumn = findColumn(activeId);
    const toColumn = columns[overId] ? overId : findColumn(overId);
    if (!fromColumn || !toColumn || fromColumn === toColumn) return;

    setColumns((current) => {
      const source = [...(current[fromColumn] ?? [])];
      const target = [...(current[toColumn] ?? [])];
      const index = source.findIndex((task) => task.id === activeId);
      if (index < 0) return current;
      const [moved] = source.splice(index, 1);
      const overIndex = target.findIndex((task) => task.id === overId);
      const insertAt = overIndex >= 0 ? overIndex : target.length;
      target.splice(insertAt, 0, { ...moved, statusId: toColumn });
      return { ...current, [fromColumn]: source, [toColumn]: target };
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    const origin = dragOrigin.current;
    dragOrigin.current = null;
    setActiveTask(null);
    if (!over) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    const column = findColumn(activeId);
    if (!column) return;

    let targetColumn = column;
    if (columns[overId]) {
      targetColumn = overId;
    } else {
      const overColumn = findColumn(overId);
      if (overColumn) targetColumn = overColumn;
    }

    const targetTasks = [...(columns[targetColumn] ?? [])];
    const activeIndex = targetTasks.findIndex((task) => task.id === activeId);
    if (activeIndex < 0) return;
    const [moved] = targetTasks.splice(activeIndex, 1);

    let insertAt = targetTasks.length;
    if (!columns[overId]) {
      const overIndex = targetTasks.findIndex((task) => task.id === overId);
      if (overIndex >= 0) insertAt = overIndex;
    }
    targetTasks.splice(insertAt, 0, moved);

    const next = { ...columns, [targetColumn]: targetTasks };
    setColumns(next);

    const afterTaskId = insertAt > 0 ? targetTasks[insertAt - 1].id : null;
    // Ничего не изменилось: тот же статус и та же позиция — лишний запрос не нужен
    if (origin && origin.statusId === targetColumn && insertAt === activeIndex) return;
    move.mutate({ taskId: moved.id, statusId: targetColumn, afterTaskId, version: moved.version });
  };

  if (board.isLoading) return <Spinner />;
  if (board.error) return <EmptyState title="Could not load board" description={(board.error as Error).message} />;

  return (
    <div className="min-h-0 flex-1 overflow-x-auto p-3">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={(event) => {
          const task = findTask(columns, String(event.active.id));
          setActiveTask(task);
          dragOrigin.current = task ? { taskId: task.id, statusId: task.statusId } : null;
        }}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex h-full min-h-[200px] gap-3">
          {statuses.map((status) => (
            <Column
              key={status.id}
              status={status}
              tasks={columns[status.id] ?? []}
              projectId={projectId}
              onCreate={() => onCreateIn(status.id)}
            />
          ))}
        </div>
        <DragOverlay>{activeTask ? <TaskCard task={activeTask} projectId={projectId} overlay /> : null}</DragOverlay>
      </DndContext>
    </div>
  );
}

function findTask(columns: Record<string, Task[]>, id: string): Task | null {
  for (const tasks of Object.values(columns)) {
    const match = tasks.find((task) => task.id === id);
    if (match) return match;
  }
  return null;
}

function Column({ status, tasks, projectId, onCreate }: { status: TaskStatus; tasks: Task[]; projectId: string; onCreate: () => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: status.id });
  return (
    <div data-testid={`column-${status.name}`} className={cn('flex w-72 shrink-0 flex-col rounded-xl border border-border bg-surface-2/40', isOver && 'ring-1 ring-accent/60')}>
      <div className="flex items-center gap-2 px-3 py-2">
        <StatusDot color={status.color} />
        <span className="text-xs font-semibold">{status.name}</span>
        <span className="text-[11px] text-muted">{tasks.length}</span>
        <button className="ml-auto rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg" onClick={onCreate} aria-label={`Add task to ${status.name}`}>
          <Plus size={14} />
        </button>
      </div>
      <div ref={setNodeRef} className="min-h-24 flex-1 space-y-2 overflow-y-auto px-2 pb-3">
        <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <SortableCard key={task.id} task={task} projectId={projectId} />
          ))}
        </SortableContext>
        {tasks.length === 0 ? <p className="px-1 py-4 text-center text-[11px] text-muted">Drop tasks here</p> : null}
      </div>
    </div>
  );
}

function SortableCard({ task, projectId }: { task: Task; projectId: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      className={cn(isDragging && 'opacity-40')}
    >
      <TaskCard task={task} projectId={projectId} />
    </div>
  );
}

export function TaskCard({ task, projectId, overlay }: { task: Task; projectId: string; overlay?: boolean }) {
  const { orgId } = useParams<{ orgId: string }>();
  const navigate = useNavigate();
  return (
    <div
      onClick={() => navigate(`/org/${orgId}/projects/${projectId}/tasks/${task.id}`)}
      data-testid={`card-${task.key}`}
      className={cn('card block cursor-grab p-2.5 shadow-sm transition-colors hover:border-accent/40', overlay && 'rotate-2 cursor-grabbing')}
    >
      <div className="mb-1 flex items-start gap-1.5">
        <Link
          to={`/org/${orgId}/projects/${projectId}/tasks/${task.id}`}
          onClick={(event) => event.stopPropagation()}
          className="text-[11px] font-medium text-muted hover:text-accent hover:underline"
        >
          {task.key}
        </Link>
        <PriorityIcon priority={task.priority} />
        {task.dueDate ? (
          <span className={cn('ml-auto text-[10px]', isOverdue(task.dueDate) ? 'text-red-400' : 'text-muted')}>{formatDate(task.dueDate)}</span>
        ) : null}
      </div>
      <p className="mb-2 text-[13px] leading-snug">{task.title}</p>
      <div className="flex flex-wrap items-center gap-1">
        {task.labels?.slice(0, 2).map((label) => (
          <Badge key={label.id} color={label.color}>{label.name}</Badge>
        ))}
        {task.estimate ? <span className="chip">{task.estimate} pt</span> : null}
        <div className="ml-auto flex items-center gap-2 text-[10px] text-muted">
          {task.commentCount ? (
            <span className="flex items-center gap-0.5"><MessageSquare size={10} />{task.commentCount}</span>
          ) : null}
          {task.assignee ? <Avatar name={task.assignee.name} url={task.assignee.avatarUrl} size={18} /> : null}
        </div>
      </div>
    </div>
  );
}

function ListView({ projectId, orgId, filters }: { projectId: string; orgId: string; filters: Filters }) {
  const [sort, setSort] = useState('updatedAt:desc');
  const [groupBy, setGroupBy] = useState('');
  const [page, setPage] = useState(1);

  const params = {
    page,
    pageSize: 50,
    sort,
    groupBy: groupBy || undefined,
    assigneeId: filters.assigneeId || undefined,
    priority: filters.priority || undefined,
    due: filters.due || undefined,
    q: filters.q || undefined,
    labelId: filters.labelId || undefined };

  const tasks = useQuery({ queryKey: ['tasks', projectId, params], queryFn: () => queries.tasks(projectId, params) });
  useProjectRealtime(projectId);

  const groups = useMemo(() => {
    if (!tasks.data) return [];
    if (!groupBy) return [{ key: 'all', label: '', items: tasks.data.items }];
    const map = new Map<string, Task[]>();
    for (const task of tasks.data.items) {
      const key =
        groupBy === 'status' ? task.status?.name ?? 'No status'
          : groupBy === 'assignee' ? task.assignee?.name ?? 'Unassigned'
            : groupBy === 'priority' ? PRIORITY_META[task.priority]?.label ?? task.priority
              : groupBy === 'sprint' ? (task.sprintId ? 'In sprint' : 'Backlog')
                : task.labels?.[0]?.name ?? 'No label';
      map.set(key, [...(map.get(key) ?? []), task]);
    }
    return [...map.entries()].map(([key, items]) => ({ key, label: key, items }));
  }, [tasks.data, groupBy]);

  if (tasks.isLoading) return <Spinner />;

  return (
    <div className="min-h-0 flex-1 overflow-auto p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Select className="w-44" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="updatedAt:desc">Recently updated</option>
          <option value="createdAt:desc">Newest first</option>
          <option value="dueDate:asc">Due date</option>
          <option value="priority:desc">Priority</option>
          <option value="title:asc">Title A→Z</option>
        </Select>
        <Select className="w-40" value={groupBy} onChange={(event) => { setGroupBy(event.target.value); setPage(1); }}>
          <option value="">No grouping</option>
          <option value="status">By status</option>
          <option value="assignee">By assignee</option>
          <option value="priority">By priority</option>
          <option value="label">By label</option>
          <option value="sprint">By sprint</option>
        </Select>
        <span className="text-xs text-muted">{tasks.data?.total ?? 0} tasks</span>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>Prev</Button>
          <span className="text-xs text-muted">Page {page}</span>
          <Button variant="ghost" size="sm" disabled={!tasks.data?.hasMore} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="grid grid-cols-[90px_1fr_130px_120px_110px_100px_90px] items-center gap-2 border-b border-border bg-surface-2/50 px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
          <span>Key</span>
          <span>Title</span>
          <span>Status</span>
          <span>Assignee</span>
          <span>Priority</span>
          <span>Due</span>
          <span>Updated</span>
        </div>
        {groups.map((group) => (
          <div key={group.key}>
            {group.label ? (
              <div className="border-b border-border bg-surface-2/30 px-3 py-1 text-[11px] font-semibold text-muted">
                {group.label} · {group.items.length}
              </div>
            ) : null}
            {group.items.map((task) => (
              <Link
                key={task.id}
                to={`/org/${orgId}/projects/${projectId}/tasks/${task.id}`}
                className="grid grid-cols-[90px_1fr_130px_120px_110px_100px_90px] items-center gap-2 border-b border-border px-3 py-1.5 text-sm last:border-0 hover:bg-surface-2/50"
              >
                <span className="text-[11px] text-muted">{task.key}</span>
                <span className="truncate">{task.title}</span>
                <span className="flex items-center gap-1.5 truncate text-xs text-muted">
                  {task.status ? <><StatusDot color={task.status.color} />{task.status.name}</> : '—'}
                </span>
                <span className="flex items-center gap-1.5 truncate text-xs">
                  {task.assignee ? <><Avatar name={task.assignee.name} url={task.assignee.avatarUrl} size={16} /><span className="truncate">{task.assignee.name}</span></> : <span className="text-muted">Unassigned</span>}
                </span>
                <span className="flex items-center gap-1 text-xs"><PriorityIcon priority={task.priority} /><span className="text-muted">{PRIORITY_META[task.priority]?.label}</span></span>
                <span className={cn('text-xs', isOverdue(task.dueDate) && !task.completedAt ? 'text-red-400' : 'text-muted')}>{task.dueDate ? formatDate(task.dueDate) : '—'}</span>
                <span className="text-[11px] text-muted">{relativeTime(task.updatedAt)}</span>
              </Link>
            ))}
          </div>
        ))}
        {tasks.data?.items.length === 0 ? <EmptyState title="No tasks match the filters" /> : null}
      </div>
    </div>
  );
}

function QuickCreate({
  open,
  onClose,
  projectId,
  orgId,
  statuses,
  members,
  defaultStatusId }: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  orgId: string;
  statuses: TaskStatus[];
  members: Array<{ userId: string; user: UserRef }>;
  defaultStatusId: string | null;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ title: '', description: '', statusId: '', priority: 'NONE', assigneeId: '', estimate: '' });

  useEffect(() => {
    if (open) {
      setForm({
        title: '',
        description: '',
        statusId: defaultStatusId ?? statuses.find((status) => status.name === 'Todo')?.id ?? statuses[0]?.id ?? '',
        priority: 'NONE',
        assigneeId: '',
        estimate: '' });
    }
  }, [open, defaultStatusId, statuses]);

  const create = useMutation({
    mutationFn: () =>
      api(`/projects/${projectId}/tasks`, {
        method: 'POST',
        body: {
          title: form.title,
          description: form.description || undefined,
          statusId: form.statusId || undefined,
          priority: form.priority,
          assigneeId: form.assigneeId || undefined,
          estimate: form.estimate ? Number(form.estimate) : undefined } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      toast.push('Task created', 'success');
      onClose();
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  return (
    <Modal open={open} onClose={onClose} title="New task">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Title">
          <Input autoFocus required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="What needs to be done?" />
        </Field>
        <Field label="Description (Markdown)">
          <textarea className="input min-h-[70px]" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Status">
            <Select value={form.statusId} onChange={(event) => setForm({ ...form, statusId: event.target.value })}>
              {statuses.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}>
              {Object.entries(PRIORITY_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
            </Select>
          </Field>
          <Field label="Assignee">
            <Select value={form.assigneeId} onChange={(event) => setForm({ ...form, assigneeId: event.target.value })}>
              <option value="">Unassigned</option>
              {members.map((member) => <option key={member.userId} value={member.userId}>{member.user.name}</option>)}
            </Select>
          </Field>
          <Field label="Estimate (points)">
            <Input type="number" min={0} max={1000} value={form.estimate} onChange={(event) => setForm({ ...form, estimate: event.target.value })} />
          </Field>
        </div>
        {create.error ? <p className="mb-2 text-xs text-red-400">{(create.error as Error).message}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={create.isPending || !form.title}>Create task</Button>
        </div>
      </form>
    </Modal>
  );
}
