/**
 * Seed демо-данных: 4 пользователя с разными ролями, организация Acme,
 * проект TF с настройками workflow, метки, спринты, задачи, комментарии.
 *
 * Запуск: pnpm --filter @taskflow/api prisma:seed
 *
 * Безопасен при параллельных запусках и рестартах:
 *  - берёт advisory lock в PostgreSQL (два контейнера не пересеются);
 *  - пользователей создаёт через upsert (существующих не трогает);
 *  - если организация acme уже есть — выходит, ничего не удаляя.
 *    Пересоздать демо-данные: SEED_FORCE=true.
 */
import { PrismaClient, TaskPriority } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { generateKeyBetween } from 'fractional-indexing';

const prisma = new PrismaClient();
const LOCK_KEY = 927_421;

const STATUSES = [
  { name: 'Backlog', color: '#94a3b8', category: 'TODO', position: 0 },
  { name: 'Todo', color: '#60a5fa', category: 'TODO', position: 1, isDefault: true },
  { name: 'In Progress', color: '#f59e0b', category: 'IN_PROGRESS', position: 2 },
  { name: 'In Review', color: '#a78bfa', category: 'IN_PROGRESS', position: 3 },
  { name: 'Done', color: '#22c55e', category: 'DONE', position: 4 },
  { name: 'Canceled', color: '#ef4444', category: 'CANCELED', position: 5 },
] as const;

const TASK_TITLES = [
  'Set up design tokens and typography scale',
  'Build responsive navigation shell',
  'Implement email/password authentication',
  'Add OAuth provider placeholders',
  'Design empty states for board view',
  'Create project settings page',
  'Fix flaky drag-and-drop on Safari',
  'Add keyboard shortcuts overlay',
  'Optimize board rendering for large projects',
  'Write integration tests for task permissions',
  'Add CSV import with dry-run mode',
  'Implement webhook signature verification',
  'Build burndown chart component',
  'Add notification preferences screen',
  'Support markdown tables in comments',
  'Fix avatar upload memory leak',
  'Add rate limiting to auth endpoints',
  'Document public REST API',
  'Create onboarding checklist',
  'Add search query language parser',
  'Improve error messages for validation',
  'Add task templates',
  'Implement watcher subscriptions',
  'Add sprint velocity report',
  'Polish dark theme contrast',
  'Handle timezone in due dates',
  'Add bulk task actions',
  'Cache project permissions in Redis',
  'Add audit log for admin actions',
  'Fix pagination on comments list',
  'Support custom project icons',
  'Add mention autocomplete in editor',
  'Migrate legacy attachments',
  'Add webhook retry backoff',
  'Create demo seed data',
  'Reduce N+1 in task list query',
  'Add optimistic locking tests',
  'Expose OpenAPI spec in CI',
  'Add project archive flow',
  'Write deployment runbook',
];

