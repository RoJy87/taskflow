/**
 * Нагрузочная проверка: 10 000 задач в одном проекте.
 *
 * Создаёт отдельную организацию/проект, наполняет БД, логинится по HTTP и
 * замеряет p50/p95 по ключевым эндпоинтам. Результат пишется в
 * docs/load-test-results.json и печатается таблицей.
 *
 * Запуск: pnpm --filter @taskflow/api exec tsx scripts/load-test.ts [--tasks 10000] [--iterations 25]
 */
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const prisma = new PrismaClient();
const API = process.env.LOAD_API_URL ?? 'http://127.0.0.1:3000/api/v1';

function arg(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) ? value : fallback;
}

const TASKS = arg('tasks', 10_000);
const ITERATIONS = arg('iterations', 25);

interface Sample {
  name: string;
  path: string;
  times: number[];
  bytes: number;
}

async function login(): Promise<string> {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@taskflow.dev', password: 'OwnerPass123' }),
  });
  if (!response.ok) throw new Error(`login failed: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { accessToken: string }).accessToken;
}

async function call(token: string, path: string): Promise<{ ms: number; bytes: number }> {
  const started = performance.now();
  const response = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });
  const body = await response.text();
  const ms = performance.now() - started;
  if (!response.ok) throw new Error(`${path} -> ${response.status}: ${body.slice(0, 200)}`);
  return { ms, bytes: body.length };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

async function main(): Promise<void> {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: 'owner@taskflow.dev' } });

  console.log(`Preparing ${TASKS} tasks...`);
  await prisma.organization.deleteMany({ where: { slug: 'load-test' } });
  const org = await prisma.organization.create({ data: { name: 'Load Test', slug: 'load-test', createdById: owner.id } });
  await prisma.orgMember.create({ data: { orgId: org.id, userId: owner.id, role: 'OWNER' } });

  const token = await login();
  const projectResponse = await fetch(`${API}/organizations/${org.id}/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: 'Load Project', key: 'LOAD' }),
  });
  if (!projectResponse.ok) throw new Error(`project: ${projectResponse.status} ${await projectResponse.text()}`);
  const project = (await projectResponse.json()) as { id: string };

  const statuses = await prisma.status.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } });
  const members = await prisma.orgMember.findMany({ where: { orgId: org.id }, select: { userId: true } });

  const labels = await Promise.all(
    ['bug', 'feature', 'design', 'backend', 'perf'].map((name) =>
      prisma.label.create({ data: { orgId: org.id, name, color: '#6366f1' } }),
    ),
  );

  const words = [
    'board', 'sprint', 'webhook', 'search', 'permission', 'migration', 'realtime', 'comment',
    'attachment', 'notification', 'workflow', 'kanban', 'burndown', 'velocity', 'backlog',
  ];

  const startedBulk = performance.now();
  const CHUNK = 500;
  for (let offset = 0; offset < TASKS; offset += CHUNK) {
    const rows = Array.from({ length: Math.min(CHUNK, TASKS - offset) }, (_, index) => {
      const number = offset + index + 1;
      const status = statuses[number % statuses.length];
      return {
        projectId: project.id,
        number,
        title: `${words[number % words.length]} task ${number}: ${words[(number * 7) % words.length]} ${words[(number * 3) % words.length]}`,
        description: `Generated load-test description for task ${number}. Mentions ${words[number % words.length]} and ${words[(number + 5) % words.length]}.`,
        statusId: status.id,
        priority: (['NONE', 'LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const)[number % 5],
        assigneeId: members[number % members.length].userId,
        authorId: owner.id,
        estimate: number % 9,
        rank: `a${String(number).padStart(9, '0')}`,
        completedAt: status.category === 'DONE' ? new Date(Date.now() - (number % 30) * 86_400_000) : null,
        createdAt: new Date(Date.now() - (number % 60) * 86_400_000),
      };
    });
    await prisma.task.createMany({ data: rows });
    if ((offset / CHUNK) % 5 === 0) process.stdout.write(`.${Math.round(((offset + CHUNK) / TASKS) * 100)}% `);
  }
  await prisma.projectCounter.update({ where: { projectId: project.id }, data: { lastNumber: TASKS } });

  // метки на часть задач (без этого фильтр по метке ничего не проверяет)
  await prisma.$executeRawUnsafe(`
    INSERT INTO task_labels ("taskId", "labelId")
    SELECT t.id, l.id FROM tasks t
    JOIN labels l ON l."orgId" = '${org.id}'
    WHERE t."projectId" = '${project.id}' AND (t.number % 5) = (CASE l.name WHEN 'bug' THEN 0 WHEN 'feature' THEN 1 WHEN 'design' THEN 2 WHEN 'backend' THEN 3 ELSE 4 END)
    ON CONFLICT DO NOTHING
  `);

  console.log(`\nBulk insert: ${Math.round(performance.now() - startedBulk)} ms`);
  const total = await prisma.task.count({ where: { projectId: project.id } });
  console.log(`Tasks in project: ${total}`);

  const endpoints: Array<{ name: string; path: string }> = [
    { name: 'list first page (50)', path: `/projects/${project.id}/tasks?page=1&pageSize=50` },
    { name: 'list page 100 (50)', path: `/projects/${project.id}/tasks?page=100&pageSize=50` },
    { name: 'list filtered (priority+assignee)', path: `/projects/${project.id}/tasks?priority=HIGH&assigneeId=me&pageSize=50` },
    { name: 'board (all columns, cap 3000)', path: `/projects/${project.id}/board` },
    { name: 'search FTS', path: `/organizations/${org.id}/search?q=${encodeURIComponent('status:open webhook sprint')}` },
    { name: 'report by status', path: `/organizations/${org.id}/reports/tasks-by-status?projectId=${project.id}` },
    { name: 'reports cycle time', path: `/organizations/${org.id}/reports/cycle-time?projectId=${project.id}` },
    { name: 'dashboard summary', path: `/organizations/${org.id}/reports/summary?projectId=${project.id}` },
  ];

  const samples: Sample[] = [];
  for (const endpoint of endpoints) {
    // прогрев
    for (let i = 0; i < 3; i += 1) await call(token, endpoint.path);
    const times: number[] = [];
    let bytes = 0;
    for (let i = 0; i < ITERATIONS; i += 1) {
      const result = await call(token, endpoint.path);
      times.push(result.ms);
      bytes = result.bytes;
    }
    samples.push({ name: endpoint.name, path: endpoint.path, times, bytes });
  }

  console.log('\nEndpoint                                p50      p95      max      payload');
  console.log('─'.repeat(88));
  for (const sample of samples) {
    console.log(
      `${sample.name.padEnd(38)} ${String(percentile(sample.times, 50)).padStart(7)}ms ${String(percentile(sample.times, 95)).padStart(7)}ms ${String(Math.round(Math.max(...sample.times))).padStart(7)}ms ${String(Math.round(sample.bytes / 1024)).padStart(8)}KB`,
    );
  }

  const output = {
    generatedAt: new Date().toISOString(),
    tasks: total,
    iterations: ITERATIONS,
    node: process.version,
    endpoints: samples.map((sample) => ({
      name: sample.name,
      path: sample.path,
      p50Ms: percentile(sample.times, 50),
      p95Ms: percentile(sample.times, 95),
      maxMs: Math.round(Math.max(...sample.times)),
      payloadKb: Math.round(sample.bytes / 1024),
    })),
  };
  mkdirSync(join(process.cwd(), '../../docs'), { recursive: true });
  writeFileSync(join(process.cwd(), '../../docs/load-test-results.json'), JSON.stringify(output, null, 2));
  console.log('\nSaved docs/load-test-results.json');

  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
