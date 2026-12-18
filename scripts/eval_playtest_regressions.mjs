import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'eval', 'playtest-regressions');
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const PORT = 4202;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

try {
  await sleep(350);
  browser = await chromium.launch({
    executablePath: ['/usr/bin/chromium', '/usr/bin/google-chrome-stable'].find((p) => fs.existsSync(p)),
    headless: true,
    env: { ...process.env, XDG_CONFIG_HOME: '/tmp/xdg-cfg', XDG_CACHE_HOME: '/tmp/xdg-cache' },
    args: [
      '--no-sandbox',
      '--disable-crash-reporter',
      '--disable-breakpad',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--use-gl=angle',
      '--use-angle=swiftshader',
    ],
  });

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.route('**/api/**', (r) => {
    if (r.request().method() === 'GET') {
      return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
    }
    return r.fulfill({ status: 204, body: '' });
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && !(m.location()?.url ?? '').includes('/api/')) {
      errors.push(m.text());
    }
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-42&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), {
    timeout: 25000,
  });

  // 1. Level 42: dispatching a known dead first move while 1 bay stays open must NOT pop "No Moves Left!"
  await page.evaluate(() => window.__trafficEverywhere.dispatchVehicle('v2'));
  await sleep(1600);
  const lv42NoPrematureModal = await page.evaluate(
    () => !document.body.innerText.includes('No Moves Left'),
  );

  // 2. Level 101 (Endless): extraBay budget must match maxExtraBays and allow unlocking a bay
  await page.evaluate(() => window.__trafficEverywhere.startEndlessLevel(101));
  await page.waitForFunction(() => window.__trafficEverywhere?.levelId === 'level-101', { timeout: 15000 });
  const before101 = await page.evaluate(() => {
    const s = window.__trafficEverywhere.state;
    return { bays: s.bays.length, extraBay: s.boostersRemaining.extraBay, maxExtra: s.maxExtraBays };
  });
  await page.evaluate(() => window.__trafficEverywhere.dispatchAction({ type: 'USE_EXTRA_BAY' }));
  await page.waitForFunction((b) => window.__trafficEverywhere.state.bays.length > b, before101.bays, {
    timeout: 5000,
  });
  const after101Bays = await page.evaluate(() => window.__trafficEverywhere.state.bays.length);
  const lv101ExtraBayOk =
    before101.extraBay === before101.maxExtra && after101Bays === before101.bays + 1;

  // 3. Level 28: ambulance countdown expiry must show "Ambulance Expired!" promptly (< 1500ms)
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-28'));
  await page.waitForFunction(() => window.__trafficEverywhere?.levelId === 'level-28', { timeout: 10000 });
  await page.evaluate(() => window.__trafficEverywhere.setSpeed(2));
  const sol28 = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(50000));
  for (let k = 0; k < 3; k++) {
    await page.evaluate(() => window.__trafficEverywhere.dispatchAction({ type: 'USE_EXTRA_BAY' }));
    await sleep(30);
  }
  const ambId = await page.evaluate(
    () => window.__trafficEverywhere.state.vehicles.find((v) => v.ambulanceCountdown != null)?.id,
  );
  let ambModalLatencyMs = null;
  for (const mv of sol28.moves) {
    if (mv === ambId) continue;
    const isUnb = await page.evaluate((id) => window.__trafficEverywhere.unblocked.includes(id), mv);
    if (!isUnb) continue;
    const prevMove = await page.evaluate(() => window.__trafficEverywhere.moveCount);
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), mv);
    await page
      .waitForFunction((p) => window.__trafficEverywhere.moveCount > p, prevMove, { timeout: 4000 })
      .catch(() => {});
    const st = await page.evaluate(() => ({
      status: window.__trafficEverywhere.state.status,
      reason: window.__trafficEverywhere.state.lossReason,
    }));
    if (st.status === 'lost' && st.reason === 'ambulance_expired') {
      const t0 = Date.now();
      await page.waitForFunction(() => document.body.innerText.includes('Ambulance Expired'), {
        timeout: 5000,
      });
      ambModalLatencyMs = Date.now() - t0;
      break;
    }
    await sleep(35);
  }
  const lv28AmbulancePromptOk = ambModalLatencyMs !== null && ambModalLatencyMs < 1500;

  // 4. Level 1: live HUD timer starts on first move, pauses & resumes via HUD button AND tab visibility, and renders on Clear modal
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-01'));
  await page.waitForFunction(() => window.__trafficEverywhere?.levelId === 'level-01', { timeout: 10000 });
  await page.evaluate(() => window.__trafficEverywhere.setSpeed(2));
  const sol1 = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(20000));

  const wallStart = Date.now();
  // First move starts timer
  await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), sol1.moves[0]);
  await page.waitForFunction(() => window.__trafficEverywhere.moveCount >= 1, { timeout: 4000 });
  await sleep(1200);
  await page.screenshot({ path: path.join(OUT_DIR, 'lv01_hud_timer.png') });
  const hudBeforePause = await page.locator('.hud-timer-text').textContent();

  // Click HUD pause button -> Paused overlay must appear & freeze timer for 2.5s
  await page.locator('.hud-timer-pill').click();
  await page.waitForFunction(() => document.body.innerText.includes('Paused'), { timeout: 3000 });
  const pauseStartClock = await page.locator('.pause-clock').textContent();
  await sleep(200);
  await page.screenshot({ path: path.join(OUT_DIR, 'lv01_paused_modal.png') });
  await sleep(2300);
  const pauseEndClock = await page.locator('.pause-clock').textContent();

  // Click Resume button
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.waitForFunction(() => !document.body.innerText.includes('Paused'), { timeout: 3000 });

  // Also simulate backgrounding the tab for 2.0s (timer must exclude this too)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(2000);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(400);

  // Finish remaining moves promptly
  for (let i = 1; i < sol1.moves.length; i++) {
    const prevMove = await page.evaluate(() => window.__trafficEverywhere.moveCount);
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), sol1.moves[i]);
    await page
      .waitForFunction((p) => window.__trafficEverywhere.moveCount > p, prevMove, { timeout: 4000 })
      .catch(() => {});
  }
  const wallMsAtWin = Date.now() - wallStart;

  await page.waitForFunction(() => document.body.innerText.includes('Level 1 Clear!'), { timeout: 15000 });
  await sleep(200);
  await page.screenshot({ path: path.join(OUT_DIR, 'lv01_clear_modal.png') });

  const displayedTimeText = await page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('.stat-box'));
    const timeBox = boxes.find((b) => b.querySelector('.stat-key')?.textContent?.trim().toUpperCase() === 'TIME');
    return timeBox?.querySelector('.stat-val')?.textContent?.trim() ?? null;
  });
  const secMatch = displayedTimeText?.match(/^(\d+)s$/);
  const displayedSec = secMatch ? Number(secMatch[1]) : null;
  // Wall clock includes 2.5s manual pause + 2.0s hidden-tab pause (= 4.5s paused); displayedSec must exclude it
  const lv01TimerPauseResumeOk =
    Boolean(hudBeforePause) &&
    Boolean(pauseStartClock) &&
    pauseStartClock === pauseEndClock &&
    displayedSec !== null &&
    displayedSec >= 1 &&
    displayedSec * 1000 < wallMsAtWin - 3000;

  const ok =
    errors.length === 0 &&
    lv42NoPrematureModal &&
    lv101ExtraBayOk &&
    lv28AmbulancePromptOk &&
    lv01TimerPauseResumeOk;

  console.log(
    JSON.stringify(
      {
        ok,
        errors,
        lv42NoPrematureModal,
        lv101ExtraBayOk,
        before101,
        after101Bays,
        lv28AmbulancePromptOk,
        ambModalLatencyMs,
        lv01TimerPauseResumeOk,
        displayedTimeText,
        wallMsAtWin,
      },
      null,
      2,
    ),
  );
  if (!ok) process.exit(1);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
