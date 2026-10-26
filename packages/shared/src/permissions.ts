/**
 * Матрица прав — единственный источник истины для сервера.
 * UI использует её же, но только чтобы скрывать элементы; проверка всегда на API.
 */
export type OrgRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

export const PERMISSIONS = [
  'org:read',
  'org:update',
  'org:delete',
  'org:transfer',
  'member:invite',
  'member:remove',
  'member:update_role',
  'member:read',
  'project:create',
  'project:update',
  'project:delete',
  'project:archive',
  'label:manage',
  'status:manage',
  'task:create',
  'task:update',
  'task:delete',
  'task:assign',
  'attachment:upload',
  'attachment:delete',
  'comment:create',
  'comment:update_own',
  'comment:delete_own',
  'sprint:manage',
  'filter:create',
  'filter:share',
  'webhook:manage',
  'apikey:manage',
  'report:read',
  'export:read',
  'import:write',
  'audit:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<OrgRole, Permission[]> = {
  OWNER: [...PERMISSIONS],
  ADMIN: PERMISSIONS.filter((p) => p !== 'org:delete' && p !== 'org:transfer') as Permission[],
  MEMBER: [
    'org:read',
    'member:read',
    'task:create',
    'task:update',
    'task:delete',
    'task:assign',
    'attachment:upload',
    'attachment:delete',
    'comment:create',
    'comment:update_own',
    'comment:delete_own',
    'sprint:manage',
    'label:manage',
    'filter:create',
    'report:read',
    'export:read',
    'apikey:manage',
  ],
  VIEWER: ['org:read', 'member:read', 'report:read', 'apikey:manage'],
};

export function can(role: OrgRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function permissionsFor(role: OrgRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** Роли, которые можно назначать при приглашении (owner — только через передачу). */
export const ASSIGNABLE_ROLES: OrgRole[] = ['ADMIN', 'MEMBER', 'VIEWER'];

export const ROLE_RANK: Record<OrgRole, number> = {
  OWNER: 4,
  ADMIN: 3,
  MEMBER: 2,
  VIEWER: 1,
};
