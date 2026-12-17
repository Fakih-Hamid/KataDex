import { expect, test } from '@playwright/test';

test.describe('SOC kata: triage an alert queue', () => {
  test('order the cases by policy, see the flash, then the next challenge appears', async ({ page }) => {
    await page.goto('/#/soc/kata/S02');
    const task = page.getByTestId('soc-kata-task');
    await expect(task).toHaveText(/Order the three cases by the written policy/);
    await expect(page.getByTestId('soc-drill-console')).toBeVisible();

    // Arrival order first: the grader names the confusion and the challenge stays.
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByTestId('soc-kata-flash')).toContainText('Arrival order');
    await expect(task).toHaveText(/Order the three cases/);

    // K-2 (score 9), K-3 (4), K-1 (1).
    await page.getByRole('button', { name: 'Move up: K-2' }).click();
    await page.getByRole('button', { name: 'Move up: K-3' }).click();
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByTestId('soc-kata-flash')).toContainText('✓');

    await expect(task).toHaveText(/Pick the two facts that justify opening K-2 first/);
    await expect(page.getByRole('button', { name: 'Pick F1' })).toBeVisible();
  });

  test('the case workbench stays available as free exploration', async ({ page }) => {
    await page.goto('/#/soc/kata/S05');
    await page.getByRole('link', { name: 'Free exploration' }).click();
    await expect(page.getByText(/How many changes actually happened/)).toBeVisible();
  });
});
