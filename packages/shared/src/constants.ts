export const TASK_PRIORITIES = ['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const STATUS_CATEGORIES = ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELED'] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

export const TASK_LINK_TYPES = ['BLOCKS', 'BLOCKED_BY', 'RELATES_TO', 'DUPLICATES'] as const;
export type TaskLinkType = (typeof TASK_LINK_TYPES)[number];

export const SPRINT_STATUSES = ['PLANNED', 'ACTIVE', 'COMPLETED'] as const;
export type SprintStatus = (typeof SPRINT_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  'TASK_ASSIGNED',
  'TASK_UPDATED',
  'COMMENT_MENTION',
  'COMMENT_ON_WATCHED',
  'SPRINT_STARTED',
  'SPRINT_COMPLETED',
  'INVITATION',
  'ROLE_CHANGED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const WEBHOOK_EVENTS = [
  'task.created',
  'task.updated',
  'task.deleted',
  'comment.created',
  'comment.updated',
  'comment.deleted',
  'sprint.started',
  'sprint.completed',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIME = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/msword',
  'application/vnd.ms-excel',
] as const;

export const DEFAULT_STATUSES = [
  { name: 'Backlog', color: '#94a3b8', category: 'TODO' as StatusCategory, position: 0 },
  { name: 'Todo', color: '#60a5fa', category: 'TODO' as StatusCategory, position: 1 },
  { name: 'In Progress', color: '#f59e0b', category: 'IN_PROGRESS' as StatusCategory, position: 2 },
  { name: 'In Review', color: '#a78bfa', category: 'IN_PROGRESS' as StatusCategory, position: 3 },
  { name: 'Done', color: '#22c55e', category: 'DONE' as StatusCategory, position: 4 },
  { name: 'Canceled', color: '#ef4444', category: 'CANCELED' as StatusCategory, position: 5 },
];
