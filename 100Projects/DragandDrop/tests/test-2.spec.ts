import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  // Recording...
await page.goto('http://127.0.0.1:5500/100Projects/DragandDrop/index.html
await page.goto('http://127.0.0.1:5500/100Projects/DragandDrop/index.html');');
await page.getByText('Wash Dishes').click();
await page.getByText('Buy Groceries').click();
await page.getByRole('heading', { name: 'To Do' }).click();
await page.getByText('Wash Dishes').click();
await page.getByRole('heading', { name: 'In Progress' }).click();
await page.getByText('Learn to code').click();
await page.getByRole('heading', { name: 'Done' }).click();
await page.getByRole('heading', { name: 'Simple Kanban Board' }).click();
await page.getByText('Learn to code').click();
//await page.getByText('Simple Kanban Board To Do Buy').click();
//await page.getByText('Simple Kanban Board To Do Buy').click();
//await page.getByText('Learn to code').click();
});

