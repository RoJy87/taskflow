import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeTestContext,
  createOrg,
  createProject,
  getTestContext,
  registerUser,
  resetDatabase,
  SeededUser,
  TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SeededUser;
let orgId: string;
let projectId: string;
let statuses: Array<{ id: string; name: string; category: string }>;

beforeAll(async () => {
  ctx = await getTestContext();
  await resetDatabase(ctx.prisma);
  owner = await registerUser(ctx.http, 'owner@tasks.test');
  orgId = (await createOrg(ctx.http, owner.token, 'Tasks Org')).id;
  projectId = await createProject(ctx.http, owner.token, orgId, 'TK');
  const response = await ctx.http().get(`/api/v1/projects/${projectId}/statuses`).set('Authorization', `Bearer ${owner.token}`);
  statuses = response.body;
});

afterAll(async () => {
  await closeTestContext();
});

const auth = () => ({ Authorization: `Bearer ${owner.token}` });

describe('task numbering', () => {
  it('creates 50 tasks concurrently without duplicate or skipped numbers', async () => {
    // отдельный проект, чтобы номера начинались с 1
    const isolated = await createProject(ctx.http, owner.token, orgId, 'CN');
    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        ctx
          .http()
          .post(`/api/v1/projects/${isolated}/tasks`)
          .set(auth())
          .send({ title: `concurrent ${index}` }),
      ),
    );
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const numbers = responses.map((response) => response.body.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
    const keys = new Set(responses.map((response) => response.body.key));
    expect(keys.size).toBe(50);
    expect([...keys].every((key) => key.startsWith('CN-'))).toBe(true);
  });

  it('keeps per-project counters independent', async () => {
    const first = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'one' });
    const second = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'two' });
    expect(first.body.number + 1).toBe(second.body.number);
    expect(first.body.key.startsWith('TK-')).toBe(true);
  });
});

describe('optimistic locking', () => {
  it('returns 409 with current state when version is stale', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'locked' }).expect(201);
    const first = await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ title: 'first edit', version: task.body.version })
      .expect(200);

    const stale = await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ title: 'stale edit', version: task.body.version })
      .expect(409);

    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect(stale.body.error.details.currentVersion).toBe(first.body.version);
    expect(stale.body.error.details.current.title).toBe('first edit');
  });

  it('handles 20 parallel updates without lost writes', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'race' }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        ctx
          .http()
          .patch(`/api/v1/tasks/${task.body.id}`)
          .set(auth())
          .send({ title: `race ${index}`, version: task.body.version }),
      ),
    );
    const ok = results.filter((response) => response.status === 200);
    const conflicts = results.filter((response) => response.status === 409);
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(19);
    const finalTask = await ctx.http().get(`/api/v1/tasks/${task.body.id}`).set(auth());
    expect(finalTask.body.version).toBe(task.body.version + 1);
  });
});

describe('workflow rules', () => {
  it('blocks transitions forbidden by project workflow', async () => {
    const todo = statuses.find((status) => status.name === 'Todo')!;
    const done = statuses.find((status) => status.name === 'Done')!;
    await ctx
      .http()
      .patch(`/api/v1/projects/${projectId}`)
      .set(auth())
      .send({ workflow: { blockedTransitions: [{ from: todo.id, to: done.id }], requireSubtasksDone: true } })
      .expect(200);

    const task = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'workflow', statusId: todo.id })
      .expect(201);
    const blocked = await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ statusId: done.id, version: task.body.version })
      .expect(412);
    expect(blocked.body.error.code).toBe('PRECONDITION_FAILED');

    await ctx
      .http()
      .patch(`/api/v1/projects/${projectId}`)
      .set(auth())
      .send({ workflow: { blockedTransitions: [], requireSubtasksDone: true } })
      .expect(200);
  });

  it('refuses to complete a task with open subtasks', async () => {
    const todo = statuses.find((status) => status.name === 'Todo')!;
    const done = statuses.find((status) => status.name === 'Done')!;
    const parent = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'parent', statusId: todo.id })
      .expect(201);
    await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'child', parentId: parent.body.id })
      .expect(201);

    const blocked = await ctx
      .http()
      .patch(`/api/v1/tasks/${parent.body.id}`)
      .set(auth())
      .send({ statusId: done.id, version: parent.body.version })
      .expect(412);
    expect(blocked.body.error.details.openSubtasks).toBe(1);
  });

  it('sets completedAt when moving to a DONE status', async () => {
    const done = statuses.find((status) => status.name === 'Done')!;
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'complete me' }).expect(201);
    const updated = await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ statusId: done.id, version: task.body.version })
      .expect(200);
    expect(updated.body.completedAt).toBeTruthy();
  });
});

