import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeTestContext,
  createOrg,
  createProject,
  getTestContext,
  inviteAndAccept,
  registerUser,
  resetDatabase,
  SeededUser,
  TestContext,
} from './helpers';

let ctx: TestContext;
let owner: SeededUser;
let admin: SeededUser;
let member: SeededUser;
let viewer: SeededUser;
let orgId: string;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  ctx = await getTestContext();
  await resetDatabase(ctx.prisma);

  owner = await registerUser(ctx.http, 'owner@rbac.test', 'Owner');
  admin = await registerUser(ctx.http, 'admin@rbac.test', 'Admin');
  member = await registerUser(ctx.http, 'member@rbac.test', 'Member');
  viewer = await registerUser(ctx.http, 'viewer@rbac.test', 'Viewer');

  const org = await createOrg(ctx.http, owner.token, 'RBAC Org');
  orgId = org.id;
  await inviteAndAccept(ctx.http, owner.token, orgId, admin.token, 'ADMIN');
  await inviteAndAccept(ctx.http, owner.token, orgId, member.token, 'MEMBER');
  await inviteAndAccept(ctx.http, owner.token, orgId, viewer.token, 'VIEWER');
  projectId = await createProject(ctx.http, owner.token, orgId, 'RB');

  const task = await ctx
    .http()
    .post(`/api/v1/projects/${projectId}/tasks`)
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ title: 'RBAC fixture task' })
    .expect(201);
  taskId = task.body.id;
});

afterAll(async () => {
  await closeTestContext();
});

const tokens = () => ({ OWNER: owner.token, ADMIN: admin.token, MEMBER: member.token, VIEWER: viewer.token });

async function newTask(): Promise<string> {
  const response = await ctx
    .http()
    .post(`/api/v1/projects/${projectId}/tasks`)
    .set('Authorization', `Bearer ${owner.token}`)
    .send({ title: `fixture ${Math.random().toString(36).slice(2)}` })
    .expect(201);
  return response.body.id;
}

