#!/usr/bin/env node
/**
 * Regenerates the README screenshots from a running KataDex (default http://localhost:5173).
 * Usage: npm run dev, then: node scripts/screenshots.mjs [baseUrl]
 * A fresh browser profile is used, so no local progress appears in the images.
 */
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:5173';
const out = new URL('../docs/images/', import.meta.url);

/** Scroll so the element sits just under the sticky header. */
async function reveal(page, testId) {
  await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    const head = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
    if (el) window.scrollBy(0, el.getBoundingClientRect().top - head - 16);
  }, testId);
}

const shots = [
  { name: 'home', path: '/#/', wait: '[data-testid="play-next"]' },
  { name: 'terminal', path: '/#/terminal/linux-bash/lesson/module-05', wait: '.xterm', type: 'mkdir -p project/src/utils' },
  { name: 'keyboard', path: '/#/input/keyboard/windows11/k06', wait: '[role="application"], [role="textbox"]' },
  {
    name: 'python',
    path: '/#/code/python',
    wait: '[data-testid="py-lab"]',
    act: async (page) => {
      await page.getByTestId('py-editor').first().fill('team = ["user01", "user02"]\nsame = team\nsame.append("user03")\nprint(team)\n');
      await page.getByTestId('py-run').first().click();
      await page.waitForTimeout(300);
      await reveal(page, 'py-editor');
    },
  },
  {
    name: 'sql',
    path: '/#/code/sql/kata/Q05',
    wait: '[data-testid="sql-kata"]',
    act: async (page) => {
      await page.getByTestId('sql-editor').first().fill('SELECT d.hostname, u.username\nFROM devices d\nLEFT JOIN users u ON u.id = d.owner_id;');
      await page.getByTestId('sql-run').first().click();
      await page.locator('[data-testid="sql-pipeline"] button[data-stage="join"]').first().click();
      await page.waitForTimeout(300);
      await reveal(page, 'sql-pipeline');
    },
  },
  { name: 'infra', path: '/#/infra/kata/I06', wait: 'text=Active Directory Users and Computers' },
  { name: 'soc', path: '/#/soc/kata/S02', wait: 'main' },
];

const browser = await chromium.launch();
for (const s of shots) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.goto(base + s.path);
  await page.locator(s.wait).first().waitFor({ timeout: 15000 });
  if (s.act) await s.act(page);
  if (s.type) {
    await page.locator('.xterm').first().click();
    await page.keyboard.type(s.type);
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(s.type ? 400 : 800);
  await page.screenshot({ path: fileURLToPath(new URL(`${s.name}.png`, out)) });
  console.log(`docs/images/${s.name}.png`);
  await page.close();
}
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, reducedMotion: 'reduce' });
await phone.goto(base + '/#/');
await phone.locator('[data-testid="play-next"]').waitFor();
await phone.screenshot({ path: fileURLToPath(new URL('mobile.png', out)) });
console.log('docs/images/mobile.png');
await browser.close();
