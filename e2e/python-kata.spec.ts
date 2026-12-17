import { expect, test } from '@playwright/test';

test.describe('Python kata: lists and loops', () => {
  test('step through the starter, solve the first challenge, see the flash and the next challenge', async ({ page }) => {
    await page.goto('/#/code/python/kata/P03');
    const task = page.getByTestId('py-kata-task');
    await expect(task).toHaveText(/Make squares end as \[1, 4, 9, 16\]/);

    // Running the untouched starter only draws it: the list object appears, nothing is graded.
    await page.getByTestId('py-run').click();
    await expect(page.getByTestId('py-kata-flash')).toContainText('starting code');
    const list = page.locator('[data-testid="py-object"][data-object-type="list"]');
    await expect(list).toBeVisible();
    await expect(list).toContainText('squares');

    // Step back through the trace: the current line is flagged in the gutter.
    const stepText = page.getByTestId('py-step-text');
    const end = await stepText.textContent();
    await page.getByTestId('py-step-back').click();
    await expect(stepText).not.toHaveText(end ?? '');
    await expect(page.getByTestId('py-current-line')).toBeVisible();

    // Fix the loop body and run again.
    const editor = page.getByTestId('py-editor');
    await editor.fill('squares = []\nfor n in range(1, 5):\n    squares.append(n * n)\nprint(squares)\n');
    await page.getByTestId('py-run').click();
    await expect(page.getByTestId('py-kata-flash')).toContainText('✓');
    await expect(page.getByTestId('py-output')).toContainText('[1, 4, 9, 16]');
    await expect(list.locator('li')).toHaveCount(4);

    await expect(task).toHaveText(/Predict: what does this loop print\?/);
    await expect(page.getByTestId('py-option').first()).toBeVisible();
  });

  test('the page never scrolls sideways, and the free lab is one link away', async ({ page }) => {
    await page.goto('/#/code/python/kata/P03');
    await expect(page.getByTestId('py-kata-task')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.getByTestId('py-free-lab-link').click();
    await expect(page.getByTestId('py-free-lab')).toBeVisible();
    await page.getByTestId('py-run').click();
    await expect(page.locator('[data-testid="py-object"] [class*="sharedTag"]').first()).toBeVisible();
  });

  test('"Try it here" on a Python answer opens the scene in the lab', async ({ page }) => {
    await page.goto('/#/skill/python.list.alias/python-lab');
    await page.getByRole('dialog').getByRole('button', { name: 'Try it here' }).first().click();
    await expect(page.getByTestId('py-exercise')).toBeVisible();
    await page.locator('[data-testid="py-option"][data-correct="true"]').click();
    await expect(page.getByTestId('py-kata-flash')).toContainText('✓');
    await expect(page.locator('[data-testid="py-object"][data-object-type="list"]').first()).toBeVisible();
  });
});
