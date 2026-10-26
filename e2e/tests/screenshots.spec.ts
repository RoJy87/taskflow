import { test } from '@playwright/test';
import { call, loginApi } from './api';

/**
 * Снимает скриншоты основных экранов на демо-данных из seed-скрипта.
 * Используется как визуальное доказательство для docs/REPORT.md.
 */
test('capture demo screenshots', async ({ page }) => {
  const session = await loginApi('owner@taskflow.dev', 'OwnerPass123');
  const organizations = await call<Array<{ id: string; name: string }>>('/users/me/organizations', { token: session.token });

  // Демо-скриншоты снимаем с организации, где реально есть задачи (Acme из seed),
  // а не с первой по порядку — пользователь мог создать свою пустую организацию.
  let orgId = organizations[0].id;
  let projectId = '';
  for (const org of organizations) {
    const projects = await call<{ items: Array<{ id: string; taskCount?: number }> }>(`/organizations/${org.id}/projects`, {
      token: session.token,
    });
    const withTasks = projects.items.find((project) => (project.taskCount ?? 0) > 0);
    if (withTasks) {
      orgId = org.id;
      projectId = withTasks.id;
      break;
    }
  }
  if (!projectId) throw new Error('no project with tasks found; run the seed first');

  const tasks = await call<{ items: Array<{ id: string }> }>(`/projects/${projectId}/tasks?pageSize=1`, { token: session.token });
  const taskId = tasks.items[0].id;

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/login');
  await page.getByLabel('Email').fill('owner@taskflow.dev');
  await page.getByLabel('Password').fill('OwnerPass123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Projects' }).waitFor();
  await page.screenshot({ path: '../docs/screenshots/01-projects.png', fullPage: false });

  await page.goto(`/org/${orgId}/projects/${projectId}`);
  await page.getByTestId('column-Todo').waitFor();
  await page.screenshot({ path: '../docs/screenshots/02-board.png' });

  await page.goto(`/org/${orgId}/projects/${projectId}/list`);
  await page.getByText('Key').first().waitFor();
  await page.screenshot({ path: '../docs/screenshots/03-list.png' });

  await page.goto(`/org/${orgId}/projects/${projectId}/tasks/${taskId}`);
  await page.getByText('Description').first().waitFor();
  await page.screenshot({ path: '../docs/screenshots/04-task.png', fullPage: true });

  await page.goto(`/org/${orgId}/projects/${projectId}/sprints`);
  await page.getByRole('heading', { name: 'Sprints' }).waitFor();
  await page.screenshot({ path: '../docs/screenshots/05-sprints.png' });

  await page.goto(`/org/${orgId}/reports`);
  await page.getByRole('heading', { name: 'Reports' }).waitFor();
  await page.screenshot({ path: '../docs/screenshots/06-reports.png' });

  await page.goto(`/org/${orgId}/search?q=${encodeURIComponent('status:open priority:high')}`);
  await page.getByText(/result\(s\) for/).waitFor();
  await page.screenshot({ path: '../docs/screenshots/07-search.png' });
});
