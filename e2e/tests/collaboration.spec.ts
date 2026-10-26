import { expect, test } from '@playwright/test';
import { createOrgApi, createProjectApi, createTaskApi, inviteLinkApi, registerApi, loginApi } from './api';
import { PASSWORD, uniqueEmail } from './helpers';

test.describe('collaboration', () => {
  test('invitation, mention notification and realtime comment update', async ({ browser }) => {
    const stamp = Date.now();
    const ownerEmail = uniqueEmail('owner');
    const memberEmail = uniqueEmail('member');

    const owner = await registerApi(ownerEmail, 'Owner Person');
    const org = await createOrgApi(owner.token, `Collab ${stamp}`);
    const project = await createProjectApi(owner.token, org.id, 'CLB');
    const task = await createTaskApi(owner.token, project.id, 'Realtime task');
    const invitePath = await inviteLinkApi(owner.token, org.id, 'MEMBER');

    const member = await registerApi(memberEmail, 'Member Person');
    await fetch(`http://localhost:3000/api/v1/invitations/${invitePath.split('/').pop()}/accept`, {
      method: 'POST',
      headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' },
      body: '{}',
    });

    const ownerContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    await ownerPage.goto('/login');
    await ownerPage.getByLabel('Email').fill(ownerEmail);
    await ownerPage.getByLabel('Password').fill(PASSWORD);
    await ownerPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(ownerPage.getByRole('heading', { name: 'Projects' })).toBeVisible();

    await ownerPage.goto(`/org/${org.id}/projects/${project.id}/tasks/${task.id}`);
    await expect(ownerPage.getByText('Realtime task')).toBeVisible();

    // второй пользователь комментирует с упоминанием владельца — через UI
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    await memberPage.goto('/login');
    await memberPage.getByLabel('Email').fill(memberEmail);
    await memberPage.getByLabel('Password').fill(PASSWORD);
    await memberPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(memberPage.getByRole('heading', { name: 'Projects' })).toBeVisible();

    await memberPage.goto(`/org/${org.id}/projects/${project.id}/tasks/${task.id}`);
    await expect(memberPage.getByText('Realtime task')).toBeVisible();
    const handle = ownerEmail.split('@')[0];
    await memberPage.getByPlaceholder(/Write a comment/).fill(`@${handle} please review the API contract`);
    await memberPage.getByRole('button', { name: 'Comment' }).click();
    await expect(memberPage.getByText('please review the API contract')).toBeVisible();

    // realtime: комментарий появляется у владельца без перезагрузки
    await expect(ownerPage.getByText('please review the API contract')).toBeVisible({ timeout: 15_000 });

    // уведомление об упоминании приходит в колокольчик
    await ownerPage.getByRole('link', { name: 'Notifications' }).click();
    await expect(ownerPage.getByText(/You were mentioned in/)).toBeVisible();

    await ownerContext.close();
    await memberContext.close();
  });

  test('viewer has a read-only UI', async ({ page }) => {
    const stamp = Date.now();
    const ownerEmail = uniqueEmail('vowner');
    const viewerEmail = uniqueEmail('viewer');
    const owner = await registerApi(ownerEmail, 'Owner V');
    const org = await createOrgApi(owner.token, `Viewer Org ${stamp}`);
    const project = await createProjectApi(owner.token, org.id, 'VW');
    await createTaskApi(owner.token, project.id, 'Read only task');
    const invitePath = await inviteLinkApi(owner.token, org.id, 'VIEWER');

    await registerApi(viewerEmail, 'Viewer Person');
    const viewer = await loginApi(viewerEmail);
    await fetch(`http://localhost:3000/api/v1/invitations/${invitePath.split('/').pop()}/accept`, {
      method: 'POST',
      headers: { authorization: `Bearer ${viewer.token}`, 'content-type': 'application/json' },
      body: '{}',
    });

    await page.goto('/login');
    await page.getByLabel('Email').fill(viewerEmail);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();

    await page.goto(`/org/${org.id}/projects/${project.id}`);
    await expect(page.getByText('Read only task')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New task' })).toHaveCount(0);
  });
});
