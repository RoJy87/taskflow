import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  http: () => request.SuperTest<request.Test>;
}

let context: TestContext | null = null;

export async function getTestContext(): Promise<TestContext> {
  if (context) return context;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  context = { app, prisma, http: () => request(app.getHttpServer()) as never };
  return context;
}

export async function closeTestContext(): Promise<void> {
  if (!context) return;
  await context.app.close();
  context = null;
}

const TABLES = [
  'webhook_deliveries',
  'webhooks',
  'notifications',
  'notification_preferences',
  'saved_filters',
  'task_activities',
  'task_watchers',
  'task_links',
  'task_labels',
  'attachments',
  'comments',
  'tasks',
  'sprints',
  'statuses',
  'labels',
  'project_counters',
  'projects',
  'invitations',
  'org_audit_logs',
  'org_members',
  'organizations',
  'api_tokens',
  'password_reset_tokens',
  'sessions',
  'users',
];

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${TABLES.map((table) => `"${table}"`).join(', ')} RESTART IDENTITY CASCADE`,
  );
}

export interface SeededUser {
  id: string;
  email: string;
  token: string;
  password: string;
}

export async function registerUser(
  http: () => request.SuperTest<request.Test>,
  email: string,
  name = 'Test User',
  password = 'StrongPass123',
): Promise<SeededUser> {
  const response = await http().post('/api/v1/auth/register').send({ email, name, password }).expect(201);
  return { id: response.body.user.id, email, token: response.body.accessToken, password };
}

export async function createOrg(
  http: () => request.SuperTest<request.Test>,
  token: string,
  name = 'Test Org',
): Promise<{ id: string; slug: string }> {
  const response = await http()
    .post('/api/v1/organizations')
    .set('Authorization', `Bearer ${token}`)
    .send({ name })
    .expect(201);
  return { id: response.body.id, slug: response.body.slug };
}

export async function inviteAndAccept(
  http: () => request.SuperTest<request.Test>,
  ownerToken: string,
  orgId: string,
  inviteeToken: string,
  role: 'ADMIN' | 'MEMBER' | 'VIEWER',
): Promise<void> {
  const invitation = await http()
    .post(`/api/v1/organizations/${orgId}/invitations`)
    .set('Authorization', `Bearer ${ownerToken}`)
    .send({ role })
    .expect(201);
  await http()
    .post(`/api/v1/invitations/${invitation.body.token}/accept`)
    .set('Authorization', `Bearer ${inviteeToken}`)
    .expect(200);
}

export async function createProject(
  http: () => request.SuperTest<request.Test>,
  token: string,
  orgId: string,
  key = 'TF',
): Promise<string> {
  const response = await http()
    .post(`/api/v1/organizations/${orgId}/projects`)
    .set('Authorization', `Bearer ${token}`)
    .send({ name: 'Website', key })
    .expect(201);
  return response.body.id;
}
