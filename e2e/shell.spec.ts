import { expect, test } from '@playwright/test';

test.describe('shell: look up, reference, review, progress', () => {
  test('first visit shows one big Play button and the map; Play opens the first level, the header Play too', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'KataDex' })).toBeVisible();
    await expect(page.locator('a[aria-current="step"]')).toHaveCount(1);
    await page.getByTestId('play-next').click();
    await expect(page).toHaveURL(/#\/terminal\/.*terminal-02-navigate/);
    await expect(page.getByRole('combobox', { name: /what do you want to do/i })).toBeVisible();
    await page.getByTestId('header-play').click();
    await expect(page).toHaveURL(/terminal-02-navigate/);
  });

  test('intent search answers a French query and an English one, accents ignored', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash');
    const box = page.getByRole('combobox', { name: /what do you want to do/i });
    await box.fill('remonter d un dossier');
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(page.getByRole('option').first()).toContainText(/up one folder|parent/i);
    await box.fill('where am I');
    await expect(page.getByRole('option').first()).toContainText(/where am i|location/i);
  });

  test('literal syntax matches and the profile label is shown', async ({ page }) => {
    await page.goto('/#/terminal/windows-pwsh');
    await page.getByRole('combobox', { name: /what do you want to do/i }).fill('Get-Location');
    await expect(page.getByRole('option').first()).toContainText(/PowerShell 7/);
  });

  test('unknown query gives no silent substitute, only suggestions', async ({ page }) => {
    await page.goto('/#/terminal');
    await page.getByRole('combobox', { name: /what do you want to do/i }).fill('make coffee');
    await expect(page.getByText(/No matching action/)).toBeVisible();
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(0);
  });

  test('ambiguous query shows several meanings', async ({ page }) => {
    await page.goto('/#/terminal');
    await page.getByRole('combobox', { name: /what do you want to do/i }).fill('go back');
    await expect(page.getByText(/Several meanings/)).toBeVisible();
  });

  test('bookmarkable reference route opens the drawer and switching profiles changes the answer', async ({ page }) => {
    await page.goto('/#/skill/terminal.nav.parent/linux-bash');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('cd ..').first()).toBeVisible();
    await dialog.getByRole('tab', { name: 'PowerShell 7' }).click();
    await expect(dialog.getByText(/Set-Location/).first()).toBeVisible();
  });

  test('review with no history offers a fresh mixed session and never a countdown', async ({ page }) => {
    await page.goto('/#/review');
    await expect(page.getByText(/No streaks|no countdown/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'One question' }).click();
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByText('1 / 1', { exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toHaveCount(0);
  });

  test('progress page shows level 1 and no badges without history', async ({ page }) => {
    await page.goto('/#/progress');
    await expect(page.getByText('Curious').first()).toBeVisible();
    await expect(page.getByText('0 XP').first()).toBeVisible();
  });

  test('map lists 82 modules without placeholder playable screens', async ({ page }) => {
    await page.goto('/#/map');
    await expect(page.locator('[data-module]')).toHaveCount(82);
  });
});

test.describe('shell: accessibility and layout', () => {
  for (const path of ['/#/terminal', '/#/input/keyboard', '/#/code/python', '/#/code/sql', '/#/infra', '/#/soc', '/#/review', '/#/progress', '/#/mission', '/#/map']) {
    test(`no page-level horizontal scroll on ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test('keyboard only: skip link, search, open a reference with Enter, close with Escape', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: /skip to the workspace/i })).toBeFocused();
    await page.getByRole('combobox', { name: /what do you want to do/i }).focus();
    await page.keyboard.type('where am i');
    await expect(page.getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('reduced motion does not break the progress page or toasts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/#/progress');
    await expect(page.getByText('Curious').first()).toBeVisible();
  });
});
