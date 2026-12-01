// @ts-check
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';

const indexUrl = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;

test.describe('Simple Kanban Board - Drag and Drop', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(indexUrl);
  });

  test('renders initial board columns and draggable cards', async ({ page }) => {
    await expect(page).toHaveTitle('Kanban Board');
    await expect(page.getByRole('heading', { level: 1, name: 'Simple Kanban Board' })).toBeVisible();

    const list1 = page.locator('#list1');
    const list2 = page.locator('#list2');
    const list3 = page.locator('#list3');

    await expect(list1.getByRole('heading', { level: 2, name: 'To Do' })).toBeVisible();
    await expect(list2.getByRole('heading', { level: 2, name: 'In Progress' })).toBeVisible();
    await expect(list3.getByRole('heading', { level: 2, name: 'Done' })).toBeVisible();

    await expect(list1.locator('.card')).toHaveText(['Wash Dishes', 'Buy Groceries']);
    await expect(list2.locator('.card')).toHaveText(['Learn to code']);
    await expect(list3.locator('.card')).toHaveCount(0);

    const cards = page.locator('.card');
    await expect(cards).toHaveCount(3);
    for (const card of await cards.all()) {
      await expect(card).toHaveAttribute('draggable', 'true');
    }
  });

  test('drags a card from To Do to In Progress', async ({ page }) => {
    const card1 = page.locator('#card1');
    const list1 = page.locator('#list1');
    const list2 = page.locator('#list2');

    await card1.dragTo(list2);

    await expect(list1.locator('.card')).toHaveText(['Buy Groceries']);
    await expect(list2.locator('.card')).toHaveText(['Learn to code', 'Wash Dishes']);
    await expect(list2.locator('#card1')).toBeVisible();
  });

  test('drags a card from To Do to empty Done list', async ({ page }) => {
    const card2 = page.locator('#card2');
    const list1 = page.locator('#list1');
    const list3 = page.locator('#list3');

    await card2.dragTo(list3);

    await expect(list1.locator('.card')).toHaveText(['Wash Dishes']);
    await expect(list3.locator('.card')).toHaveText(['Buy Groceries']);
    await expect(list3.locator('#card2')).toBeVisible();
  });

  test('moves a card across multiple lists sequentially', async ({ page }) => {
    const card1 = page.locator('#card1');
    const list1 = page.locator('#list1');
    const list2 = page.locator('#list2');
    const list3 = page.locator('#list3');

    // To Do -> In Progress
    await card1.dragTo(list2);
    await expect(list2.locator('#card1')).toBeVisible();

    // In Progress -> Done
    await card1.dragTo(list3);
    await expect(list2.locator('#card1')).toHaveCount(0);
    await expect(list3.locator('#card1')).toBeVisible();

    // Done -> To Do
    await card1.dragTo(list1);
    await expect(list3.locator('#card1')).toHaveCount(0);
    await expect(list1.locator('.card')).toHaveText(['Buy Groceries', 'Wash Dishes']);
  });

  test('moves all cards into Done list', async ({ page }) => {
    const list1 = page.locator('#list1');
    const list2 = page.locator('#list2');
    const list3 = page.locator('#list3');

    await page.locator('#card1').dragTo(list3);
    await page.locator('#card2').dragTo(list3);
    await page.locator('#card3').dragTo(list3);

    await expect(list1.locator('.card')).toHaveCount(0);
    await expect(list2.locator('.card')).toHaveCount(0);
    await expect(list3.locator('.card')).toHaveText([
      'Wash Dishes',
      'Buy Groceries',
      'Learn to code',
    ]);
  });

  test('reorders a card within the same list by dropping it onto the list', async ({ page }) => {
    const list1 = page.locator('#list1');
    const card1 = page.locator('#card1');

    // Dropping card1 onto its own list appends it to the end
    await card1.dragTo(list1);

    await expect(list1.locator('.card')).toHaveText(['Buy Groceries', 'Wash Dishes']);
  });

  test('clears "over" class after drop and logs drag end', async ({ page }) => {
    const consoleMessages = [];
    page.on('console', (msg) => {
      consoleMessages.push(msg.text());
    });

    const card1 = page.locator('#card1');
    const list3 = page.locator('#list3');

    await card1.dragTo(list3);

    await expect(list3).not.toHaveClass(/\bover\b/);
    await expect(list3.locator('#card1')).toBeVisible();
    expect(consoleMessages).toContain('Drag ended');
  });

  test('applies and removes "over" highlight class during dragenter and dragleave', async ({ page }) => {
    const list3 = page.locator('#list3');

    await list3.dispatchEvent('dragenter');
    await expect(list3).toHaveClass(/\bover\b/);

    await list3.dispatchEvent('dragleave');
    await expect(list3).not.toHaveClass(/\bover\b/);
  });
});
