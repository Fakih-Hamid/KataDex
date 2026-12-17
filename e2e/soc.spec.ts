import { expect, test } from '@playwright/test';

test.describe('SOC: three alerts, two changes', () => {
  test('selecting an alert highlights its source row, filtering narrows the evidence, timeline opens', async ({ page }) => {
    await page.goto('/#/soc');
    await expect(page.getByText(/How many changes actually happened/)).toBeVisible();
    const evidenceTab = page.getByRole('tab', { name: 'Evidence' });
    const narrow = await evidenceTab.isVisible();
    await page.getByRole('button', { name: 'Select alert A1' }).click();
    await expect(page.locator('[data-row-id="R1"][data-highlight="alert"]')).toHaveCount(1);
    if (narrow) await evidenceTab.click();
    await page.getByRole('button', { name: 'More filters' }).click();
    await page.getByLabel(/Archive/).first().check();
    await expect(page.getByTestId('soc-summary')).toContainText('1 rows remain');
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.getByTestId('soc-summary')).toContainText('3 rows remain');
    await page.getByRole('button', { name: 'Timeline' }).click();
    await expect(page.getByText(/E41/).first()).toBeVisible();
  });

  test('a text query with a syntax error explains itself instead of guessing', async ({ page }) => {
    await page.goto('/#/soc');
    const evidenceTab = page.getByRole('tab', { name: 'Evidence' });
    if (await evidenceTab.isVisible()) await evidenceTab.click();
    const box = page.getByPlaceholder(/asset = FILE-01/);
    await box.fill('asset == FILE-01 and and');
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('soc-summary')).toContainText('3 rows remain');
  });

  test('the model answer stays hidden until requested and the decide form grades', async ({ page }) => {
    await page.goto('/#/soc');
    const notebookTab = page.getByRole('tab', { name: 'Notebook' });
    if (await notebookTab.isVisible()) await notebookTab.click();
    await page.getByRole('tab', { name: 'Decide' }).click();
    await expect(page.getByText(/model answer/i).first()).toBeVisible();
    await expect(page.getByText(/Graded against the original case key/)).toHaveCount(0);
  });
});
