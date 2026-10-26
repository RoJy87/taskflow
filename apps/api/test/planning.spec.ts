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
let statusIds: Record<string, string>;

beforeAll(async () => {
  ctx = await getTestContext();
  await resetDatabase(ctx.prisma);
  owner = await registerUser(ctx.http, 'owner@planning.test');
  orgId = (await createOrg(ctx.http, owner.token, 'Planning Org')).id;
  projectId = await createProject(ctx.http, owner.token, orgId, 'PL');
  const statuses = await ctx.http().get(`/api/v1/projects/${projectId}/statuses`).set('Authorization', `Bearer ${owner.token}`);
  statusIds = Object.fromEntries(statuses.body.map((status: { name: string; id: string }) => [status.name, status.id]));
});

afterAll(async () => {
  await closeTestContext();
});

const auth = () => ({ Authorization: `Bearer ${owner.token}` });

describe('sprints', () => {
  it('allows only one active sprint per project and moves unfinished work on completion', async () => {
    const sprintA = await ctx.http().post(`/api/v1/projects/${projectId}/sprints`).set(auth()).send({ name: 'Sprint A' }).expect(201);
    const sprintB = await ctx.http().post(`/api/v1/projects/${projectId}/sprints`).set(auth()).send({ name: 'Sprint B' }).expect(201);

    const done = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'done in sprint', estimate: 3, statusId: statusIds['Done'] })
      .expect(201);
    const open = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth())
      .send({ title: 'unfinished', estimate: 5 })
      .expect(201);

    await ctx
      .http()
      .post(`/api/v1/sprints/${sprintA.body.id}/tasks`)
      .set(auth())
      .send({ taskIds: [done.body.id, open.body.id] })
      .expect(201);

    await ctx.http().post(`/api/v1/sprints/${sprintA.body.id}/start`).set(auth()).expect(201);
    const second = await ctx.http().post(`/api/v1/sprints/${sprintB.body.id}/start`).set(auth()).expect(409);
    expect(second.body.error.code).toBe('CONFLICT');

    const burndown = await ctx.http().get(`/api/v1/sprints/${sprintA.body.id}/burndown`).set(auth()).expect(200);
    expect(burndown.body.totalPoints).toBe(8);
    expect(burndown.body.days.length).toBeGreaterThan(1);
    expect(burndown.body.days[0].ideal).toBeGreaterThanOrEqual(burndown.body.days.at(-1).ideal);

    const completed = await ctx.http().post(`/api/v1/sprints/${sprintA.body.id}/complete`).set(auth()).send({}).expect(201);
    expect(completed.body.status).toBe('COMPLETED');

    const backlog = await ctx.http().get(`/api/v1/projects/${projectId}/backlog`).set(auth()).expect(200);
    expect(backlog.body.items.map((task: { id: string }) => task.id)).toContain(open.body.id);
    expect(backlog.body.items.map((task: { id: string }) => task.id)).not.toContain(done.body.id);

    const velocity = await ctx.http().get(`/api/v1/projects/${projectId}/velocity`).set(auth()).expect(200);
    expect(velocity.body.sprints).toHaveLength(1);
    expect(velocity.body.sprints[0].points).toBe(3);
  });

  it('moves unfinished tasks to a target sprint instead of the backlog', async () => {
    const source = await ctx.http().post(`/api/v1/projects/${projectId}/sprints`).set(auth()).send({ name: 'Source' }).expect(201);
    const target = await ctx.http().post(`/api/v1/projects/${projectId}/sprints`).set(auth()).send({ name: 'Target' }).expect(201);
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth()).send({ title: 'carry over' }).expect(201);
    await ctx.http().post(`/api/v1/sprints/${source.body.id}/tasks`).set(auth()).send({ taskIds: [task.body.id] }).expect(201);
    await ctx.http().post(`/api/v1/sprints/${source.body.id}/start`).set(auth()).expect(201);
    await ctx
      .http()
      .post(`/api/v1/sprints/${source.body.id}/complete`)
      .set(auth())
      .send({ targetSprintId: target.body.id })
      .expect(201);

    const stored = await ctx.prisma.task.findUnique({ where: { id: task.body.id } });
    expect(stored?.sprintId).toBe(target.body.id);
  });
});

