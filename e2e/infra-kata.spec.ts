import { expect, test } from '@playwright/test';

test.describe('infrastructure kata', () => {
  test('I06 Active Directory: act in the console, answer in the strip, the next challenge appears', async ({ page }) => {
    await page.goto('/#/infra/kata/I06');
    const kata = page.locator('[data-kata="I06"]');
    await expect(kata).toBeVisible();
    await expect(kata.locator('[data-task="infra-i06-ou-group-a"]')).toBeVisible();
    await expect(kata.locator('[data-goal="true"]')).toContainText('helpdesk-01');

    // Act in the simulated console: open OU IT, the account, its Member Of tab.
    await kata.locator('[data-dir-container="OU-IT"]').click();
    await kata.locator('[data-dir-object="helpdesk-01"]').first().click();
    await kata.locator('[data-dir-tab="member-of"]').click();
    await expect(kata.getByRole('tabpanel')).toContainText('GG-Helpdesk');

    // Answer in the strip.
    await kata.locator('[data-choice="group"]').click();
    await expect(kata.locator('[data-flash="true"]')).toContainText('✓');

    // The next challenge follows on its own.
    await expect(kata.locator('[data-task="infra-i06-effective-a"]')).toBeVisible();
    await expect(kata.locator('[data-goal="true"]')).toContainText('Reports');
  });

  test('the lab offers the kata entry and free exploration stays available', async ({ page }) => {
    await page.goto('/#/infra');
    const entry = page.getByTestId('infra-play-kata').first();
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/#\/infra\/kata\/I01/);
    await page.getByRole('link', { name: 'Free exploration' }).first().click();
    await expect(page).toHaveURL(/#\/infra$/);
  });
});
