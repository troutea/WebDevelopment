import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from '@playwright/test';

const indexUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;

test('test', async ({ page }) => {
  await page.goto(indexUrl);
  await page.getByText('Wash Dishes').click();
  await page.getByText('Buy Groceries').click();
  await page.getByRole('heading', { name: 'To Do' }).click();
  await page.getByText('Wash Dishes').click();
  await page.getByRole('heading', { name: 'In Progress' }).click();
  await page.getByText('Learn to code').click();
  await page.getByRole('heading', { name: 'Done' }).click();
  await page.getByRole('heading', { name: 'Simple Kanban Board' }).click();
  await page.getByText('Learn to code').click();
});

