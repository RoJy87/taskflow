import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { queries, Project } from '../lib/queries';
import { Button, EmptyState, Field, Input, Modal, Spinner, useToast } from '../components/ui';
import { relativeTime } from '../lib/format';

export function ProjectsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const { organizations } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const org = organizations.find((item) => item.id === orgId);
  const canCreate = org?.role === 'OWNER' || org?.role === 'ADMIN';

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', key: '', description: '' });

  const projects = useQuery({ queryKey: ['projects', orgId], queryFn: () => queries.projects(orgId!), enabled: Boolean(orgId) });

  const nameTooShort = form.name.trim().length < 2;
  const keyInvalid = form.key.length > 0 && !/^[A-Z][A-Z0-9]{1,5}$/.test(form.key);

  const create = useMutation({
    mutationFn: () =>
      api<Project>(`/organizations/${orgId}/projects`, {
        method: 'POST',
        body: { name: form.name, key: form.key || undefined, description: form.description || undefined },
      }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: ['projects', orgId] });
      setOpen(false);
      setForm({ name: '', key: '', description: '' });
      toast.push('Project created', 'success');
      navigate(`/org/${orgId}/projects/${project.id}`);
    },
  });

  if (projects.isLoading) return <Spinner />;

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="mb-5 flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">Projects</h1>
          <p className="text-xs text-muted">{projects.data?.total ?? 0} project(s) in {org?.name}</p>
        </div>
        {canCreate ? (
          <Button onClick={() => setOpen(true)} disabled={!canCreate} title={canCreate ? '' : 'Only admins can create projects'}>
            New project
          </Button>
        ) : null}
      </div>

      {projects.data?.items.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No projects yet"
            description="Projects hold tasks, sprints and boards. Create your first one to get started."
            action={canCreate ? <Button variant="secondary" onClick={() => setOpen(true)}>Create project</Button> : undefined}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.data?.items.map((project) => (
            <button
              key={project.id}
              onClick={() => navigate(`/org/${orgId}/projects/${project.id}`)}
              className="card p-4 text-left transition-colors hover:border-accent/50"
            >
              <div className="mb-2 flex items-center gap-2">
                <span className="grid h-7 w-7 place-items-center rounded-md text-[11px] font-bold text-white" style={{ background: project.color }}>
                  {project.key.slice(0, 2)}
                </span>
                <span className="font-medium">{project.name}</span>
              </div>
              <p className="line-clamp-2 min-h-[2rem] text-xs text-muted">{project.description || 'No description'}</p>
              <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
                <span>{project.taskCount ?? 0} tasks</span>
                <span>{relativeTime(project.updatedAt)}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="New project">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Name" hint={nameTooShort ? 'At least 2 characters' : undefined}>
            <Input
              required
              minLength={2}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Website"
            />
          </Field>
          <Field
            label="Key"
            hint={
              keyInvalid
                ? 'Key must be 2–6 latin letters/digits and start with a letter (e.g. WEB, TF2)'
                : 'Used for task numbers: WEB-1, WEB-2… Leave empty to generate automatically.'
            }
          >
            <Input
              value={form.key}
              onChange={(event) =>
                // Кириллица и прочие символы в ключ не попадают — иначе сервер вернёт 400
                setForm({ ...form, key: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) })
              }
              placeholder="WEB"
              maxLength={6}
              className={keyInvalid ? 'border-red-500/60' : undefined}
            />
          </Field>
          <Field label="Description">
            <Input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What is this project about?" />
          </Field>
          {create.error ? <p className="mb-3 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-400">{(create.error as Error).message}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={create.isPending || nameTooShort || keyInvalid}>Create</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
