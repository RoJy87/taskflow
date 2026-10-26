import { expect, test } from '@playwright/test';
import { createOrganization, createProject, createTask, register } from './helpers';

async function dragCard(page: import('@playwright/test').Page, key: string, columnName: string): Promise<void> {
  const card = page.getByTestId(`card-${key}`);
  const column = page.getByTestId(`column-${columnName}`);
  const cardBox = await card.boundingBox();
  const columnBox = await column.boundingBox();
  if (!cardBox || !columnBox) throw new Error('drag source or target not found');

  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + 12);
  await page.mouse.down();
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + 30, { steps: 6 });
  await page.mouse.move(columnBox.x + columnBox.width / 2, columnBox.y + 90, { steps: 12 });
  await page.mouse.up();
}

test.describe('core user journey', () => {
  test('drag and drop moves a task between columns and persists after reload', async ({ page }) => {
    await register(page);
    await createOrganization(page, `DnD ${Date.now()}`);
    await createProject(page, 'DnD Project', 'DND');
    await createTask(page, 'Draggable card');

    await expect(page.getByTestId('column-Todo').getByTestId('card-DND-1')).toBeVisible();
    await dragCard(page, 'DND-1', 'In Progress');
    await expect(page.getByTestId('column-In Progress').getByTestId('card-DND-1')).toBeVisible({ timeout: 10_000 });

    await page.reload();
    await expect(page.getByTestId('column-In Progress').getByTestId('card-DND-1')).toBeVisible({ timeout: 10_000 });
  });


  test('creates a project with a cyrillic name and no key', async ({ page }) => {
    await register(page);
    await createOrganization(page, `Кириллица ${Date.now()}`);

    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByPlaceholder('Website').fill('Мобильное приложение');
    // кириллица в ключе недопустима — поле должно её отфильтровать
    await page.getByPlaceholder('WEB', { exact: true }).fill('МОБ');
    await expect(page.getByPlaceholder('WEB', { exact: true })).toHaveValue('');
    // пустой ключ — сервер сгенерирует сам
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.getByRole('button', { name: 'New task' })).toBeVisible();
    await expect(page.getByText('Мобильное приложение').first()).toBeVisible();
  });

  test('shows the concrete validation reason instead of a generic error', async ({ page }) => {
    await register(page);
    await createOrganization(page, `Validation ${Date.now()}`);
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByPlaceholder('Website').fill('Valid name');
    await page.getByPlaceholder('WEB', { exact: true }).fill('A');
    await expect(page.getByText(/Key must be 2–6 latin letters/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  });

  test('register → organization → project → task → board → list → search', async ({ page }) => {
    await register(page);
    await createOrganization(page, `Journey ${Date.now()}`);
    await createProject(page, 'Journey Project', 'JRN');

    await createTask(page, 'Implement login form');
    await createTask(page, 'Write onboarding emails');

    // задача видна на доске в колонке Todo
    await expect(page.getByText('Implement login form')).toBeVisible();
    await expect(page.getByText('JRN-1')).toBeVisible();

    // карточка открывается на отдельной странице
    await page.getByRole('link', { name: 'JRN-1' }).click();
    await expect(page.getByRole('button', { name: 'Board', exact: true })).toBeVisible();
    await page.getByText('Add a description…').click();
    await page.locator('textarea').first().fill('## Acceptance criteria\n\n- [x] form renders\n- [ ] validation works');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Acceptance criteria')).toBeVisible();

    // комментарий
    await page.getByPlaceholder(/Write a comment/).fill('First comment for **history**');
    await page.getByRole('button', { name: 'Comment' }).click();
    await expect(page.getByText('First comment for')).toBeVisible();

    // история изменений
    await expect(page.getByText(/renamed the task|updated the description/).first()).toBeVisible();

    // список с фильтрами
    await page.getByRole('button', { name: 'Board', exact: true }).click();
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByText('JRN-1')).toBeVisible();
    await expect(page.getByText('JRN-2')).toBeVisible();

    // поиск с языком запросов
    await page.getByPlaceholder(/status:open/).first().fill('status:open login');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/result\(s\) for/)).toBeVisible();
    await expect(page.getByText('Implement login form')).toBeVisible();
  });
});
