import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { createServer, Server } from 'node:http';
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
let member: SeededUser;
let viewer: SeededUser;
let orgId: string;
let projectId: string;
let statusIds: Record<string, string>;

let receiver: Server;
const received: Array<{ headers: Record<string, string | string[] | undefined>; body: string; path: string }> = [];
let failCount = 0;

beforeAll(async () => {
  ctx = await getTestContext();
  await resetDatabase(ctx.prisma);

  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body, path: req.url ?? '/' });
      if ((req.url ?? '').includes('fail') && failCount < 1) {
        failCount += 1;
        res.writeHead(500).end('nope');
        return;
      }
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => receiver.listen(4599, '127.0.0.1', () => resolve()));

  owner = await registerUser(ctx.http, 'owner@collab.test', 'Olivia');
  member = await registerUser(ctx.http, 'member@collab.test', 'Mia');
  viewer = await registerUser(ctx.http, 'viewer@collab.test', 'Vic');
  orgId = (await createOrg(ctx.http, owner.token, 'Collab Org')).id;
  await inviteAndAccept(ctx.http, owner.token, orgId, member.token, 'MEMBER');
  await inviteAndAccept(ctx.http, owner.token, orgId, viewer.token, 'VIEWER');
  projectId = await createProject(ctx.http, owner.token, orgId, 'CL');
  const statuses = await ctx.http().get(`/api/v1/projects/${projectId}/statuses`).set('Authorization', `Bearer ${owner.token}`);
  statusIds = Object.fromEntries(statuses.body.map((status: { name: string; id: string }) => [status.name, status.id]));
});

afterAll(async () => {
  await closeTestContext();
  await new Promise<void>((resolve) => receiver.close(() => resolve()));
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 10_000): Promise<T> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const value = await fn();
        if (value) return resolve(value);
        if (Date.now() - started > timeoutMs) return reject(new Error('timeout waiting for condition'));
        setTimeout(tick, 250);
      } catch (error) {
        reject(error);
      }
    };
    tick();
  });
}

describe('comments and mentions', () => {
  it('creates a comment, notifies the mentioned member and auto-watches', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'mention target' }).expect(201);

    const comment = await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/comments`)
      .set(auth(owner.token))
      .send({ body: 'Hey @member, please review this' })
      .expect(201);
    expect(comment.body.mentions).toContain(member.id);

    const notification = await waitFor(async () =>
      ctx.prisma.notification.findFirst({ where: { userId: member.id, type: 'COMMENT_MENTION' } }),
    );
    expect(notification.taskId).toBe(task.body.id);

    const watchers = await ctx.prisma.taskWatcher.findMany({ where: { taskId: task.body.id, userId: member.id } });
    expect(watchers).toHaveLength(1);

    const listed = await ctx.http().get(`/api/v1/tasks/${task.body.id}/comments`).set(auth(member.token)).expect(200);
    expect(listed.body.items).toHaveLength(1);
  });

  it('respects per-type notification preferences (in-app off means no row)', async () => {
    await ctx
      .http()
      .put('/api/v1/notifications/preferences')
      .set(auth(member.token))
      .send({ preferences: [{ type: 'COMMENT_MENTION', inApp: false, email: false }] })
      .expect(200);

    const before = await ctx.prisma.notification.count({ where: { userId: member.id, type: 'COMMENT_MENTION' } });
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'quiet' }).expect(201);
    await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/comments`)
      .set(auth(owner.token))
      .send({ body: '@member you will not be notified' })
      .expect(201);

    await new Promise((resolve) => setTimeout(resolve, 500));
    const after = await ctx.prisma.notification.count({ where: { userId: member.id, type: 'COMMENT_MENTION' } });
    expect(after).toBe(before);

    await ctx
      .http()
      .put('/api/v1/notifications/preferences')
      .set(auth(member.token))
      .send({ preferences: [{ type: 'COMMENT_MENTION', inApp: true, email: true }] })
      .expect(200);
  });

  it('notifies watchers when status changes but not the actor', async () => {
    const task = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth(owner.token))
      .send({ title: 'watch me', assigneeId: member.id })
      .expect(201);

    const before = await ctx.prisma.notification.count({ where: { userId: member.id, type: 'TASK_UPDATED' } });
    await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}`)
      .set(auth(owner.token))
      .send({ statusId: statusIds['In Progress'], version: task.body.version })
      .expect(200);

    await waitFor(async () => {
      const count = await ctx.prisma.notification.count({ where: { userId: member.id, type: 'TASK_UPDATED' } });
      return count > before ? count : null;
    });

    const selfNotifications = await ctx.prisma.notification.count({
      where: { userId: owner.id, taskId: task.body.id, type: 'TASK_UPDATED' },
    });
    expect(selfNotifications).toBe(0);
  });

  it('lets only the author or an admin edit a comment', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'comment perms' }).expect(201);
    const comment = await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/comments`)
      .set(auth(owner.token))
      .send({ body: 'original' })
      .expect(201);

    await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}/comments/${comment.body.id}`)
      .set(auth(member.token))
      .send({ body: 'hijack', version: 1 })
      .expect(403);

    const edited = await ctx
      .http()
      .patch(`/api/v1/tasks/${task.body.id}/comments/${comment.body.id}`)
      .set(auth(owner.token))
      .send({ body: 'edited', version: 1 })
      .expect(200);
    expect(edited.body.version).toBe(2);
    expect(edited.body.editedAt).toBeTruthy();
  });

  it('soft deletes comments so the audit trail survives', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'deleted comment' }).expect(201);
    const comment = await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/comments`)
      .set(auth(owner.token))
      .send({ body: 'to be deleted' })
      .expect(201);
    await ctx.http().delete(`/api/v1/tasks/${task.body.id}/comments/${comment.body.id}`).set(auth(owner.token)).expect(204);
    const listed = await ctx.http().get(`/api/v1/tasks/${task.body.id}/comments`).set(auth(owner.token)).expect(200);
    expect(listed.body.items).toHaveLength(0);
    const raw = await ctx.prisma.comment.findUnique({ where: { id: comment.body.id } });
    expect(raw?.deletedAt).toBeTruthy();
  });
});

