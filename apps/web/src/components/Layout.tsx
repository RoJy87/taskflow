import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronDown, LayoutDashboard, LogOut, Moon, Search, Settings, Sun, User, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { queries } from '../lib/queries';
import { Avatar, cn } from './ui';
import { WorkspaceRoutes } from '../routes';

export function Layout() {
  const { orgId } = useParams<{ orgId: string }>();
  const { organizations, user, logout } = useAuth();
  const navigate = useNavigate();
  const [dark, setDark] = useState(() => localStorage.getItem('tf-theme') !== 'light');
  const [menuOpen, setMenuOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const org = organizations.find((item) => item.id === orgId);

  const projects = useQuery({
    queryKey: ['projects', orgId],
    queryFn: () => queries.projects(orgId!),
    enabled: Boolean(orgId),
  });

  const unread = useQuery({
    queryKey: ['unread-count'],
    queryFn: queries.unreadCount,
    refetchInterval: 60_000,
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('tf-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="flex w-60 shrink-0 flex-col border-r border-border bg-surface">
        <div className="flex items-center gap-2 border-b border-border px-3 py-3">
          <div className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-xs font-bold text-white">TF</div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{org?.name ?? 'Taskflow'}</p>
            <p className="text-[11px] text-muted">{org?.role.toLowerCase() ?? ''}</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-2">
          <NavLink
            to={`/org/${orgId}`}
            end
            className={({ isActive }) =>
              cn('mb-0.5 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', isActive ? 'bg-surface-2 font-medium' : 'text-muted hover:bg-surface-2 hover:text-fg')
            }
          >
            <LayoutDashboard size={15} /> Projects
          </NavLink>
          <NavLink
            to={`/org/${orgId}/reports`}
            className={({ isActive }) =>
              cn('mb-0.5 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', isActive ? 'bg-surface-2 font-medium' : 'text-muted hover:bg-surface-2 hover:text-fg')
            }
          >
            <Users size={15} /> Reports
          </NavLink>
          <NavLink
            to={`/org/${orgId}/settings`}
            className={({ isActive }) =>
              cn('mb-0.5 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm', isActive ? 'bg-surface-2 font-medium' : 'text-muted hover:bg-surface-2 hover:text-fg')
            }
          >
            <Settings size={15} /> Settings
          </NavLink>

          <div className="mb-1 mt-4 flex items-center justify-between px-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Projects</p>
          </div>
          {projects.data?.items.map((project) => (
            <NavLink
              key={project.id}
              to={`/org/${orgId}/projects/${project.id}`}
              className={({ isActive }) =>
                cn(
                  'mb-0.5 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                  isActive ? 'bg-surface-2 font-medium' : 'text-muted hover:bg-surface-2 hover:text-fg',
                )
              }
            >
              <span className="h-2 w-2 rounded-sm" style={{ background: project.color }} />
              <span className="truncate">{project.name}</span>
              <span className="ml-auto text-[10px] text-muted">{project.key}</span>
            </NavLink>
          ))}
          {projects.data?.items.length === 0 ? <p className="px-2 py-1 text-[11px] text-muted">No projects yet</p> : null}
        </nav>

        <div className="relative border-t border-border p-2">
          <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-2" onClick={() => setMenuOpen((open) => !open)}>
            <Avatar name={user?.name ?? '?'} url={user?.avatarUrl} size={22} />
            <span className="min-w-0 flex-1 truncate text-left text-xs">{user?.name}</span>
            <ChevronDown size={14} className="text-muted" />
          </button>
          {menuOpen ? (
            <div className="absolute bottom-14 left-2 right-2 card animate-fade z-40 p-1 text-sm shadow-xl">
              <Link to={`/org/${orgId}/profile`} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2" onClick={() => setMenuOpen(false)}>
                <User size={14} /> Profile & security
              </Link>
              <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-2" onClick={() => setDark((value) => !value)}>
                {dark ? <Sun size={14} /> : <Moon size={14} />} {dark ? 'Light theme' : 'Dark theme'}
              </button>
              <button
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-red-400 hover:bg-surface-2"
                onClick={async () => {
                  await logout();
                  navigate('/login');
                }}
              >
                <LogOut size={14} /> Sign out
              </button>
            </div>
          ) : null}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
          <form
            className="relative w-full max-w-md"
            onSubmit={(event) => {
              event.preventDefault();
              const value = searchRef.current?.value.trim();
              if (value) navigate(`/org/${orgId}/search?q=${encodeURIComponent(value)}`);
            }}
          >
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              placeholder="Search or filter: status:open assignee:me   (⌘K)"
              className="input h-8 pl-8 text-xs"
              defaultValue={new URLSearchParams(window.location.search).get('q') ?? ''}
            />
          </form>
          <div className="ml-auto flex items-center gap-1">
            <Link to={`/org/${orgId}/notifications`} className="btn-ghost relative p-1.5" aria-label="Notifications">
              <Bell size={16} />
              {(unread.data?.count ?? 0) > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {unread.data!.count > 9 ? '9+' : unread.data!.count}
                </span>
              ) : null}
            </Link>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <WorkspaceRoutes />
        </main>
      </div>
    </div>
  );
}
