import { expect, test } from '@playwright/test';

test.describe('SQL kata', () => {
  test('Q05 joins: a LEFT JOIN pads unmatched rows with NULL; a right answer brings the next challenge', async ({ page }) => {
    await page.goto('/#/code/sql/kata/Q05');
    const kata = page.locator('[data-testid="sql-kata"][data-kata="Q05"]');
    await expect(kata).toBeVisible();
    await expect(kata.getByTestId('sql-kata-task')).toContainText("hostname with its owner's username");

    // Try a LEFT JOIN first: every device is kept, the ones with no owner are padded with NULL.
    const editor = kata.getByTestId('sql-editor');
    await editor.fill('SELECT d.hostname, u.username\nFROM devices d\nLEFT JOIN users u ON u.id = d.owner_id;');
    await kata.getByTestId('sql-run').click();
    await expect(kata.getByTestId('sql-result-count')).toHaveText('15 rows');
    await expect(kata.getByTestId('sql-kata-flash')).toContainText('LEFT JOIN also keeps rows with no partner');

    // Open the JOIN stage of "How it ran".
    await kata.locator('[data-testid="sql-pipeline"] button[data-stage="join"]').click();
    const join = kata.getByTestId('sql-stage-join');
    await expect(join).toBeVisible();
    const unmatched = join.locator('tr[data-state="unmatched"]');
    await expect(unmatched).toHaveCount(5);
    await expect(unmatched.first()).toContainText('lab-ws-05');
    await expect(unmatched.first()).toContainText('NULL');
    await expect(unmatched.first()).toContainText('no match');

    // Solve with a plain JOIN (Ctrl+Enter runs); the next challenge follows on its own.
    await editor.fill('SELECT d.hostname, u.username\nFROM devices d\nJOIN users u ON u.id = d.owner_id;');
    await editor.press('Control+Enter');
    await expect(kata.getByTestId('sql-kata-flash')).toContainText('✓');
    await expect(kata.getByTestId('sql-kata-task')).toContainText('How many rows come out of the LEFT JOIN?');

    // The page itself never scrolls sideways: wide tables scroll inside their own box.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('the free lab runs any query and links to the katas', async ({ page }) => {
    await page.goto('/#/code/sql');
    const lab = page.getByTestId('sql-free-lab');
    await expect(lab).toBeVisible();
    await lab.getByTestId('sql-run').click();
    await expect(lab.getByTestId('sql-result-count')).toHaveText('3 rows');
    await lab.getByTestId('sql-play-katas').click();
    await expect(page).toHaveURL(/#\/code\/sql\/kata\/Q01/);
    await expect(page.getByTestId('sql-kata')).toBeVisible();
  });
});
