import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('about:blank');
  await page.goto('http://127.0.0.1:5500/100Projects/DragandDrop/index.html');
  await page.getByText('Wash Dishes').click();
  await page.getByText('Wash Dishes').click();
  await page.getByText('Wash Dishes').click();
});