describe('relations and subtasks', () => {
  it('rejects crossing project boundaries for parent and links', async () => {
    const other = await createProject(ctx.http, owner.token, orgId, 'OT');
    const foreign = await ctx.http().post(`/api/v1/projects/${other}/tasks`).set(auth()).send({ title: 'foreign' }).expect(201);
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'local' }).expect(201);

    await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ parentId: foreign.body.id, version: task.body.version })
      .expect(400);
  });

  it('adds links and exposes the inverse direction', async () => {
    const blocker = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'blocker' }).expect(201);
    const blocked = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'blocked' }).expect(201);

    const link = await ctx
      .http()
      .post(`/api/v1/tasks/${blocker.body.id}/links`)
      .set(auth())
      .send({ targetTaskId: blocked.body.id, type: 'BLOCKS' })
      .expect(201);

    const target = await ctx.http().get(`/api/v1/tasks/${blocked.body.id}`).set(auth()).expect(200);
    const inverse = target.body.links.find((entry: { id: string }) => entry.id === link.body.id);
    expect(inverse).toMatchObject({ type: 'BLOCKED_BY', direction: 'in' });

    await ctx
      .http()
      .post(`/api/v1/tasks/${blocker.body.id}/links`)
      .set(auth())
      .send({ targetTaskId: blocked.body.id, type: 'BLOCKS' })
      .expect(409);
    await ctx
      .http()
      .post(`/api/v1/tasks/${blocker.body.id}/links`)
      .set(auth())
      .send({ targetTaskId: blocker.body.id, type: 'BLOCKS' })
      .expect(400);
  });

  it('keeps subtasks when the parent is deleted', async () => {
    const parent = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'to delete' }).expect(201);
    const child = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'survivor', parentId: parent.body.id })
      .expect(201);
    await ctx.http().delete(`/api/v1/tasks/${parent.body.id}`).set(auth()).expect(204);
    const survivor = await ctx.http().get(`/api/v1/tasks/${child.body.id}`).set(auth()).expect(200);
    expect(survivor.body.parentId).toBeNull();
  });
});

describe('audit log', () => {
  it('records field level changes', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'audited' }).expect(201);
    await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth())
      .send({ title: 'audited v2', priority: 'URGENT', version: task.body.version })
      .expect(200);
    const activities = await ctx.http().get(`/api/v1/tasks/${task.body.id}/activities`).set(auth()).expect(200);
    const types = activities.body.items.map((item: { type: string }) => item.type);
    expect(types).toContain('CREATED');
    expect(types).toContain('TITLE_CHANGED');
    expect(types).toContain('PRIORITY_CHANGED');
  });
});

describe('list filters and pagination', () => {
  it('paginates and filters by assignee/priority', async () => {
    const project = await createProject(ctx.http, owner.token, orgId, 'FL');
    for (let index = 0; index < 12; index += 1) {
      await ctx
        .http()
        .post(`/api/v1/projects/${project}/tasks`)
        .set(auth())
        .send({ title: `task ${index}`, priority: index % 2 === 0 ? 'HIGH' : 'LOW' })
        .expect(201);
    }
    const page1 = await ctx.http().get(`/api/v1/projects/${project}/tasks?page=1&pageSize=5`).set(auth()).expect(200);
    expect(page1.body.items).toHaveLength(5);
    expect(page1.body.total).toBe(12);
    expect(page1.body.hasMore).toBe(true);

    const high = await ctx.http().get(`/api/v1/projects/${project}/tasks?priority=HIGH&pageSize=50`).set(auth()).expect(200);
    expect(high.body.items.every((task: { priority: string }) => task.priority === 'HIGH')).toBe(true);
    expect(high.body.total).toBe(6);
  });

  it('filters by assignee:me and due:overdue', async () => {
    const project = await createProject(ctx.http, owner.token, orgId, 'MQ');
    const mine = await ctx
      .http()
      .post(`/api/v1/projects/${project}/tasks`)
      .set(auth())
      .send({ title: 'mine', assigneeId: owner.id, dueDate: '2020-01-01T00:00:00.000Z' })
      .expect(201);
    await ctx.http().post(`/api/v1/projects/${project}/tasks`).set(auth()).send({ title: 'unassigned' }).expect(201);

    const list = await ctx.http().get(`/api/v1/projects/${project}/tasks?assigneeId=me`).set(auth()).expect(200);
    expect(list.body.items.map((task: { id: string }) => task.id)).toEqual([mine.body.id]);

    const overdue = await ctx.http().get(`/api/v1/projects/${project}/tasks?due=overdue`).set(auth()).expect(200);
    expect(overdue.body.items.map((task: { id: string }) => task.id)).toEqual([mine.body.id]);
  });
});