describe('search', () => {
  it('applies the query language and returns highlighted results', async () => {
    const project = await createProject(ctx.http, owner.token, orgId, 'SR');
    const srStatuses = await ctx.http().get(`/api/v1/projects/${project}/statuses`).set(auth()).expect(200);
    const doneStatusId = srStatuses.body.find((status: { name: string }) => status.name === 'Done').id;
    const label = await ctx.http().post(`/api/v1/organizations/${orgId}/labels`).set(auth()).send({ name: 'backend' }).expect(201);

    const target = await ctx
      .http()
      .post(`/api/v1/projects/${project}/tasks`)
      .set(auth())
      .send({ title: 'Fix database connection pool', priority: 'HIGH', labelIds: [label.body.id] })
      .expect(201);
    await ctx
      .http()
      .post(`/api/v1/projects/${project}/tasks`)
      .set(auth())
      .send({ title: 'Fix database indexes', priority: 'LOW' })
      .expect(201);
    const doneTask = await ctx
      .http()
      .post(`/api/v1/projects/${project}/tasks`)
      .set(auth())
      .send({ title: 'Fix database migrations', priority: 'HIGH', statusId: doneStatusId })
      .expect(201);

    const high = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/search?q=${encodeURIComponent('database status:open priority:high')}`)
      .set(auth())
      .expect(200);
    expect(high.body.tasks.map((task: { id: string }) => task.id)).toContain(target.body.id);
    expect(high.body.tasks.map((task: { id: string }) => task.id)).not.toContain(doneTask.body.id);
    expect(high.body.tasks[0].headline).toContain('[[');

    const negated = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/search?q=${encodeURIComponent('database -status:done')}`)
      .set(auth())
      .expect(200);
    expect(negated.body.tasks.map((task: { id: string }) => task.id)).not.toContain(doneTask.body.id);

    const byLabel = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/search?q=${encodeURIComponent('label:backend')}`)
      .set(auth())
      .expect(200);
    expect(byLabel.body.tasks).toHaveLength(1);
    expect(byLabel.body.tasks[0].id).toBe(target.body.id);
  });

  it('finds comments by full text', async () => {
    const project = await createProject(ctx.http, owner.token, orgId, 'SC');
    const task = await ctx.http().post(`/api/v1/projects/${project}/tasks`).set(auth()).send({ title: 'comment search' }).expect(201);
    await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/comments`)
      .set(auth())
      .send({ body: 'the migration script needs a rollback plan' })
      .expect(201);

    const response = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/search?q=${encodeURIComponent('rollback plan')}`)
      .set(auth())
      .expect(200);
    expect(response.body.comments.length).toBeGreaterThan(0);
    expect(response.body.comments[0].taskId).toBe(task.body.id);
  });

  it('survives SQL injection attempts', async () => {
    const response = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/search?q=${encodeURIComponent(`x'; DROP TABLE tasks;--`)}`)
      .set(auth())
      .expect(200);
    expect(Array.isArray(response.body.tasks)).toBe(true);
    const count = await ctx.prisma.task.count();
    expect(count).toBeGreaterThan(0);
  });
});

describe('csv import and export', () => {
  it('round-trips tasks between projects with labels and assignees', async () => {
    const source = await createProject(ctx.http, owner.token, orgId, 'CS');
    const target = await createProject(ctx.http, owner.token, orgId, 'CT');
    const label = await ctx.http().post(`/api/v1/organizations/${orgId}/labels`).set(auth()).send({ name: 'bug' }).expect(201);

    await ctx
      .http()
      .post(`/api/v1/projects/${source}/tasks`)
      .set(auth())
      .send({ title: 'Exported task', description: 'with description', priority: 'HIGH', estimate: 5, assigneeId: owner.id, labelIds: [label.body.id] })
      .expect(201);

    const exported = await ctx
      .http()
      .get(`/api/v1/organizations/${orgId}/export/tasks.csv?projectId=${source}`)
      .set(auth())
      .expect(200);
    const csvText = exported.text.replace(/^\uFEFF/, '');
    expect(csvText).toContain('Exported task');
    expect(csvText.split('\n')[0]).toContain('assignee_email');

    const dryRun = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/import/tasks?projectId=${target}&dryRun=true`)
      .set(auth())
      .attach('file', Buffer.from(csvText), 'tasks.csv')
      .expect(201);
    expect(dryRun.body.valid).toBe(1);
    expect((await ctx.prisma.task.count({ where: { projectId: target } })).toString()).toBe('0');

    const imported = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/import/tasks?projectId=${target}`)
      .set(auth())
      .attach('file', Buffer.from(csvText), 'tasks.csv')
      .expect(201);
    expect(imported.body.imported).toBe(1);

    const created = await ctx.prisma.task.findFirstOrThrow({
      where: { projectId: target },
      include: { labels: true },
    });
    expect(created.title).toBe('Exported task');
    expect(created.estimate).toBe(5);
    expect(created.assigneeId).toBe(owner.id);
    expect(created.labels).toHaveLength(1);
  });

  it('reports invalid rows without aborting the whole import', async () => {
    const project = await createProject(ctx.http, owner.token, orgId, 'CI');
    const csv = 'title,status,priority,assignee_email\nGood row,Todo,HIGH,\nBad row,Nonexistent,SUPER,\n';
    const response = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/import/tasks?projectId=${project}&dryRun=true`)
      .set(auth())
      .attach('file', Buffer.from(csv), 'tasks.csv')
      .expect(201);
    expect(response.body.valid).toBe(1);
    expect(response.body.invalid).toBe(1);
    const messages = JSON.stringify(response.body.errors);
    expect(messages).toContain('unknown status');
    expect(messages).toContain('unknown priority');
  });
});
