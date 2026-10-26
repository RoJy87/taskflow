import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closeTestContext,
  getTestContext,
  registerUser,
  resetDatabase,
  TestContext,
} from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await getTestContext();
});
afterAll(async () => {
  await closeTestContext();
});
beforeEach(async () => {
  await resetDatabase(ctx.prisma);
});

const base = '/api/v1/auth';

describe('authentication', () => {
  it('registers, returns access token and sets httpOnly refresh cookie', async () => {
    const response = await ctx
      .http()
      .post(`${base}/register`)
      .send({ email: 'a@example.com', name: 'Alice', password: 'StrongPass123' })
      .expect(201);

    expect(response.body.accessToken).toBeTruthy();
    expect(response.body.user.email).toBe('a@example.com');
    expect(response.body.user).not.toHaveProperty('passwordHash');
    const cookies = response.headers['set-cookie'] as unknown as string[];
    expect(cookies.join(';')).toContain('tf_refresh=');
    expect(cookies.join(';')).toContain('HttpOnly');
  });

  it('normalizes email and rejects duplicates', async () => {
    await ctx.http().post(`${base}/register`).send({ email: 'Bob@Example.com', name: 'Bob', password: 'StrongPass123' }).expect(201);
    const duplicate = await ctx.http().post(`${base}/register`).send({ email: 'bob@example.com', name: 'Bob', password: 'StrongPass123' }).expect(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');
  });

  it('rejects weak passwords with validation details', async () => {
    const response = await ctx
      .http()
      .post(`${base}/register`)
      .send({ email: 'weak@example.com', name: 'Weak', password: 'password' })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(response.body.error.details)).toContain('password');
  });

  it('does not leak whether an email exists on login', async () => {
    await registerUser(ctx.http, 'carol@example.com');
    const wrongPassword = await ctx.http().post(`${base}/login`).send({ email: 'carol@example.com', password: 'WrongPass123' });
    const missingUser = await ctx.http().post(`${base}/login`).send({ email: 'ghost@example.com', password: 'WrongPass123' });
    expect(wrongPassword.status).toBe(401);
    expect(missingUser.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe(missingUser.body.error.message);
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const user = await registerUser(ctx.http, 'dave@example.com');
    const login = await ctx.http().post(`${base}/login`).send({ email: user.email, password: user.password }).expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

    const refreshed = await ctx
      .http()
      .post(`${base}/refresh`)
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:5173')
      .send({})
      .expect(200);
    expect(refreshed.body.accessToken).toBeTruthy();

    // повторное использование старого refresh — признак кражи
    await ctx
      .http()
      .post(`${base}/refresh`)
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:5173')
      .send({})
      .expect(401);

    const sessions = await ctx.prisma.session.findMany({ where: { userId: user.id, revokedAt: null } });
    expect(sessions).toHaveLength(0);
  });

  it('rejects refresh from a foreign origin', async () => {
    const user = await registerUser(ctx.http, 'erin@example.com');
    const login = await ctx.http().post(`${base}/login`).send({ email: user.email, password: user.password });
    const cookie = (login.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    await ctx
      .http()
      .post(`${base}/refresh`)
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .send({})
      .expect(403);
  });

  it('revokes the access token on logout', async () => {
    const user = await registerUser(ctx.http, 'frank@example.com');
    await ctx.http().get('/api/v1/users/me').set('Authorization', `Bearer ${user.token}`).expect(200);
    await ctx.http().post(`${base}/logout`).set('Authorization', `Bearer ${user.token}`).expect(204);
    await ctx.http().get('/api/v1/users/me').set('Authorization', `Bearer ${user.token}`).expect(401);
  });

  it('changes password and revokes other sessions', async () => {
    const user = await registerUser(ctx.http, 'gina@example.com');
    const second = await ctx.http().post(`${base}/login`).send({ email: user.email, password: user.password });
    const secondToken = second.body.accessToken;

    await ctx
      .http()
      .post(`${base}/change-password`)
      .set('Authorization', `Bearer ${user.token}`)
      .send({ currentPassword: user.password, newPassword: 'NewStrongPass456' })
      .expect(204);

    await ctx.http().get('/api/v1/users/me').set('Authorization', `Bearer ${secondToken}`).expect(401);
    await ctx.http().post(`${base}/login`).send({ email: user.email, password: 'NewStrongPass456' }).expect(200);
  });

  it('resets password via email token and invalidates old password', async () => {
    const user = await registerUser(ctx.http, 'hank@example.com');
    await ctx.http().post(`${base}/forgot-password`).send({ email: user.email }).expect(204);

    const reset = await ctx.prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
    // токен в БД хранится хэшем; для теста достаём исходное письмо из Mailpit
    const messages = await fetch('http://127.0.0.1:8025/api/v1/messages').then((r) => r.json() as Promise<{ messages: Array<{ ID: string }> }>);
    const latest = messages.messages[0];
    const full = await fetch(`http://127.0.0.1:8025/api/v1/message/${latest.ID}`).then((r) => r.json() as Promise<{ Text?: string; HTML?: string }>);
    const match = /token=([A-Za-z0-9_-]+)/.exec(full.Text ?? full.HTML ?? '');
    expect(match).toBeTruthy();
    expect(reset.tokenHash).toHaveLength(64);

    await ctx.http().post(`${base}/reset-password`).send({ token: match![1], password: 'ResetPass789' }).expect(204);
    await ctx.http().post(`${base}/login`).send({ email: user.email, password: user.password }).expect(401);
    await ctx.http().post(`${base}/login`).send({ email: user.email, password: 'ResetPass789' }).expect(200);
  });

  it('returns identical 204 for forgot-password on unknown email', async () => {
    await ctx.http().post(`${base}/forgot-password`).send({ email: 'nobody@example.com' }).expect(204);
  });

  it('rejects refresh without any token', async () => {
    await ctx.http().post(`${base}/refresh`).send({}).expect(401);
  });

  it('requires authentication for /users/me and returns unified error shape', async () => {
    const response = await ctx.http().get('/api/v1/users/me').expect(401);
    expect(response.body.error).toMatchObject({ code: 'UNAUTHORIZED', requestId: expect.any(String), timestamp: expect.any(String) });
  });
});
