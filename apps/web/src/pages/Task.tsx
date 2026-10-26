import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Eye, Link2, Paperclip, Pencil, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, downloadUrl, tokenStore } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queries, Comment, Task, TaskStatus, UserRef } from '../lib/queries';
import { useProjectRealtime } from '../lib/realtime';
import { Avatar, Button, EmptyState, Field, Input, Modal, Select, Spinner, StatusDot, cn, useToast } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { ACTIVITY_LABELS, formatDate, isOverdue, PRIORITY_META, relativeTime } from '../lib/format';

export function TaskPage() {
  const { orgId, projectId, taskId } = useParams<{ orgId: string; projectId: string; taskId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();

  useProjectRealtime(projectId);

  const task = useQuery({ queryKey: ['task', taskId], queryFn: () => queries.task(taskId!), enabled: Boolean(taskId) });
  const statuses = useQuery({ queryKey: ['statuses', projectId], queryFn: () => queries.statuses(projectId!), enabled: Boolean(projectId) });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => queries.members(orgId!), enabled: Boolean(orgId) });
  const labels = useQuery({ queryKey: ['labels', orgId], queryFn: () => queries.labels(orgId!), enabled: Boolean(orgId) });
  const sprints = useQuery({ queryKey: ['sprints', projectId], queryFn: () => queries.sprints(projectId!), enabled: Boolean(projectId) });
  const comments = useQuery({ queryKey: ['comments', taskId], queryFn: () => queries.comments(taskId!), enabled: Boolean(taskId) });
  const activities = useQuery({ queryKey: ['activities', taskId], queryFn: () => queries.activities(taskId!), enabled: Boolean(taskId) });
  const subtasks = useQuery({ queryKey: ['subtasks', taskId], queryFn: () => queries.subtasks(taskId!), enabled: Boolean(taskId) });

  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(true);

  useEffect(() => {
    if (task.data) {
      setTitleDraft(null);
      setDescriptionDraft(null);
    }
  }, [task.data?.version]);

  const patch = useMutation({
    mutationFn: (changes: Record<string, unknown>) =>
      api<Task>(`/tasks/${taskId}`, { method: 'PATCH', body: { ...changes, version: task.data!.version } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['activities', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['board', projectId] });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        toast.push('Someone changed this task. Reloading the latest version.', 'error');
        void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
        return;
      }
      toast.push((error as Error).message, 'error');
    } });

  const remove = useMutation({
    mutationFn: () => api(`/tasks/${taskId}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.push('Task deleted', 'success');
      navigate(`/org/${orgId}/projects/${projectId}`);
    } });

  if (task.isLoading || !task.data) return <Spinner />;
  if (task.error) return <EmptyState title="Task not found" description={(task.error as Error).message} />;

  const current = task.data;
  const status = statuses.data?.find((item) => item.id === current.statusId);

  return (
    <div className="mx-auto max-w-6xl p-4">
      <div className="mb-3 flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/org/${orgId}/projects/${projectId}`)}>
          <ArrowLeft size={14} /> Board
        </Button>
        <span className="text-xs text-muted">{current.key}</span>
        {current.parent ? (
          <span className="text-xs text-muted">
            in <button className="text-accent hover:underline" onClick={() => navigate(`/org/${orgId}/projects/${projectId}/tasks/${current.parent!.id}`)}>{current.parent.key}</button>
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await (current.watching ? api(`/tasks/${taskId}/watch`, { method: 'DELETE' }) : api(`/tasks/${taskId}/watch`, { method: 'POST' }));
              void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
            }}
          >
            {current.watching ? 'Watching (unsubscribe)' : 'Watch task'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => { if (confirm('Delete this task permanently?')) remove.mutate(); }}>
            <Trash2 size={14} className="text-red-400" />
          </Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_290px]">
        <div className="min-w-0 space-y-4">
          <div>
            <input
              className="w-full bg-transparent text-xl font-semibold outline-none focus:ring-1 focus:ring-accent rounded px-1 py-0.5"
              value={titleDraft ?? current.title}
              onChange={(event) => setTitleDraft(event.target.value)}
              onBlur={() => {
                if (titleDraft && titleDraft.trim() && titleDraft !== current.title) patch.mutate({ title: titleDraft.trim() });
                else setTitleDraft(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                if (event.key === 'Escape') setTitleDraft(null);
              }}
            />
          </div>

          <div className="card p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">Description</span>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setPreview((value) => !value)}>
                  {preview ? <><Pencil size={12} /> Edit</> : <><Eye size={12} /> Preview</>}
                </Button>
              </div>
            </div>
            {preview ? (
              descriptionDraft === null ? (
                current.description ? (
                  <div onClick={() => setDescriptionDraft(current.description ?? '')}>
                    <Markdown>{current.description}</Markdown>
                  </div>
                ) : (
                  <button className="text-xs text-muted hover:text-fg" onClick={() => setDescriptionDraft('')}>Add a description…</button>
                )
              ) : (
                <DescriptionEditor
                  value={descriptionDraft}
                  onChange={setDescriptionDraft}
                  onCancel={() => setDescriptionDraft(null)}
                  onSave={() => {
                    patch.mutate({ description: descriptionDraft });
                    setDescriptionDraft(null);
                  }}
                />
              )
            ) : (
              <DescriptionEditor
                value={descriptionDraft ?? current.description ?? ''}
                onChange={setDescriptionDraft}
                onCancel={() => { setDescriptionDraft(null); setPreview(true); }}
                onSave={() => {
                  patch.mutate({ description: descriptionDraft });
                  setDescriptionDraft(null);
                  setPreview(true);
                }}
              />
            )}
          </div>

          <Subtasks task={current} projectId={projectId!} orgId={orgId!} items={subtasks.data ?? []} />
          <Attachments task={current} />
          <Links task={current} statuses={statuses.data ?? []} />
          <CommentSection
            taskId={taskId!}
            projectId={projectId!}
            comments={comments.data?.items ?? []}
            members={members.data?.items ?? []}
            currentUser={user}
          />
          <ActivityFeed items={activities.data?.items ?? []} />
        </div>

        <aside className="space-y-3">
          <div className="card p-3">
            <PropertiesPanel
              task={current}
              statuses={statuses.data ?? []}
              members={members.data?.items ?? []}
              labels={labels.data ?? []}
              sprints={sprints.data ?? []}
              onChange={(changes) => patch.mutate(changes)}
            />
          </div>
          <div className="card p-3 text-[11px] text-muted">
            <p>Created {formatDate(current.createdAt)} by {current.author?.name ?? 'unknown'}</p>
            <p className="mt-1">Updated {relativeTime(current.updatedAt)}</p>
            <p className="mt-1">Version {current.version} · {current.subTaskCount} subtasks</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function DescriptionEditor({ value, onChange, onSave, onCancel }: { value: string; onChange: (value: string) => void; onSave: () => void; onCancel: () => void }) {
  return (
    <div>
      <textarea
        autoFocus
        className="input min-h-[140px] font-mono text-[13px]"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Markdown is supported: **bold**, - lists, `code`, tables…"
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" onClick={onSave}>Save</Button>
      </div>
    </div>
  );
}

