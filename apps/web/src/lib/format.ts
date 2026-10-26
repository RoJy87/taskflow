export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  const diff = date.getTime() - Date.now();
  const abs = Math.abs(diff);
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (abs < 60_000) return 'just now';
  if (abs < 3_600_000) return formatter.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return formatter.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 604_800_000) return formatter.format(Math.round(diff / 86_400_000), 'day');
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function isOverdue(iso: string | null | undefined): boolean {
  if (!iso) return false;
  return new Date(iso).getTime() < Date.now();
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export const PRIORITY_META: Record<string, { label: string; color: string; icon: string }> = {
  NONE: { label: 'No priority', color: 'text-muted', icon: '—' },
  LOW: { label: 'Low', color: 'text-sky-400', icon: '▂' },
  MEDIUM: { label: 'Medium', color: 'text-amber-400', icon: '▄' },
  HIGH: { label: 'High', color: 'text-orange-400', icon: '▆' },
  URGENT: { label: 'Urgent', color: 'text-red-400', icon: '█' },
};

export const ACTIVITY_LABELS: Record<string, string> = {
  CREATED: 'created the task',
  UPDATED: 'updated the task',
  STATUS_CHANGED: 'changed status',
  ASSIGNED: 'changed assignee',
  PRIORITY_CHANGED: 'changed priority',
  DUE_DATE_CHANGED: 'changed due date',
  ESTIMATE_CHANGED: 'changed estimate',
  TITLE_CHANGED: 'renamed the task',
  DESCRIPTION_CHANGED: 'updated the description',
  PARENT_CHANGED: 'changed parent task',
  SPRINT_CHANGED: 'changed sprint',
  LABEL_ADDED: 'added labels',
  LABEL_REMOVED: 'removed labels',
  LINK_ADDED: 'linked a task',
  LINK_REMOVED: 'removed a link',
  ATTACHMENT_ADDED: 'attached a file',
  ATTACHMENT_REMOVED: 'removed an attachment',
  COMMENT_ADDED: 'commented',
  COMMENT_EDITED: 'edited a comment',
  COMMENT_DELETED: 'deleted a comment',
  MOVED: 'moved the task',
  ARCHIVED: 'archived the task',
};

export function avatarColor(seed: string): string {
  const colors = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#ec4899', '#14b8a6'];
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = (hash * 31 + seed.charCodeAt(index)) % 9973;
  return colors[hash % colors.length];
}
