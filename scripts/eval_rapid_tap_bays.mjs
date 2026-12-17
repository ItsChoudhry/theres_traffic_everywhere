import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'eval');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4183;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

try {
  await sleep(400);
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

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  // =========================================================================
  // SCENARIO A: Real Rapid Touchscreen Taps (6 rapid taps with 3 unlocked bays)
  // =========================================================================
  await page.goto(`http://127.0.0.1:${PORT}/?play=level-01&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 15000 });
  await sleep(300);

  const solL1 = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(25000));
  if (!solL1.solvable) throw new Error('Level 1 should be solvable');

  let uiMaxInBay = 0;
  let uiMaxOverlap = 0;
  let uiMinApronDist = 99;
  let uiBusyToastSeen = false;

  // Tap first 5 moves rapidly via real screen taps (50ms apart) while only 3 bays are unlocked!
  for (let i = 0; i < Math.min(5, solL1.moves.length); i++) {
    const vid = solL1.moves[i];
    const pt = await page.evaluate((id) => window.__trafficEverywhere.getVehicleScreenPoint(id), vid);
    if (pt) {
      await page.touchscreen.tap(pt.x, pt.y);
    }
    await sleep(55);
    const snap = await page.evaluate(() => ({
      audit: window.__trafficEverywhere.getSceneTelemetry()?.bayAudit,
      toast: document.body.innerText.includes('Bays busy'),
    }));
    if (snap.toast) uiBusyToastSeen = true;
    if (snap.audit) {
      uiMaxInBay = Math.max(uiMaxInBay, snap.audit.maxVehiclesInAnyBay);
      uiMaxOverlap = Math.max(uiMaxOverlap, snap.audit.apronOverlapCount);
      uiMinApronDist = Math.min(uiMinApronDist, snap.audit.minApronVehicleDist);
    }
  }

  const movesAfter5RapidUiTaps = await page.evaluate(() => window.__trafficEverywhere.moveCount);

  // Sample 35 frames across drive-in, boarding & departure
  for (let f = 0; f < 35; f++) {
    await sleep(90);
    const audit = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.bayAudit);
    if (audit) {
      uiMaxInBay = Math.max(uiMaxInBay, audit.maxVehiclesInAnyBay);
      uiMaxOverlap = Math.max(uiMaxOverlap, audit.apronOverlapCount);
      uiMinApronDist = Math.min(uiMinApronDist, audit.minApronVehicleDist);
    }
  }

  // =========================================================================
  // SCENARIO B: Brutal Programmatic Rapid-Fire Stress (all 10 moves at 35ms!)
  // Bypasses pointer tap gate to prove the FIFO bay traffic guard itself NEVER
  // lets 2 cars enter or overlap inside ANY bay!
  // =========================================================================
  await page.evaluate(() => {
    window.__trafficEverywhere.startLevel('level-01');
    window.__trafficEverywhere.setSpeed(2);
  });
  await sleep(300);

  let progMaxInBay = 0;
  let progMaxOverlap = 0;
  let progMinApronDist = 99;
  let capturedPeak = false;

  for (let i = 0; i < solL1.moves.length; i++) {
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), solL1.moves[i]);
    await sleep(35);
    const audit = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.bayAudit);
    if (audit) {
      progMaxInBay = Math.max(progMaxInBay, audit.maxVehiclesInAnyBay);
      progMaxOverlap = Math.max(progMaxOverlap, audit.apronOverlapCount);
      progMinApronDist = Math.min(progMinApronDist, audit.minApronVehicleDist);
    }
  }

  for (let f = 0; f < 90; f++) {
    await sleep(80);
    const snap = await page.evaluate(() => ({
      scene: window.__trafficEverywhere.getSceneTelemetry(),
      status: window.__trafficEverywhere.status,
    }));
    const audit = snap.scene?.bayAudit;
    if (audit) {
      progMaxInBay = Math.max(progMaxInBay, audit.maxVehiclesInAnyBay);
      progMaxOverlap = Math.max(progMaxOverlap, audit.apronOverlapCount);
      progMinApronDist = Math.min(progMinApronDist, audit.minApronVehicleDist);
      if (!capturedPeak && audit.apronVehicles.length >= 2) {
        await page.screenshot({ path: path.join(OUT_DIR, 'rapid_tap_stress.png') });
        capturedPeak = true;
      }
    }
    if (snap.scene && snap.scene.activeDrivingCount === 0 && snap.scene.stagingBayCount === 0 && f > 12) {
      break;
    }
  }

  // Also stress Level 6 (mix of matching departing cars + non-matching static parked cars!)
  await page.evaluate(() => {
    window.__trafficEverywhere.startLevel('level-06');
    window.__trafficEverywhere.setSpeed(2);
  });
  await sleep(300);

  let l6MaxInBay = 0;
  let l6MaxOverlap = 0;
  let l6MinApronDist = 99;
  for (let step = 0; step < 6; step++) {
    const nextId = await page.evaluate(() => window.__trafficEverywhere.unblocked[0] ?? null);
    if (!nextId) break;
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), nextId);
    await sleep(40);
  }
  for (let f = 0; f < 65; f++) {
    await sleep(80);
    const snap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
    const audit = snap?.bayAudit;
    if (audit) {
      l6MaxInBay = Math.max(l6MaxInBay, audit.maxVehiclesInAnyBay);
      l6MaxOverlap = Math.max(l6MaxOverlap, audit.apronOverlapCount);
      l6MinApronDist = Math.min(l6MinApronDist, audit.minApronVehicleDist);
    }
    if (snap && snap.activeDrivingCount === 0 && snap.stagingBayCount === 0 && f > 10) {
      break;
    }
  }

  const ok =
    errors.length === 0 &&
    movesAfter5RapidUiTaps <= 3 &&
    uiMaxInBay <= 1 &&
    uiMaxOverlap === 0 &&
    progMaxInBay <= 1 &&
    progMaxOverlap === 0 &&
    l6MaxInBay <= 1 &&
    l6MaxOverlap === 0;

  const report = {
    ok,
    errors,
    scenarioA_realRapidUiTaps: {
      movesAcceptedOutOf5: movesAfter5RapidUiTaps,
      uiBusyToastSeen,
      maxVehiclesInAnyBay: uiMaxInBay,
      maxApronOverlapCount: uiMaxOverlap,
      minApronVehicleDist: uiMinApronDist,
    },
    scenarioB_programmaticRapidL1: {
      maxVehiclesInAnyBay: progMaxInBay,
      maxApronOverlapCount: progMaxOverlap,
      minApronVehicleDist: progMinApronDist,
    },
    scenarioC_programmaticRapidL6Mix: {
      maxVehiclesInAnyBay: l6MaxInBay,
      maxApronOverlapCount: l6MaxOverlap,
      minApronVehicleDist: l6MinApronDist,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (!ok) {
    process.exitCode = 1;
  }
} catch (err) {
  console.error('RAPID_TAP_EVAL_FAILED:', err);
  process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  if (browser) {
    await Promise.race([browser.close().catch(() => {}), sleep(1000)]);
  }
  process.exit(process.exitCode || 0);
}
