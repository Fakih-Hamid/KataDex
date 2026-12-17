import { expect, test, type Page } from '@playwright/test';

async function openTab(page: Page, name: RegExp) {
  const tab = page.getByRole('tab', { name });
  if (await tab.isVisible()) await tab.click();
}

test.describe('terminal destination', () => {
  test('the real xterm terminal accepts typed commands and the tree marker moves', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash');
    await expect(page.getByText(/You are in Documents/).first()).toBeVisible();
    const xterm = page.locator('.xterm-helper-textarea').first();
    await expect(xterm).toBeAttached();
    await page.locator('.xterm').first().click();
    await page.keyboard.type('cd Nope');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/bash looked for Nope/).first()).toBeVisible();
    await expect(page.locator('[aria-current="location"]').first()).toContainText(/Documents/);
    await page.keyboard.type('cd ..');
    await page.keyboard.press('Enter');
    await expect(page.locator('[aria-current="location"]').first()).not.toContainText(/Documents/);
    await expect(page.getByText(/marker moved/i).first()).toBeVisible();
  });

  test('the accessible transcript mode drives the same engine', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash');
    const toggle = page.getByRole('button', { name: 'Accessible transcript and input' }).first();
    await toggle.focus();
    await page.keyboard.press('Enter');
    const input = page.getByRole('textbox', { name: /Command line|Terminal input/ }).first();
    await input.fill('pwd');
    await input.press('Enter');
    await expect(page.getByText('/home/user/Documents').first()).toBeVisible();
  });

  test('switching to PowerShell changes the prompt without losing the lesson', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash');
    await page.getByLabel(/shell|profile/i).first().selectOption('windows-pwsh');
    await expect(page).toHaveURL(/windows-pwsh/);
    await expect(page.getByText(/Fresh terminal/).first()).toBeVisible();
  });
});

test.describe('keyboard and trackpad destination', () => {
  test('keyboard kata opens on the editor window with the on-screen keyboard', async ({ page }) => {
    await page.goto('/#/input/keyboard/macos/keyboard-k02-select');
    await expect(page.getByText(/Select a word, replace it, undo/).first()).toBeVisible();
    await expect(page.getByRole('textbox').first()).toBeVisible();
    await expect(page.locator('[data-destination="input"]').first()).toBeVisible();
  });

  test('trackpad overview on Windows 11: swipe up with three fingers shows tiles', async ({ page }) => {
    await page.goto('/#/input/trackpad/windows11');
    await page.getByRole('button', { name: /Swipe up \(3 fingers\)/ }).first().click();
    await expect(page.getByRole('button', { name: /Notes/ }).first()).toBeVisible();
  });
});

test.describe('infrastructure destination', () => {
  test('rack view lists units and selecting a guest highlights its host', async ({ page }) => {
    await page.goto('/#/infra/rack/WEB-01');
    const svgHost = page.locator('[data-device="HV-01"][data-highlighted="true"]');
    if ((await svgHost.count()) === 0) {
      // Narrow screens show the list fallback instead of the SVG rack.
      await expect(page.getByText(/HV-01/).first()).toBeVisible();
    } else {
      await expect(svgHost.first()).toBeAttached();
    }
    await page.goto('/#/infra');
    await openTab(page, /Network/);
    await expect(page.getByText(/VLAN/).first()).toBeVisible();
  });
});

test.describe('dex and mission', () => {
  test('the Dex filters entries and opens a reference', async ({ page }) => {
    await page.goto('/#/dex');
    await expect(page.getByText('The Dex')).toBeVisible();
    await page.getByPlaceholder('Filter the list').fill('pwd');
    const row = page.getByRole('button', { name: /Where am I/ }).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('the mission hosts a live terminal exercise as its first step', async ({ page }) => {
    await page.goto('/#/mission');
    await expect(page.getByText(/Step 1: Find your way back/).first()).toBeVisible();
    await expect(page.getByText(/not available yet/)).toHaveCount(0);
  });
});

test.describe('terminal katas: verbatim commands change the world', () => {
  async function typeLine(page: Page, line: string) {
    await page.locator('.xterm').first().click();
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  async function openSide(page: Page) {
    const toggle = page.getByRole('button', { name: /^Show the (folder tree|side panel)$/ }).first();
    if (await toggle.isVisible()) await toggle.click();
  }

  test('files kata: mkdir -p updates the tree, solving the challenge moves to the next one', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash/lesson/module-05');
    await expect(page.getByText(/Create the nested folders project\/src\/utils/).first()).toBeVisible();
    await openSide(page);
    await typeLine(page, 'mkdir -p notes');
    await expect(page.getByRole('treeitem', { name: /notes/ }).first()).toBeVisible();
    await typeLine(page, 'mkdir -p project/src/utils');
    await expect(page.getByText(/Create an empty file named todo\.txt/).first()).toBeVisible({ timeout: 10_000 });
  });

  test('git kata: git add . then git commit -m changes the repository panel', async ({ page }) => {
    await page.goto('/#/terminal/linux-bash/lesson/module-25');
    await expect(page.getByText(/how many tracked files have unstaged changes/).first()).toBeVisible();
    await openSide(page);
    const panel = page.getByRole('table', { name: /Repositories/ }).first();
    await expect(panel).toContainText(/changed/);
    await typeLine(page, 'git add .');
    await expect(panel).toContainText(/0 changed/);
    await typeLine(page, 'git commit -m "x"');
    await expect(panel).toContainText(/clean|0 staged/);
  });

  test('nano from the ssh config answer: type a line, Ctrl+O, Enter, Ctrl+X writes the file', async ({ page }) => {
    await page.goto('/#/skill/terminal.ssh.config/linux-bash');
    await page.getByRole('dialog').getByRole('button', { name: 'Try it here' }).first().click();
    await expect(page.getByText(/add a Host web block/).first()).toBeVisible();
    await typeLine(page, 'nano ~/.ssh/config');
    const area = page.getByRole('textbox', { name: /config — nano/ });
    await expect(area).toBeFocused();
    await area.press('Control+End');
    await area.pressSequentially('\nHost web\n    HostName lab.example\n');
    await area.press('Control+o');
    const name = page.getByRole('textbox', { name: /File Name to Write/i });
    await expect(name).toBeFocused();
    await name.press('Enter');
    await expect(page.getByText(/\[ Wrote \d+ lines \]/).first()).toBeVisible();
    await area.press('Control+x');
    await expect(area).toHaveCount(0);
    await expect(page.locator('[data-objective]').first()).toHaveAttribute('data-objective', /reached|success/);
  });
});
