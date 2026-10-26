import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { queries } from '../lib/queries';
import { Button, EmptyState, Modal, Spinner, Tabs, cn } from '../components/ui';
import { relativeTime } from '../lib/format';

export function NotificationsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [prefsOpen, setPrefsOpen] = useState(false);

  const notifications = useQuery({
    queryKey: ['notifications', tab],
    queryFn: () => queries.notifications(tab === 'unread'),
  });
  const prefs = useQuery({ queryKey: ['notification-prefs'], queryFn: queries.notificationPrefs, enabled: prefsOpen });

  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['unread-count'] });
    },
  });

  const markAll = useMutation({
    mutationFn: () => api('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      void queryClient.invalidateQueries({ queryKey: ['unread-count'] });
    },
  });

  const savePrefs = useMutation({
    mutationFn: (preferences: Array<{ type: string; inApp: boolean; email: boolean }>) =>
      api('/notifications/preferences', { method: 'PUT', body: { preferences } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notification-prefs'] }),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">Notifications</h1>
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: 'all', label: 'All' },
            { value: 'unread', label: 'Unread' },
          ]}
        />
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => setPrefsOpen(true)}>Preferences</Button>
          <Button variant="secondary" size="sm" onClick={() => markAll.mutate()}>Mark all read</Button>
        </div>
      </div>

      {notifications.isLoading ? <Spinner /> : null}
      {notifications.data?.items.length === 0 ? (
        <div className="card"><EmptyState title="Nothing here" description="Mentions, assignments and watched task updates show up in this list." /></div>
      ) : (
        <div className="card divide-y divide-border">
          {notifications.data?.items.map((notification) => (
            <div key={notification.id} className={cn('flex items-start gap-3 px-3 py-2.5', !notification.readAt && 'bg-accent/5')}>
              <span className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', notification.readAt ? 'bg-border' : 'bg-accent')} />
              <div className="min-w-0 flex-1">
                <p className="text-sm">{notification.title}</p>
                {notification.body ? <p className="line-clamp-2 text-xs text-muted">{notification.body}</p> : null}
                <p className="mt-0.5 text-[10px] text-muted">{relativeTime(notification.createdAt)} · {notification.type.replace(/_/g, ' ').toLowerCase()}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {notification.taskId && notification.projectId ? (
                  <Link to={`/org/${orgId}/projects/${notification.projectId}/tasks/${notification.taskId}`} className="btn-ghost px-1.5 py-0.5 text-[11px]">
                    Open
                  </Link>
                ) : null}
                {!notification.readAt ? (
                  <button className="text-[11px] text-muted hover:text-fg" onClick={() => markRead.mutate(notification.id)}>Mark read</button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={prefsOpen} onClose={() => setPrefsOpen(false)} title="Notification preferences">
        <p className="mb-3 text-xs text-muted">Choose which events reach you in the app and by email.</p>
        {prefs.isLoading ? <Spinner /> : (
          <div className="space-y-1">
            {prefs.data?.map((preference) => (
              <div key={preference.type} className="flex items-center gap-2 border-b border-border py-1.5 text-xs last:border-0">
                <span className="flex-1">{preference.type.replace(/_/g, ' ').toLowerCase()}</span>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={preference.inApp}
                    onChange={(event) =>
                      savePrefs.mutate(
                        prefs.data!.map((item) => (item.type === preference.type ? { ...item, inApp: event.target.checked } : item)),
                      )
                    }
                  />
                  in-app
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={preference.email}
                    onChange={(event) =>
                      savePrefs.mutate(
                        prefs.data!.map((item) => (item.type === preference.type ? { ...item, email: event.target.checked } : item)),
                      )
                    }
                  />
                  email
                </label>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