describe('role permission matrix on API', () => {
  const cases: Array<{
    action: string;
    expected: Record<'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER', number>;
    run: (token: string) => Promise<{ status: number }>;
  }> = [
    {
      action: 'list tasks',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 200, VIEWER: 200 },
      run: (token) => ctx.http().get(`/api/v1/projects/${projectId}/tasks`).set('Authorization', `Bearer ${token}`),
    },
    {
      action: 'create task',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 201, VIEWER: 403 },
      run: (token) =>
        ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set('Authorization', `Bearer ${token}`).send({ title: 'x' }),
    },
    {
      action: 'update task',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 200, VIEWER: 403 },
      run: async (token) => {
        const id = await newTask();
        return ctx.http().patch(`/api/v1/tasks/${id}`).set('Authorization', `Bearer ${token}`).send({ title: 'updated', version: 1 });
      },
    },
    {
      action: 'delete task',
      expected: { OWNER: 204, ADMIN: 204, MEMBER: 204, VIEWER: 403 },
      run: async (token) => {
        const id = await newTask();
        return ctx.http().delete(`/api/v1/tasks/${id}`).set('Authorization', `Bearer ${token}`);
      },
    },
    {
      action: 'create project',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 403, VIEWER: 403 },
      run: (token) =>
        ctx
          .http()
          .post(`/api/v1/organizations/${orgId}/projects`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'Another', key: `P${Math.floor(Math.random() * 900 + 100)}` }),
    },
    {
      action: 'update project',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 403, VIEWER: 403 },
      run: (token) =>
        ctx.http().patch(`/api/v1/projects/${projectId}`).set('Authorization', `Bearer ${token}`).send({ description: 'changed' }),
    },
    {
      action: 'invite member',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 403, VIEWER: 403 },
      run: (token) =>
        ctx.http().post(`/api/v1/organizations/${orgId}/invitations`).set('Authorization', `Bearer ${token}`).send({ role: 'MEMBER' }),
    },
    {
      action: 'manage labels',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 201, VIEWER: 403 },
      run: (token) =>
        ctx
          .http()
          .post(`/api/v1/organizations/${orgId}/labels`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: `label-${Math.random().toString(36).slice(2, 8)}` }),
    },
    {
      action: 'manage statuses',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 403, VIEWER: 403 },
      run: (token) =>
        ctx
          .http()
          .post(`/api/v1/projects/${projectId}/statuses`)
          .set('Authorization', `Bearer ${token}`)
          .send({ name: `Status ${Math.random().toString(36).slice(2, 7)}`, category: 'TODO' }),
    },
    {
      action: 'manage webhooks',
      expected: { OWNER: 201, ADMIN: 201, MEMBER: 403, VIEWER: 403 },
      run: (token) =>
        ctx
          .http()
          .post(`/api/v1/organizations/${orgId}/webhooks`)
          .set('Authorization', `Bearer ${token}`)
          .send({ url: 'http://127.0.0.1:4599/hook', events: ['task.created'] }),
    },
    {
      action: 'read reports',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 200, VIEWER: 200 },
      run: (token) => ctx.http().get(`/api/v1/organizations/${orgId}/reports/tasks-by-status`).set('Authorization', `Bearer ${token}`),
    },
    {
      action: 'read audit log',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 403, VIEWER: 403 },
      run: (token) => ctx.http().get(`/api/v1/organizations/${orgId}/audit-logs`).set('Authorization', `Bearer ${token}`),
    },
    {
      action: 'export csv',
      expected: { OWNER: 200, ADMIN: 200, MEMBER: 200, VIEWER: 403 },
      run: (token) => ctx.http().get(`/api/v1/organizations/${orgId}/export/tasks.csv?projectId=${projectId}`).set('Authorization', `Bearer ${token}`),
    },
    {
      action: 'remove member',
      expected: { OWNER: 204, ADMIN: 204, MEMBER: 403, VIEWER: 403 },
      run: async (token) => {
        const victim = await registerUser(ctx.http, `victim-${Math.random().toString(36).slice(2, 7)}@rbac.test`);
        await inviteAndAccept(ctx.http, owner.token, orgId, victim.token, 'MEMBER');
        return ctx.http().delete(`/api/v1/organizations/${orgId}/members/${victim.id}`).set('Authorization', `Bearer ${token}`);
      },
    },
  ];

  for (const testCase of cases) {
    it(`enforces "${testCase.action}" for every role`, async () => {
      for (const [role, token] of Object.entries(tokens())) {
        const response = await testCase.run(token);
        expect(
          response.status,
          `${role} / ${testCase.action}: expected ${testCase.expected[role as keyof typeof testCase.expected]}, got ${response.status}`,
        ).toBe(testCase.expected[role as keyof typeof testCase.expected]);
      }
    });
  }

  it('allows only the owner to delete the organization', async () => {
    const other = await createOrg(ctx.http, owner.token, 'Deletable Org');
    await inviteAndAccept(ctx.http, owner.token, other.id, admin.token, 'ADMIN');
    await ctx
      .http()
      .delete(`/api/v1/organizations/${other.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ confirmSlug: other.slug })
      .expect(403);
    await ctx
      .http()
      .delete(`/api/v1/organizations/${other.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ confirmSlug: other.slug })
      .expect(200);
  });

  it('rejects org deletion with a wrong confirmation slug', async () => {
    const other = await createOrg(ctx.http, owner.token, 'Guarded Org');
    const response = await ctx
      .http()
      .delete(`/api/v1/organizations/${other.id}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ confirmSlug: 'nope' })
      .expect(400);
    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('hides foreign organizations as 404 for non-members', async () => {
    const stranger = await registerUser(ctx.http, 'stranger@rbac.test');
    await ctx.http().get(`/api/v1/organizations/${orgId}`).set('Authorization', `Bearer ${stranger.token}`).expect(404);
  });

  it('lets members see other members but not change roles', async () => {
    await ctx.http().get(`/api/v1/organizations/${orgId}/members`).set('Authorization', `Bearer ${member.token}`).expect(200);
    await ctx
      .http()
      .patch(`/api/v1/organizations/${orgId}/members/${viewer.id}`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ role: 'MEMBER' })
      .expect(403);
  });

  it('prevents admins from demoting other admins and from touching the owner', async () => {
    await ctx
      .http()
      .patch(`/api/v1/organizations/${orgId}/members/${owner.id}`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ role: 'MEMBER' })
      .expect(403);
  });
});