describe('webhooks', () => {
  it('delivers a signed event and retries failures', async () => {
    const webhook = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/webhooks`)
      .set(auth(owner.token))
      .send({ url: 'http://127.0.0.1:4599/hook', events: ['task.created'] })
      .expect(201);
    expect(webhook.body.secret).toMatch(/^whsec_/);

    const task = await ctx
      .http()
      .post(`/api/v1/projects/${projectId}/tasks`)
      .set(auth(owner.token))
      .send({ title: 'webhook payload' })
      .expect(201);

    const delivery = await waitFor(async () => {
      const rows = await ctx.prisma.webhookDelivery.findMany({ where: { webhookId: webhook.body.id, success: true } });
      return rows[0] ?? null;
    });
    expect(delivery.statusCode).toBe(200);
    expect(delivery.attempts).toBe(1);

    const matching = received.filter((entry) => entry.path === '/hook');
    expect(matching.length).toBeGreaterThan(0);
    const last = matching[matching.length - 1];
    const timestamp = String(last.headers['x-taskflow-timestamp']);
    const expected = createHmac('sha256', webhook.body.secret).update(`${timestamp}.${last.body}`).digest('hex');
    expect(last.headers['x-taskflow-signature']).toBe(`sha256=${expected}`);
    const parsed = JSON.parse(last.body);
    expect(parsed.event).toBe('task.created');
    expect(parsed.data.payload.task.id).toBe(task.body.id);

    // приёмник отвечает 500 → BullMQ повторяет доставку
    const failing = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/webhooks`)
      .set(auth(owner.token))
      .send({ url: 'http://127.0.0.1:4599/fail', events: ['task.created'] })
      .expect(201);
    await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'will retry' }).expect(201);

    const retried = await waitFor(async () => {
      const rows = await ctx.prisma.webhookDelivery.findMany({ where: { webhookId: failing.body.id } });
      return rows.find((row) => row.attempts >= 2) ?? null;
    }, 15_000);
    // первая попытка получила 500, ретрай — 200: в БД видно обе попытки
    expect(retried.attempts).toBeGreaterThanOrEqual(2);
    expect(retried.success).toBe(true);
  });

  it('rejects webhook urls pointing to private networks when protection is enabled', async () => {
    const previous = process.env.ALLOW_PRIVATE_WEBHOOKS;
    process.env.ALLOW_PRIVATE_WEBHOOKS = 'false';
    const response = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/webhooks`)
      .set(auth(owner.token))
      .send({ url: 'http://169.254.169.254/latest/meta-data', events: ['task.created'] })
      .expect(400);
    expect(response.body.error.message).toMatch(/private/);
    process.env.ALLOW_PRIVATE_WEBHOOKS = previous;
  });

  it('sends test deliveries and exposes delivery history', async () => {
    const webhook = await ctx
      .http()
      .post(`/api/v1/organizations/${orgId}/webhooks`)
      .set(auth(owner.token))
      .send({ url: 'http://127.0.0.1:4599/ping', events: ['task.updated'] })
      .expect(201);
    await ctx.http().post(`/api/v1/organizations/${orgId}/webhooks/${webhook.body.id}/test`).set(auth(owner.token)).expect(201);
    const history = await waitFor(async () => {
      const response = await ctx
        .http()
        .get(`/api/v1/organizations/${orgId}/webhooks/${webhook.body.id}/deliveries`)
        .set(auth(owner.token));
      return response.body.items.some((item: { success: boolean }) => item.success) ? response.body : null;
    });
    expect(history.total).toBeGreaterThan(0);
  });
});

describe('attachments', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );

  it('uploads, downloads and deletes an image', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'with file' }).expect(201);
    const uploaded = await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/attachments`)
      .set(auth(owner.token))
      .attach('file', png, { filename: 'pixel.png', contentType: 'image/png' })
      .expect(201);
    expect(uploaded.body.mimeType).toBe('image/png');
    expect(uploaded.body.size).toBe(png.length);
    expect(uploaded.body.checksum).toHaveLength(64);

    const downloaded = await ctx
      .http()
      .get(`/api/v1/tasks/${task.body.id}/attachments/${uploaded.body.id}`)
      .set(auth(member.token))
      .expect(200);
    expect(downloaded.headers['content-type']).toContain('image/png');

    await ctx
      .http()
      .delete(`/api/v1/tasks/${task.body.id}/attachments/${uploaded.body.id}`)
      .set(auth(owner.token))
      .expect(204);
  });

  it('rejects executables by magic bytes and viewers cannot upload', async () => {
    const task = await ctx.http().post(`/api/v1/projects/${projectId}/tasks`).set(auth(owner.token)).send({ title: 'bad file' }).expect(201);
    const exe = Buffer.from('4d5a90000300000004000000ffff0000', 'hex'); // MZ header
    const rejected = await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/attachments`)
      .set(auth(owner.token))
      .attach('file', exe, { filename: 'virus.exe', contentType: 'application/x-msdownload' })
      .expect(415);
    expect(rejected.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    await ctx
      .http()
      .post(`/api/v1/tasks/${task.body.id}/attachments`)
      .set(auth(viewer.token))
      .attach('file', png, { filename: 'pixel.png', contentType: 'image/png' })
      .expect(403);
  });
});
