import { api } from './api';

export interface TaskStatus {
  id: string;
  name: string;
  color: string;
  category: 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELED';
  position: number;
}

export interface UserRef {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  orgId?: string;
}

export interface Task {
  id: string;
  key: string;
  projectId: string;
  number: number;
  title: string;
  description: string | null;
  statusId: string;
  status?: TaskStatus;
  priority: string;
  assigneeId: string | null;
  assignee?: UserRef | null;
  authorId: string;
  author?: UserRef;
  parentId: string | null;
  parent?: { id: string; key: string; title: string } | null;
  sprintId: string | null;
  sprint?: { id: string; name: string; status: string } | null;
  dueDate: string | null;
  estimate: number | null;
  rank: string;
  version: number;
  labels: Label[];
  commentCount: number;
  subTaskCount: number;
  completedAt: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  watching?: boolean;
  watchers?: string[];
  links?: Array<{ id: string; type: string; direction: 'in' | 'out'; task: { id: string; key: string; title: string; statusId: string } }>;
  attachments?: Array<{ id: string; filename: string; mimeType: string; size: number; createdAt: string; url: string }>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface Project {
  id: string;
  orgId: string;
  name: string;
  key: string;
  description: string | null;
  color: string;
  icon: string | null;
  isArchived: boolean;
  taskCount?: number;
  workflow?: { blockedTransitions: Array<{ from: string; to: string }>; requireSubtasksDone: boolean };
  createdAt: string;
  updatedAt: string;
}

export interface Sprint {
  id: string;
  projectId: string;
  name: string;
  goal: string | null;
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED';
  startDate: string | null;
  endDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  taskCount?: number;
  doneCount?: number;
  createdAt: string;
}

export interface Comment {
  id: string;
  taskId: string;
  authorId: string;
  author?: UserRef;
  body: string;
  version: number;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  mentions?: string[];
}

export interface Activity {
  id: string;
  type: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
  actor?: { id: string; name: string; avatarUrl: string | null } | null;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  orgId: string | null;
  projectId: string | null;
  taskId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface Member {
  id: string;
  userId: string;
  role: 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';
  user: UserRef;
  createdAt: string;
}

export const queries = {
  me: () => api<unknown>('/users/me'),
  organizations: () => api<Array<{ id: string; name: string; slug: string; role: string }>>('/users/me/organizations'),
  projects: (orgId: string) => api<Paginated<Project>>(`/organizations/${orgId}/projects`, { params: { pageSize: 100 } }),
  project: (projectId: string) => api<Project>(`/projects/${projectId}`),
  statuses: (projectId: string) => api<TaskStatus[]>(`/projects/${projectId}/statuses`),
  board: (projectId: string, params: Record<string, string | undefined> = {}) =>
    api<{ statuses: TaskStatus[]; columns: Array<{ statusId: string; tasks: Task[] }>; total: number }>(
      `/projects/${projectId}/board`,
      { params },
    ),
  tasks: (projectId: string, params: Record<string, string | number | undefined> = {}) =>
    api<Paginated<Task> & { groupBy: string | null }>(`/projects/${projectId}/tasks`, { params }),
  task: (taskId: string) => api<Task>(`/tasks/${taskId}`),
  comments: (taskId: string) => api<Paginated<Comment>>(`/tasks/${taskId}/comments`, { params: { pageSize: 100 } }),
  activities: (taskId: string) => api<Paginated<Activity>>(`/tasks/${taskId}/activities`, { params: { pageSize: 50 } }),
  subtasks: (taskId: string) => api<Task[]>(`/tasks/${taskId}/subtasks`),
  sprints: (projectId: string) => api<Sprint[]>(`/projects/${projectId}/sprints`),
  sprint: (sprintId: string) => api<Sprint>(`/sprints/${sprintId}`),
  burndown: (sprintId: string) =>
    api<{ totalPoints: number; taskCount: number; days: Array<{ date: string; remaining: number; ideal: number }> }>(
      `/sprints/${sprintId}/burndown`,
    ),
  velocity: (projectId: string) =>
    api<{ sprints: Array<{ sprintId: string; name: string; points: number; tasks: number }>; averagePoints: number }>(
      `/projects/${projectId}/velocity`,
    ),
  backlog: (projectId: string, page = 1) =>
    api<{ items: Array<{ id: string; number: number; title: string; status: TaskStatus; priority: string; estimate: number | null; assignee: UserRef | null; labels: Label[]; updatedAt: string }>; total: number; hasMore: boolean }>(
      `/projects/${projectId}/backlog`,
      { params: { page, pageSize: 100 } },
    ),
  notifications: (unreadOnly = false) =>
    api<Paginated<Notification>>('/notifications', { params: { pageSize: 30, unreadOnly: unreadOnly ? 'true' : undefined } }),
  unreadCount: () => api<{ count: number }>('/notifications/unread-count'),
  notificationPrefs: () => api<Array<{ type: string; inApp: boolean; email: boolean }>>('/notifications/preferences'),
  members: (orgId: string) => api<Paginated<Member>>(`/organizations/${orgId}/members`, { params: { pageSize: 100 } }),
  invitations: (orgId: string) =>
    api<Paginated<{ id: string; email: string | null; role: string; link: string | null; expiresAt: string }>>(
      `/organizations/${orgId}/invitations`,
    ),
  labels: (orgId: string) => api<Array<Label & { taskCount?: number }>>(`/organizations/${orgId}/labels`),
  filters: (projectId: string) => api<Array<{ id: string; name: string; query: string; view: string; sort: string | null; groupBy: string | null; isShared: boolean }>>(`/projects/${projectId}/filters`),
  reports: {
    summary: (orgId: string, projectId?: string) =>
      api<{ total: number; open: number; done: number; overdue: number; unassigned: number; completedPoints: number }>(
        `/organizations/${orgId}/reports/summary`,
        { params: { projectId } },
      ),
    byStatus: (orgId: string, projectId?: string) =>
      api<Array<{ name: string; color: string; category: string; count: number; points: number }>>(
        `/organizations/${orgId}/reports/tasks-by-status`,
        { params: { projectId } },
      ),
    byAssignee: (orgId: string, projectId?: string) =>
      api<Array<{ userId: string | null; name: string; total: number; done: number; points: number; completionRate: number }>>(
        `/organizations/${orgId}/reports/tasks-by-assignee`,
        { params: { projectId } },
      ),
    cycleTime: (orgId: string, projectId?: string) =>
      api<{ completedTasks: number; averageDays: number | null; medianDays: number | null; p90Days: number | null }>(
        `/organizations/${orgId}/reports/cycle-time`,
        { params: { projectId } },
      ),
    throughput: (orgId: string, projectId?: string) =>
      api<Array<{ week: string; completed: number; created: number }>>(
        `/organizations/${orgId}/reports/throughput`,
        { params: { projectId } },
      ),
  },
  webhooks: (orgId: string) =>
    api<Array<{ id: string; url: string; events: string[]; isActive: boolean; description: string | null; deliveryCount: number }>>(
      `/organizations/${orgId}/webhooks`,
    ),
  tokens: () =>
    api<Array<{ id: string; name: string; prefix: string; scopes: string[]; lastUsedAt: string | null; createdAt: string }>>('/tokens'),
};
