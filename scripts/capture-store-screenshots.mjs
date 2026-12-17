// Captures real Chrome Web Store screenshots by recording a live walkthrough on Wikipedia.
// Usage: node scripts/capture-store-screenshots.mjs
// Then:  python scripts/store_assets.py
import { chromium } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const extPath = resolve(here, '../extension');
const outDir = resolve(here, '../tests/e2e/output');
mkdirSync(outDir, { recursive: true });

function findChromiumExecutable() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  try {
    const p = chromium.executablePath();
    if (p && existsSync(p)) return p;
  } catch {}
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const base = join(localAppData, 'ms-playwright');
    if (existsSync(base)) {
      const dirs = readdirSync(base)
        .filter((d) => /^chromium-\d+$/.test(d))
        .sort()
        .reverse();
      for (const dir of dirs) {
        for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
          const candidate = join(base, dir, rel);
          if (existsSync(candidate)) return candidate;
        }
      }
    }
  }
  return undefined;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const userDataDir = mkdtempSync(join(tmpdir(), 'guide-store-'));
const executablePath = findChromiumExecutable();

const ctx = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  executablePath,
  viewport: null,
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`]
});

// Suppress seasonal Wikipedia fundraising banners on both www.wikipedia.org and en.wikipedia.org.
const bannerSelectors = '.banner-overlay, .banner--visible, [id^="portalBanner"], .banner-container, .portal-banner, .frb, #centralNotice, #siteNotice, .cn-fundraising, [class*="fundraising"]';
await ctx.addInitScript((sels) => {
  const hide = () => {
    if (!document.getElementById('__hide-wiki-banners')) {
      const style = document.createElement('style');
      style.id = '__hide-wiki-banners';
      style.textContent = `${sels} { display: none !important; }`;
      (document.head || document.documentElement).appendChild(style);
    }
    document.querySelectorAll(sels).forEach((el) => el.remove());
  };
  if (document.documentElement) hide();
  document.addEventListener('DOMContentLoaded', hide);
  window.addEventListener('load', hide);
}, bannerSelectors);

let failed = false;
try {
  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  const extUrl = (p) => `chrome-extension://${extId}/${p}`;

  const panel = await ctx.newPage();
  await panel.setViewportSize({ width: 400, height: 800 });
  await panel.goto(extUrl('sidepanel/sidepanel.html'));
  await panel.waitForSelector('#idle-view:not([hidden])');

  const pageEvent = ctx.waitForEvent('page', (p) => p.url().includes('wikipedia.org'));
  const windowId = await sw.evaluate(
    async (url) => (await chrome.windows.create({ url, focused: true, width: 920, height: 900 })).id,
    'https://www.wikipedia.org/'
  );
  const site = await pageEvent;
  await site.waitForLoadState('networkidle');
  await site.setViewportSize({ width: 880, height: 800 });
  await sleep(600);

  const hideBanners = async () => {
    await site.evaluate((sels) => {
      document.querySelectorAll(sels).forEach((el) => el.remove());
      document.body.classList.remove('banner-visible');
      document.body.style.overflow = '';
    }, bannerSelectors);
  };
  await hideBanners();
  await sleep(300);

  const getGuideFromPanel = () => panel.evaluate(async () => {
    const db = await import('/lib/db.js');
    const [g] = await db.listGuides();
    return g;
  });

  const waitSteps = async (count, label) => {
    for (let i = 0; i < 80; i++) {
      const g = await getGuideFromPanel();
      if (g && g.steps.length === count) return g;
      await sleep(150);
    }
    const g = await getGuideFromPanel();
    throw new Error(`${label}: expected ${count} steps, got ${g?.steps.length}: ${g?.steps.map((s) => s.title).join(' | ')}`);
  };

  const start = await panel.evaluate(
    (winId) => chrome.runtime.sendMessage({
      type: 'START',
      windowId: winId,
      title: 'Switch Wikipedia to Dark mode'
    }),
    windowId
  );
  if (!start?.ok) throw new Error(start?.error || 'Failed to start recording');
  await waitSteps(1, 'initial Wikipedia step');
  await panel.waitForSelector('#rec-view:not([hidden])');

  // Step 2: type search term in Wikipedia search box
  await site.click('#searchInput');
  await waitSteps(2, 'search input click');
  await site.keyboard.type('World Wide Web', { delay: 30 });
  await sleep(300);

  // Step 3: click Search button -> opens World Wide Web article
  await Promise.all([
    site.waitForURL(/en\.wikipedia\.org\/wiki\/World_Wide_Web/, { timeout: 20000 }),
    site.click('button[type="submit"]')
  ]);
  await site.waitForLoadState('networkidle');
  await site.setViewportSize({ width: 880, height: 800 });
  await hideBanners();
  await waitSteps(3, 'search submit');
  await sleep(800);
  await hideBanners();

  // Step 4: open Appearance menu
  await site.click('#vector-appearance-dropdown-checkbox');
  await waitSteps(4, 'appearance menu click');
  await sleep(500);

  // Step 5: select Dark theme
  const darkLabel = site.locator('label[for*="skin-client-pref-skin-theme-value-night"]').first();
  await darkLabel.waitFor({ state: 'visible', timeout: 10000 });
  await darkLabel.click();
  const guide = await waitSteps(5, 'dark mode click');
  await sleep(700);
  console.log('Recorded steps:', guide.steps.map((s) => s.title));

  // Capture raw site + side panel for screenshot-1-recording.png
  await site.screenshot({ path: join(outDir, 'store-raw-site.png'), clip: { x: 0, y: 0, width: 880, height: 800 } });
  await panel.screenshot({ path: join(outDir, 'store-raw-panel.png'), clip: { x: 0, y: 0, width: 400, height: 800 } });

  // Finish recording and open review editor
  const reviewEvent = ctx.waitForEvent('page', (p) => p.url().includes('review/review.html'));
  await panel.click('#btn-stop');
  const review = await reviewEvent;
  await review.setViewportSize({ width: 1280, height: 800 });
  await review.waitForSelector('#step-editor:not([hidden])');
  await review.waitForFunction((n) => document.querySelectorAll('#step-list .step-item').length >= n, guide.steps.length);

  // Select Step 4 (opening the Appearance menu on the World Wide Web article) so the highlight box sits cleanly in view.
  await review.locator('#step-list .step-item').nth(3).click();
  await sleep(400);
  await review.fill('#ed-desc', 'Open the Appearance menu in the top bar to change text size, width, or color theme.');
  await review.evaluate(() => document.activeElement?.blur());
  await sleep(400);

  await review.screenshot({ path: join(outDir, 'store-raw-review.png') });
  console.log('Captured store-raw-site.png, store-raw-panel.png, store-raw-review.png');
} catch (err) {
  failed = true;
  console.error('Capture failed:', err);
} finally {
  await ctx.close();
  rmSync(userDataDir, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}
