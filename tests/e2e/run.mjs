// End-to-end check: loads the unpacked extension in Chromium, records a guide on a
// local fixture page, then exercises the review page and every export.
// Usage: node tests/e2e/run.mjs   (HEADED=1 to watch, CHROMIUM_PATH to pick a browser)
import { chromium } from 'playwright';
import http from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const extPath = resolve(here, '../../extension');
const outDir = resolve(here, 'output');
mkdirSync(outDir, { recursive: true });

const webhookBodies = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/webhook')) {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      webhookBodies.push(JSON.parse(body));
      res.writeHead(202);
      res.end();
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(readFileSync(join(here, 'fixture.html')));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const userDataDir = mkdtempSync(join(tmpdir(), 'guide-e2e-'));
const ctx = await chromium.launchPersistentContext(userDataDir, {
  headless: !process.env.HEADED,
  executablePath: process.env.CHROMIUM_PATH || undefined,
  viewport: { width: 1280, height: 800 },
  acceptDownloads: true,
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`]
});

const errors = [];
const watch = (page, label) => {
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${label}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;

try {
  let sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  const extId = new URL(sw.url()).host;
  const extUrl = (p) => `chrome-extension://${extId}/${p}`;
  console.log('extension id', extId);

  // The toolbar icon must open the recorder in the side panel, not a popup or window.
  const panelSetup = await sw.evaluate(async () => ({
    behavior: await chrome.sidePanel.getPanelBehavior(),
    options: await chrome.sidePanel.getOptions({})
  }));
  assert.equal(panelSetup.behavior.openPanelOnActionClick, true);
  assert.equal(panelSetup.options.path, 'sidepanel/sidepanel.html');
  assert.equal(panelSetup.options.enabled, true);

  // Side panel UI opened as a normal tab acts as the controller.
  const panel = await ctx.newPage();
  watch(panel, 'panel');
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(extUrl('sidepanel/sidepanel.html'));
  await panel.waitForSelector('#idle-view:not([hidden])');

  const pageEvent = ctx.waitForEvent('page', (p) => p.url().startsWith(base));
  const windowId = await sw.evaluate(async (url) => (await chrome.windows.create({ url, focused: true, width: 1280, height: 800 })).id, `${base}/process`);
  const site = await pageEvent;
  await site.waitForLoadState('load');

  const getGuideFromPanel = () => panel.evaluate(async () => {
    const db = await import('/lib/db.js');
    const [g] = await db.listGuides();
    return g;
  });
  const waitSteps = async (n, label) => {
    for (let i = 0; i < 60; i++) {
      const g = await getGuideFromPanel();
      if (g && g.steps.length === n) return g;
      await sleep(150);
    }
    const g = await getGuideFromPanel();
    throw new Error(`${label}: expected ${n} steps, got ${g?.steps.length}: ${g?.steps.map((s) => s.title).join(' | ')}`);
  };

  // NO_HOLD=1 disables click holding to confirm the pre-click screenshot check catches the problem.
  if (process.env.NO_HOLD) await panel.evaluate(() => chrome.storage.local.set({ settings: { holdClicks: false } }));
  const start = await panel.evaluate((windowId) => chrome.runtime.sendMessage({ type: 'START', windowId, title: 'Add a step to the Web App process' }), windowId);
  assert.ok(start.ok, start.error);
  await waitSteps(1, 'initial page step');
  await panel.waitForSelector('#rec-view:not([hidden])');

  await site.click('#tab-process');
  await waitSteps(2, 'tab click');
  await site.click('#add-step');
  await waitSteps(3, 'button click');
  // The screenshot must show the page before the click took effect: the form (and its
  // blue Save button) only appears after "Add Step" is clicked.
  const saveBox = await site.locator('#save').boundingBox();
  const pixel = await panel.evaluate(async ({ x, y }) => {
    const db = await import('/lib/db.js');
    const [g] = await db.listGuides();
    const step = g.steps[2];
    const bmp = await createImageBitmap(await db.getImage(step.imageId));
    const scale = bmp.width / step.viewport.w;
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    return Array.from(ctx.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data);
  }, { x: saveBox.x + saveBox.width / 2, y: saveBox.y + saveBox.height / 2 });
  const isBlue = pixel[2] > 180 && pixel[0] < 90;
  assert.ok(!isBlue, `"Add Step" screenshot was taken after the click (pixel ${pixel})`);
  await site.click('#step-name');
  await waitSteps(4, 'field click');
  await site.keyboard.type('Run DB migrations');
  await site.click('#env'); // flushes the typed value first, then records the select click
  await waitSteps(5, 'typed value merged, env click');
  await site.keyboard.press('ArrowDown');
  await site.keyboard.press('Enter');
  await sleep(1200);
  await site.click('#api-key');
  await site.keyboard.type('supersecret');
  await site.click('#save');
  let guide = await waitSteps(7, 'password + save');
  console.log('recorded:', guide.steps.map((s) => s.title));
  if (process.env.STORE_ASSETS) {
    await sleep(500);
    await site.screenshot({ path: join(outDir, 'store-raw-site.png'), clip: { x: 0, y: 0, width: 880, height: 800 } });
    await panel.screenshot({ path: join(outDir, 'store-raw-panel.png'), clip: { x: 0, y: 0, width: 400, height: 800 } });
  }

  assert.match(guide.steps[0].title, /^Open "Deployment process/);
  assert.equal(guide.steps[1].title, 'Open the "Process" tab');
  assert.equal(guide.steps[2].title, 'Click the "Add Step" button');
  assert.equal(guide.steps[3].title, 'Type "Run DB migrations" in "Step name"');
  assert.match(guide.steps[4].title, /Environment/);
  assert.equal(guide.steps[5].title, 'Enter the value in "API key"');
  assert.equal(guide.steps[6].title, 'Click the "Save" button');
  assert.ok(!JSON.stringify(guide).includes('supersecret'), 'password must never be stored');
  assert.ok(guide.steps.every((s) => s.imageId), 'every recorded step has a screenshot');

  // Pause: clicks are ignored.
  await panel.click('#btn-pause');
  await panel.waitForSelector('#rec-pill.paused');
  await site.click('#tab-vars');
  await sleep(1000);
  await waitSteps(7, 'paused click ignored');
  await panel.click('#btn-pause');
  await panel.waitForSelector('#rec-pill.recording');

  // Manual screenshot and note.
  await panel.click('#btn-snapshot');
  await waitSteps(8, 'snapshot');
  await panel.click('#btn-note');
  await panel.fill('#note-title', 'Wait for the release to be created');
  await panel.fill('#note-desc', 'It can take a minute.');
  await panel.click('#note-dialog button[value="ok"]');
  guide = await waitSteps(9, 'note');

  // Insert after step 2, then re-record the note step.
  await panel.locator('.step-item').nth(1).getByRole('button', { name: 'Insert after' }).click();
  await panel.waitForSelector('#position-banner:not([hidden])');
  await site.click('#tab-vars');
  guide = await waitSteps(10, 'insert after');
  assert.equal(guide.steps[2].title, 'Open the "Variables" tab');

  await panel.locator('.step-item').last().getByRole('button', { name: 'Re-record' }).click();
  await panel.waitForSelector('#position-banner:not([hidden])');
  await site.click('nav a[href="#projects"]');
  await sleep(1500);
  guide = await waitSteps(10, 're-record');
  assert.equal(guide.steps[9].title, 'Click the "Projects" link');

  // Delete a step from the recorder.
  await panel.locator('.step-item').nth(7).getByRole('button', { name: 'Delete' }).click();
  guide = await waitSteps(9, 'delete');
  await panel.screenshot({ path: join(outDir, 'sidepanel-recording.png'), fullPage: true });

  // Finish: review tab opens.
  const reviewEvent = ctx.waitForEvent('page', (p) => p.url().includes('review/review.html'));
  await panel.click('#btn-stop');
  const review = await reviewEvent;
  watch(review, 'review');
  // Review opens as a new tab in the recording window, not a separate window.
  const reviewTab = await sw.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: chrome.runtime.getURL('review/review.html') + '*' });
    return { windowId: t.windowId, type: (await chrome.windows.get(t.windowId)).type };
  });
  assert.equal(reviewTab.windowId, windowId, 'review tab should open in the recording window');
  assert.equal(reviewTab.type, 'normal');
  await review.setViewportSize({ width: 1280, height: 800 });
  await review.waitForSelector('#step-editor:not([hidden])');
  await review.waitForFunction(() => document.querySelectorAll('#step-list .step-item').length === 9);

  // Edit a title and draw a redaction on step 4.
  await review.locator('#step-list .step-item').nth(3).click();
  await review.fill('#ed-title', 'Name the step "Run DB migrations"');
  await review.fill('#ed-desc', 'Use a descriptive name so the team can find it later.');
  await review.check('input[name="tool"][value="redact"]', { force: true });
  const box = await review.locator('#canvas').boundingBox();
  await review.mouse.move(box.x + 20, box.y + 20);
  await review.mouse.down();
  await review.mouse.move(box.x + 200, box.y + 60, { steps: 5 });
  await review.mouse.up();
  await sleep(800);
  assert.equal(await review.inputValue('#ed-title'), 'Name the step "Run DB migrations"', 'editor must not revert the typed title');
  assert.equal(await review.inputValue('#ed-desc'), 'Use a descriptive name so the team can find it later.');
  await review.screenshot({ path: join(outDir, 'review.png') });

  // Reorder with the move buttons.
  await review.locator('#step-list .step-item').nth(1).hover();
  await review.locator('#step-list .step-item').nth(1).getByRole('button', { name: /Move step 2 down/ }).click();
  await sleep(500);

  guide = await review.evaluate(async (id) => (await import('/lib/db.js')).getGuide(id), new URL(review.url()).searchParams.get('guide'));
  assert.equal(guide.steps[3].title, 'Name the step "Run DB migrations"');
  assert.equal(guide.steps[3].annotations.redactions.length, 1);
  assert.equal(guide.steps[1].title, 'Open the "Variables" tab');
  assert.equal(guide.steps[2].title, 'Open the "Process" tab');

  // File exports.
  const sizes = {};
  for (const kind of ['zip', 'md', 'html', 'json']) {
    const dl = review.waitForEvent('download');
    await review.click(`[data-export="${kind}"]`);
    const d = await dl;
    const file = join(outDir, d.suggestedFilename());
    await d.saveAs(file);
    sizes[kind] = statSync(file).size;
    console.log(`export ${kind}: ${d.suggestedFilename()} (${sizes[kind]} bytes)`);
    assert.ok(sizes[kind] > 1000);
  }
  const json = JSON.parse(readFileSync(join(outDir, 'add-a-step-to-the-web-app-process.guide.json'), 'utf8'));
  assert.equal(json.guide.steps.length, 9);
  assert.ok(json.guide.steps.every((s) => s.annotations.redactions.length === 0), 'redactions are baked into JSON images');

  // PDF / print page.
  // window.print() opens a blocking dialog in headed mode; record the call instead.
  await ctx.addInitScript(() => { window.print = () => { window.__printed = true; }; });
  const printEvent = ctx.waitForEvent('page', (p) => p.url().includes('print/print.html'));
  await review.click('[data-export="pdf"]');
  const print = await printEvent;
  watch(print, 'print');
  await print.waitForFunction(() => document.querySelectorAll('.step').length === 9 && window.__printed === true);
  await print.screenshot({ path: join(outDir, 'print.png') });
  await print.close();

  // Teams: clipboard HTML and webhook.
  const teams = await review.evaluate(async (id) => {
    const db = await import('/lib/db.js');
    const ex = await import('/lib/exporters.js');
    const g = await db.getGuide(id);
    const clip = await ex.buildTeamsClipboard(g);
    return { imgs: (clip.html.match(/<img src="data:image\/jpeg/g) || []).length, text: clip.text.slice(0, 80) };
  }, guide.id);
  assert.equal(teams.imgs, 9);
  await review.click('[data-export="teams"]');
  await review.fill('#teams-webhook', `${base}/webhook`);
  await review.fill('#teams-link', 'https://example.com/guide.html');
  await review.click('#teams-post');
  await review.waitForFunction(() => document.getElementById('toast').textContent.includes('Posted'));
  assert.equal(webhookBodies.length, 1);
  const card = webhookBodies[0].attachments[0].content;
  assert.equal(card.type, 'AdaptiveCard');
  assert.equal(card.actions[0].url, 'https://example.com/guide.html');
  await review.click('#teams-close');

  // Video (small and short to keep the test quick).
  const video = await review.evaluate(async (id) => {
    const db = await import('/lib/db.js');
    const ex = await import('/lib/exporters.js');
    const g = await db.getGuide(id);
    g.steps = g.steps.slice(0, 3);
    const r = await ex.renderVideo(g, { width: 640, height: 360, stepSeconds: 2 });
    const url = URL.createObjectURL(r.blob);
    const v = document.createElement('video');
    v.muted = true;
    v.src = url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video did not load')); });
    v.currentTime = 6.9; // step 2, after the cursor has clicked
    await new Promise((res) => { v.onseeked = res; });
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    const bytes = new Uint8Array(await r.blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { size: r.blob.size, mime: r.mime, ext: r.ext, frame: c.toDataURL('image/png'), b64: btoa(bin) };
  }, guide.id);
  console.log('video:', { size: video.size, mime: video.mime });
  writeFileSync(join(outDir, `video.${video.ext}`), Buffer.from(video.b64, 'base64'));
  writeFileSync(join(outDir, 'video-frame.png'), Buffer.from(video.frame.split(',')[1], 'base64'));
  assert.ok(video.size > 10000);

  // Import the JSON export back through the side panel.
  await panel.reload();
  await panel.waitForSelector('#idle-view:not([hidden])');
  await panel.setInputFiles('#import-file', join(outDir, 'add-a-step-to-the-web-app-process.guide.json'));
  await panel.waitForFunction(() => document.querySelectorAll('.guide-item').length === 2);
  await panel.screenshot({ path: join(outDir, 'sidepanel-library.png'), fullPage: true });

  const relevant = errors.filter((e) => !/favicon/i.test(e));
  if (relevant.length) {
    console.error('Console errors:\n' + relevant.join('\n'));
    failed = true;
  }
  console.log(failed ? 'E2E FAILED' : 'E2E PASSED');
} catch (err) {
  failed = true;
  console.error('E2E FAILED:', err);
  if (errors.length) console.error('Console errors:\n' + errors.join('\n'));
} finally {
  await ctx.close();
  server.close();
  rmSync(userDataDir, { recursive: true, force: true });
  process.exitCode = failed ? 1 : 0;
}