async function main(): Promise<void> {
  await prisma.$executeRaw`SELECT pg_advisory_lock(${LOCK_KEY})`;
  try {
    await seed();
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${LOCK_KEY})`;
  }
}

async function seed(): Promise<void> {
  const password = (value: string) => bcrypt.hash(value, 12);

  const existing = await prisma.organization.findUnique({ where: { slug: 'acme' }, select: { id: true } });
  if (existing && process.env.SEED_FORCE !== 'true') {
    console.log('Demo organization "acme" already exists — skipping seed (SEED_FORCE=true to recreate).');
    return;
  }
  if (existing && process.env.SEED_FORCE === 'true') {
    console.log('SEED_FORCE=true — removing previous demo organization...');
    await prisma.organization.deleteMany({ where: { slug: 'acme' } });
  }

  console.log('Creating users (upsert)...');
  const users: Array<{ email: string; name: string; password: string }> = [
    { email: 'owner@taskflow.dev', name: 'Olivia Owner', password: 'OwnerPass123' },
    { email: 'admin@taskflow.dev', name: 'Adam Admin', password: 'AdminPass123' },
    { email: 'member@taskflow.dev', name: 'Mia Member', password: 'MemberPass123' },
    { email: 'viewer@taskflow.dev', name: 'Victor Viewer', password: 'ViewerPass123' },
  ];
  const created = [];
  for (const user of users) {
    created.push(
      await prisma.user.upsert({
        where: { email: user.email },
        update: {}, // существующего пользователя не трогаем (пароль/имя сохраняются)
        create: { email: user.email, name: user.name, passwordHash: await password(user.password) },
      }),
    );
  }
  const [owner, admin, member, viewer] = created;

  console.log('Creating organization...');
  const org = await prisma.organization.create({
    data: { name: 'Acme Inc', slug: 'acme', createdById: owner.id },
  });
  for (const [user, role] of [
    [owner, 'OWNER'],
    [admin, 'ADMIN'],
    [member, 'MEMBER'],
    [viewer, 'VIEWER'],
  ] as const) {
    await prisma.orgMember.upsert({
      where: { orgId_userId: { orgId: org.id, userId: user.id } },
      update: { role },
      create: { orgId: org.id, userId: user.id, role },
    });
  }

  console.log('Creating project...');
  const project = await prisma.project.create({
    data: {
      orgId: org.id,
      name: 'Website',
      key: 'TF',
      description: 'Customer-facing website and design system',
      color: '#6366f1',
      createdById: owner.id,
      workflow: { blockedTransitions: [], requireSubtasksDone: true },
    },
  });
  await prisma.projectCounter.create({ data: { projectId: project.id, lastNumber: 0 } });

  const statuses = [];
  for (const status of STATUSES) {
    statuses.push(
      await prisma.status.create({
        data: {
          projectId: project.id,
          name: status.name,
          color: status.color,
          category: status.category,
          position: status.position,
          isDefault: 'isDefault' in status ? Boolean(status.isDefault) : false,
        },
      }),
    );
  }
  const byName = new Map(statuses.map((s) => [s.name, s]));

  console.log('Creating labels...');
  const labels = await Promise.all(
    [
      { name: 'bug', color: '#ef4444' },
      { name: 'feature', color: '#22c55e' },
      { name: 'design', color: '#a855f7' },
      { name: 'backend', color: '#0ea5e9' },
      { name: 'tech-debt', color: '#f97316' },
    ].map((label) => prisma.label.create({ data: { orgId: org.id, ...label } })),
  );

  console.log('Creating sprints...');
  const now = new Date();
  const pastSprint = await prisma.sprint.create({
    data: {
      projectId: project.id,
      name: 'Sprint 1',
      goal: 'Ship the project shell',
      status: 'COMPLETED',
      startDate: new Date(now.getTime() - 28 * 86_400_000),
      endDate: new Date(now.getTime() - 14 * 86_400_000),
      startedAt: new Date(now.getTime() - 28 * 86_400_000),
      completedAt: new Date(now.getTime() - 14 * 86_400_000),
      createdById: owner.id,
    },
  });
  const activeSprint = await prisma.sprint.create({
    data: {
      projectId: project.id,
      name: 'Sprint 2',
      goal: 'Task board, sprints and search',
      status: 'ACTIVE',
      startDate: new Date(now.getTime() - 5 * 86_400_000),
      endDate: new Date(now.getTime() + 9 * 86_400_000),
      startedAt: new Date(now.getTime() - 5 * 86_400_000),
      createdById: owner.id,
    },
  });

  console.log('Creating tasks...');
  const rankByStatus = new Map<string, string | null>();
  const createdTasks = [];
  for (let index = 0; index < TASK_TITLES.length; index += 1) {
    const status =
      index % 7 === 0 ? byName.get('Done')! :
      index % 7 === 1 ? byName.get('In Progress')! :
      index % 7 === 2 ? byName.get('In Review')! :
      index % 7 === 3 ? byName.get('Backlog')! :
      byName.get('Todo')!;
    const assignee = [owner, admin, member, null][index % 4];
    const priority = (['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'NONE'] as TaskPriority[])[index % 5];
    const lastRank = rankByStatus.get(status.id) ?? null;
    const rank = generateKeyBetween(lastRank, null);
    rankByStatus.set(status.id, rank);

    const number = index + 1;
    const createdAt = new Date(now.getTime() - (TASK_TITLES.length - index) * 12 * 3600_000);
    const task = await prisma.task.create({
      data: {
        projectId: project.id,
        number,
        title: TASK_TITLES[index],
        description:
          index % 3 === 0
            ? `## Context\n\n${TASK_TITLES[index]}. This is demo content with **markdown** formatting.\n\n- [ ] design review\n- [ ] implementation\n- [ ] tests`
            : `Short description for "${TASK_TITLES[index]}".`,
        statusId: status.id,
        priority,
        assigneeId: assignee?.id ?? null,
        authorId: index % 2 === 0 ? owner.id : admin.id,
        sprintId: index % 5 < 3 ? activeSprint.id : index % 11 === 0 ? pastSprint.id : null,
        estimate: [1, 2, 3, 5, 8][index % 5],
        rank,
        dueDate: index % 4 === 0 ? new Date(now.getTime() + (index - 20) * 86_400_000) : null,
        completedAt: status.category === 'DONE' ? new Date(now.getTime() - (index % 10) * 86_400_000) : null,
        createdAt,
        labels: { createMany: { data: [{ labelId: labels[index % labels.length].id }] } },
      },
    });
    createdTasks.push(task);

    await prisma.taskActivity.create({
      data: { taskId: task.id, actorId: task.authorId, type: 'CREATED', newValue: task.title, createdAt },
    });
    const watchers = new Set<string>([task.authorId]);
    if (assignee) watchers.add(assignee.id);
    await prisma.taskWatcher.createMany({
      data: [...watchers].map((userId) => ({ taskId: task.id, userId })),
      skipDuplicates: true,
    });
  }
  await prisma.projectCounter.update({ where: { projectId: project.id }, data: { lastNumber: TASK_TITLES.length } });

  // Подзадачи для двух задач
  for (const [parentIndex, titles] of [
    [2, ['Design login screen', 'Add password strength meter']],
    [8, ['Profile with 5000 tasks', 'Measure render time']],
  ] as Array<[number, string[]]>) {
    let lastRank: string | null = null;
    for (const title of titles) {
      const number = await prisma.projectCounter.update({
        where: { projectId: project.id },
        data: { lastNumber: { increment: 1 } },
        select: { lastNumber: true },
      });
      lastRank = generateKeyBetween(lastRank, null);
      await prisma.task.create({
        data: {
          projectId: project.id,
          number: number.lastNumber,
          title,
          statusId: byName.get('Todo')!.id,
          parentId: createdTasks[parentIndex].id,
          authorId: owner.id,
          assigneeId: member.id,
          rank: lastRank,
          estimate: 2,
        },
      });
    }
  }

  console.log('Creating comments...');
  const taskForComments = createdTasks[4];
  await prisma.comment.create({
    data: {
      taskId: taskForComments.id,
      authorId: admin.id,
      body: 'Looks good overall. @mia.member can you check the spacing on mobile?',
    },
  });
  await prisma.comment.create({
    data: {
      taskId: taskForComments.id,
      authorId: member.id,
      body: 'Checked — fixed in the latest push. Screenshots in the attachment.',
    },
  });

  console.log('Creating saved filters...');
  await prisma.savedFilter.create({
    data: {
      orgId: org.id,
      userId: owner.id,
      projectId: project.id,
      name: 'My urgent work',
      query: 'assignee:me priority:high,urgent -status:done',
      view: 'list',
      sort: 'dueDate:asc',
      isShared: true,
    },
  });

  await prisma.orgAuditLog.create({
    data: { orgId: org.id, actorId: owner.id, action: 'organization.created' },
  });

  console.log('\nSeed complete.');
  console.log(`  Organization: Acme Inc (slug: acme)`);
  console.log(`  Project: ${project.name} (${project.key}) with ${TASK_TITLES.length + 4} tasks`);
  console.log('  Users:');
  console.log('    owner@taskflow.dev  / OwnerPass123  (OWNER)');
  console.log('    admin@taskflow.dev  / AdminPass123  (ADMIN)');
  console.log('    member@taskflow.dev / MemberPass123 (MEMBER)');
  console.log('    viewer@taskflow.dev / ViewerPass123 (VIEWER)');
}

main()
  .catch((error) => {
    console.error('[seed] failed:', error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