function PropertiesPanel({
  task,
  statuses,
  members,
  labels,
  sprints,
  onChange }: {
  task: Task;
  statuses: TaskStatus[];
  members: Array<{ userId: string; user: UserRef }>;
  labels: Array<{ id: string; name: string; color: string }>;
  sprints: Array<{ id: string; name: string; status: string }>;
  onChange: (changes: Record<string, unknown>) => void;
}) {
  return (
    <div className="space-y-2 text-xs">
      <div>
        <span className="label">Status</span>
        <Select value={task.statusId} onChange={(event) => onChange({ statusId: event.target.value })}>
          {statuses.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}
        </Select>
      </div>
      <div>
        <span className="label">Assignee</span>
        <Select value={task.assigneeId ?? ''} onChange={(event) => onChange({ assigneeId: event.target.value || null })}>
          <option value="">Unassigned</option>
          {members.map((member) => <option key={member.userId} value={member.userId}>{member.user.name}</option>)}
        </Select>
      </div>
      <div>
        <span className="label">Priority</span>
        <Select value={task.priority} onChange={(event) => onChange({ priority: event.target.value })}>
          {Object.entries(PRIORITY_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
        </Select>
      </div>
      <div>
        <span className="label">Due date</span>
        <Input type="date" value={task.dueDate?.slice(0, 10) ?? ''} onChange={(event) => onChange({ dueDate: event.target.value ? `${event.target.value}T12:00:00.000Z` : null })} />
      </div>
      <div>
        <span className="label">Estimate (points)</span>
        <Input type="number" min={0} max={1000} value={task.estimate ?? ''} onChange={(event) => onChange({ estimate: event.target.value ? Number(event.target.value) : null })} />
      </div>
      <div>
        <span className="label">Sprint</span>
        <Select value={task.sprintId ?? ''} onChange={(event) => onChange({ sprintId: event.target.value || null })}>
          <option value="">Backlog</option>
          {sprints.filter((sprint) => sprint.status !== 'COMPLETED').map((sprint) => (
            <option key={sprint.id} value={sprint.id}>{sprint.name}{sprint.status === 'ACTIVE' ? ' (active)' : ''}</option>
          ))}
        </Select>
      </div>
      <div>
        <span className="label">Labels</span>
        <div className="flex flex-wrap gap-1">
          {labels.map((label) => {
            const active = task.labels.some((item) => item.id === label.id);
            return (
              <button
                key={label.id}
                onClick={() =>
                  onChange({
                    labelIds: active ? task.labels.filter((item) => item.id !== label.id).map((item) => item.id) : [...task.labels.map((item) => item.id), label.id] })
                }
                className={cn('rounded-md border px-1.5 py-0.5 text-[11px] transition-opacity', active ? 'border-transparent' : 'border-border text-muted opacity-60 hover:opacity-100')}
                style={active ? { background: `${label.color}22`, color: label.color } : undefined}
              >
                {label.name}
              </button>
            );
          })}
          {labels.length === 0 ? <span className="text-[11px] text-muted">No labels in this organization</span> : null}
        </div>
      </div>
      {task.dueDate && isOverdue(task.dueDate) && !task.completedAt ? <p className="text-[11px] text-red-400">This task is overdue</p> : null}
    </div>
  );
}

function Subtasks({ task, projectId, orgId, items }: { task: Task; projectId: string; orgId: string; items: Task[] }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const toast = useToast();

  const create = useMutation({
    mutationFn: () => api(`/projects/${projectId}/tasks`, { method: 'POST', body: { title, parentId: task.id } }),
    onSuccess: () => {
      setTitle('');
      void queryClient.invalidateQueries({ queryKey: ['subtasks', task.id] });
      void queryClient.invalidateQueries({ queryKey: ['task', task.id] });
      toast.push('Subtask created', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  return (
    <div className="card p-4">
      <p className="mb-2 text-xs font-semibold text-muted">Subtasks {items.length ? `(${items.filter((item) => item.completedAt).length}/${items.length} done)` : ''}</p>
      <div className="space-y-1">
        {items.map((item) => (
          <button key={item.id} onClick={() => navigate(`/org/${orgId}/projects/${projectId}/tasks/${item.id}`)} className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-surface-2">
            <StatusDot color={item.status?.color ?? '#888'} />
            <span className="text-[11px] text-muted">{item.key}</span>
            <span className={cn('truncate', item.completedAt && 'text-muted line-through')}>{item.title}</span>
          </button>
        ))}
      </div>
      <form
        className="mt-2 flex gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) create.mutate();
        }}
      >
        <Input placeholder="Add subtask and press Enter" value={title} onChange={(event) => setTitle(event.target.value)} />
        <Button type="submit" size="sm" disabled={!title.trim()}>Add</Button>
      </form>
    </div>
  );
}

function Attachments({ task }: { task: Task }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return api(`/tasks/${task.id}/attachments`, { method: 'POST', rawBody: body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['task', task.id] });
      toast.push('File uploaded', 'success');
      if (inputRef.current) inputRef.current.value = '';
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const download = async (id: string, filename: string) => {
    const response = await fetch(downloadUrl(`/tasks/${task.id}/attachments/${id}`), {
      headers: { Authorization: `Bearer ${tokenStore.get()}` } });
    if (!response.ok) {
      toast.push('Download failed', 'error');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1 text-xs font-semibold text-muted"><Paperclip size={12} /> Attachments</p>
        <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()} disabled={upload.isPending}>
          <Upload size={12} /> {upload.isPending ? 'Uploading…' : 'Upload'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) upload.mutate(file);
          }}
        />
      </div>
      {task.attachments?.length ? (
        <ul className="space-y-1">
          {task.attachments.map((attachment) => (
            <li key={attachment.id} className="flex items-center gap-2 text-xs">
              <button className="truncate text-accent hover:underline" onClick={() => void download(attachment.id, attachment.filename)}>
                {attachment.filename}
              </button>
              <span className="text-muted">{Math.round(attachment.size / 1024)} KB</span>
              <button
                className="ml-auto text-muted hover:text-red-400"
                onClick={async () => {
                  await api(`/tasks/${task.id}/attachments/${attachment.id}`, { method: 'DELETE' });
                  void queryClient.invalidateQueries({ queryKey: ['task', task.id] });
                }}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted">Drop files up to 25 MB. Images, PDF, text, office and zip only.</p>
      )}
    </div>
  );
}

function Links({ task, statuses }: { task: Task; statuses: TaskStatus[] }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [type, setType] = useState('BLOCKS');

  const add = useMutation({
    mutationFn: () => api(`/tasks/${task.id}/links`, { method: 'POST', body: { targetTaskId: target.trim(), type } }),
    onSuccess: () => {
      setOpen(false);
      setTarget('');
      void queryClient.invalidateQueries({ queryKey: ['task', task.id] });
      toast.push('Link added', 'success');
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1 text-xs font-semibold text-muted"><Link2 size={12} /> Relations</p>
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>Add</Button>
      </div>
      {task.links?.length ? (
        <ul className="space-y-1 text-xs">
          {task.links.map((link) => (
            <li key={`${link.id}-${link.direction}`} className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-[10px] uppercase text-muted">{link.type.replace('_', ' ').toLowerCase()}</span>
              <span className="text-muted">{link.task.key}</span>
              <span className="truncate">{link.task.title}</span>
              <button
                className="ml-auto text-muted hover:text-red-400"
                onClick={async () => {
                  await api(`/tasks/${task.id}/links/${link.id}`, { method: 'DELETE' }).catch(() => undefined);
                  void queryClient.invalidateQueries({ queryKey: ['task', task.id] });
                }}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-muted">No relations. Link tasks that block or duplicate each other.</p>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Link a task">
        <Field label="Task ID" hint="Paste the task id (from the URL) or use the search page to copy one.">
          <Input value={target} onChange={(event) => setTarget(event.target.value)} placeholder="uuid of the target task" />
        </Field>
        <Field label="Relation">
          <Select value={type} onChange={(event) => setType(event.target.value)}>
            <option value="BLOCKS">blocks</option>
            <option value="BLOCKED_BY">is blocked by</option>
            <option value="RELATES_TO">relates to</option>
            <option value="DUPLICATES">duplicates</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={() => add.mutate()} disabled={!target.trim()}>Add link</Button>
        </div>
      </Modal>
    </div>
  );
}

function CommentSection({
  taskId,
  projectId,
  comments,
  members,
  currentUser }: {
  taskId: string;
  projectId: string;
  comments: Comment[];
  members: Array<{ userId: string; user: UserRef }>;
  currentUser: { id: string; name: string } | null;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string; version: number } | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const suggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const query = mentionQuery.toLowerCase();
    return members
      .filter((member) => member.user.name.toLowerCase().includes(query) || member.user.email.toLowerCase().includes(query))
      .slice(0, 5);
  }, [mentionQuery, members]);

  const create = useMutation({
    mutationFn: () => api(`/tasks/${taskId}/comments`, { method: 'POST', body: { body } }),
    onSuccess: () => {
      setBody('');
      void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['activities', taskId] });
      void queryClient.invalidateQueries({ queryKey: ['task', taskId] });
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const update = useMutation({
    mutationFn: (input: { id: string; body: string; version: number }) =>
      api(`/tasks/${taskId}/comments/${input.id}`, { method: 'PATCH', body: { body: input.body, version: input.version } }),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['comments', taskId] });
    },
    onError: (error) => toast.push((error as Error).message, 'error') });

  const remove = useMutation({
    mutationFn: (id: string) => api(`/tasks/${taskId}/comments/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['comments', taskId] }) });

  const handleChange = (value: string) => {
    setBody(value);
    const match = /@([a-zA-Z0-9._-]*)$/.exec(value);
    setMentionQuery(match ? match[1] : null);
  };

  const insertMention = (member: UserRef) => {
    const handle = member.email.split('@')[0];
    setBody((current) => current.replace(/@([a-zA-Z0-9._-]*)$/, `@${handle} `));
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  return (
    <div className="card p-4">
      <p className="mb-3 text-xs font-semibold text-muted">Comments ({comments.length})</p>
      <div className="space-y-3">
        {comments.map((comment) => (
          <div key={comment.id} className="flex gap-2">
            <Avatar name={comment.author?.name ?? '?'} url={comment.author?.avatarUrl} size={26} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium">{comment.author?.name}</span>
                <span className="text-[10px] text-muted">{relativeTime(comment.createdAt)}</span>
                {comment.editedAt ? <span className="text-[10px] text-muted">(edited)</span> : null}
                <div className="ml-auto flex gap-1">
                  {comment.authorId === currentUser?.id ? (
                    <button className="text-muted hover:text-fg" onClick={() => setEditing({ id: comment.id, body: comment.body, version: comment.version })}>
                      <Pencil size={11} />
                    </button>
                  ) : null}
                  {comment.authorId === currentUser?.id ? (
                    <button className="text-muted hover:text-red-400" onClick={() => { if (confirm('Delete comment?')) remove.mutate(comment.id); }}>
                      <Trash2 size={11} />
                    </button>
                  ) : null}
                </div>
              </div>
              {editing?.id === comment.id ? (
                <div className="mt-1">
                  <textarea className="input min-h-[70px]" value={editing.body} onChange={(event) => setEditing({ ...editing, body: event.target.value })} />
                  <div className="mt-1 flex justify-end gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                    <Button size="sm" onClick={() => update.mutate(editing)}>Save</Button>
                  </div>
                </div>
              ) : (
                <Markdown className="mt-1">{comment.body}</Markdown>
              )}
            </div>
          </div>
        ))}
        {comments.length === 0 ? <p className="text-[11px] text-muted">No comments yet. Mention a teammate with @name.</p> : null}
      </div>

      <div className="relative mt-3">
        <textarea
          ref={textareaRef}
          className="input min-h-[70px]"
          placeholder="Write a comment. Markdown supported, @mention teammates."
          value={body}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && body.trim()) create.mutate();
          }}
        />
        {suggestions.length ? (
          <div className="absolute bottom-16 left-2 z-10 w-64 overflow-hidden rounded-lg border border-border bg-surface shadow-xl">
            {suggestions.map((member) => (
              <button key={member.userId} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs hover:bg-surface-2" onClick={() => insertMention(member.user)}>
                <Avatar name={member.user.name} url={member.user.avatarUrl} size={18} />
                {member.user.name}
                <span className="ml-auto text-[10px] text-muted">@{member.user.email.split('@')[0]}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="mt-1 flex items-center justify-between">
          <span className="text-[10px] text-muted">Ctrl/⌘ + Enter to send</span>
          <Button size="sm" onClick={() => create.mutate()} disabled={!body.trim() || create.isPending}>Comment</Button>
        </div>
      </div>
    </div>
  );
}

function ActivityFeed({ items }: { items: Array<{ id: string; type: string; actor?: { id: string; name: string } | null; oldValue: string | null; newValue: string | null; createdAt: string }> }) {
  return (
    <div className="card p-4">
      <p className="mb-2 text-xs font-semibold text-muted">History</p>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2 text-[11px] text-muted">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-border" />
            <span>
              <span className="text-fg">{item.actor?.name ?? 'System'}</span> {ACTIVITY_LABELS[item.type] ?? item.type.toLowerCase()}
              {item.oldValue || item.newValue ? (
                <span className="ml-1">
                  {item.oldValue ? <span className="line-through">{item.oldValue}</span> : null}
                  {item.oldValue && item.newValue ? ' → ' : ''}
                  {item.newValue ? <span className="text-fg">{item.newValue}</span> : null}
                </span>
              ) : null}
              <span className="ml-1 text-[10px] opacity-70">· {relativeTime(item.createdAt)}</span>
            </span>
          </li>
        ))}
        {items.length === 0 ? <li className="text-[11px] text-muted">No history yet</li> : null}
      </ul>
    </div>
  );
}
