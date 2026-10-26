import type { OrgRole, Permission } from './permissions';
import type { NotificationType, SprintStatus, StatusCategory, TaskLinkType, TaskPriority } from './constants';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  timezone: string;
  locale: string;
  createdAt: string;
}

export interface OrgMemberDto {
  id: string;
  userId: string;
  role: OrgRole;
  createdAt: string;
  user: Pick<UserDto, 'id' | 'name' | 'email' | 'avatarUrl'>;
}

export interface OrganizationDto {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  permissions: Permission[];
  createdAt: string;
}

export interface ProjectDto {
  id: string;
  orgId: string;
  name: string;
  key: string;
  description: string | null;
  color: string;
  icon: string | null;
  isArchived: boolean;
  taskCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StatusDto {
  id: string;
  projectId: string;
  name: string;
  color: string;
  category: StatusCategory;
  position: number;
  isDefault: boolean;
}

export interface LabelDto {
  id: string;
  orgId: string;
  name: string;
  color: string;
}

export interface TaskDto {
  id: string;
  key: string;
  projectId: string;
  number: number;
  title: string;
  description: string | null;
  statusId: string;
  status?: StatusDto;
  priority: TaskPriority;
  assigneeId: string | null;
  assignee?: Pick<UserDto, 'id' | 'name' | 'email' | 'avatarUrl'> | null;
  authorId: string;
  author?: Pick<UserDto, 'id' | 'name' | 'email' | 'avatarUrl'>;
  parentId: string | null;
  sprintId: string | null;
  dueDate: string | null;
  estimate: number | null;
  rank: string;
  version: number;
  labels?: LabelDto[];
  subTaskCount?: number;
  commentCount?: number;
  completedAt: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommentDto {
  id: string;
  taskId: string;
  authorId: string;
  author?: Pick<UserDto, 'id' | 'name' | 'email' | 'avatarUrl'>;
  body: string;
  version: number;
  editedAt: string | null;
  deletedAt: string | null;
  attachments?: AttachmentDto[];
  createdAt: string;
  updatedAt: string;
}

export interface AttachmentDto {
  id: string;
  taskId: string;
  commentId: string | null;
  filename: string;
  mimeType: string;
  size: number;
  checksum: string;
  createdAt: string;
  url: string;
}

export interface TaskLinkDto {
  id: string;
  type: TaskLinkType;
  task: Pick<TaskDto, 'id' | 'key' | 'title' | 'statusId'>;
}

export interface ActivityDto {
  id: string;
  taskId: string;
  actorId: string | null;
  actor?: Pick<UserDto, 'id' | 'name' | 'avatarUrl'> | null;
  type: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
}

export interface SprintDto {
  id: string;
  projectId: string;
  name: string;
  goal: string | null;
  status: SprintStatus;
  startDate: string | null;
  endDate: string | null;
  startedAt: string | null;
  completedAt: string | null;
  taskCount?: number;
  doneCount?: number;
  createdAt: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  orgId: string | null;
  projectId: string | null;
  taskId: string | null;
  actorId: string | null;
  meta: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface SavedFilterDto {
  id: string;
  userId: string;
  orgId: string;
  projectId: string | null;
  name: string;
  query: string;
  view: string;
  sort: string | null;
  groupBy: string | null;
  isShared: boolean;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface CursorPaginated<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
    timestamp: string;
  };
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: UserDto;
}

export interface SearchResultDto {
  tasks: Array<Pick<TaskDto, 'id' | 'key' | 'title' | 'statusId' | 'priority' | 'assigneeId'> & { headline: string }>;
  comments: Array<{
    id: string;
    taskId: string;
    taskKey: string;
    authorId: string;
    headline: string;
    createdAt: string;
  }>;
  total: number;
  page: number;
  pageSize: number;
}
