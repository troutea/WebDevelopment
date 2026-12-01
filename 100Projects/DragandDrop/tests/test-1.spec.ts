import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from '@playwright/test';

const indexUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;

test('test', async ({ page }) => {
  await page.goto('about:blank');
  await page.goto(indexUrl);
  await page.getByText('Wash Dishes').click();
  await page.getByText('Wash Dishes').click();
  await page.getByText('Wash Dishes').click();
});