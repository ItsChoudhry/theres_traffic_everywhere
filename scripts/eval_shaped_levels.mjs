import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT = path.join(ROOT, 'test-results', 'eval', 'shaped');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4186;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

const SHOWCASE_TARGETS = [
  { id: 'level-03', label: 'l03_diag_weave_3bay', expectedBays: 3 },
  { id: 'level-04', label: 'l04_parquet30_3bay', expectedBays: 3 },
  { id: 'level-07', label: 'l07_windmill_3bay', expectedBays: 3 },
  { id: 'level-11', label: 'l11_columns_flank_3bay', expectedBays: 3 },
  { id: 'level-12', label: 'l12_hourglass_3bay', expectedBays: 3 },
  { id: 'level-52', label: 'l52_royal_heart_5bay', expectedBays: 5 },
];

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
  page.setDefaultTimeout(20000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  const tierResults = [];
  const shots = [];

  // Navigate ONCE and switch levels in-place (reuses single WebGL context cleanly!)
  await page.goto(`http://127.0.0.1:${PORT}/?play=${SHOWCASE_TARGETS[0].id}&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 15000 });

  for (let i = 0; i < SHOWCASE_TARGETS.length; i++) {
    const t = SHOWCASE_TARGETS[i];
    if (i > 0) {
      await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), t.id);
    }
    await sleep(420);
    const shotPath = path.join(OUT, `${t.label}.png`);
    await page.screenshot({ path: shotPath });
    shots.push(shotPath);

    const info = await page.evaluate(() => ({
      levelId: window.__trafficEverywhere.levelId,
      baysLen: window.__trafficEverywhere.state.bays.length,
      maxExtraBays: window.__trafficEverywhere.state.maxExtraBays,
      vehicleCount: window.__trafficEverywhere.state.vehicles.length,
      angledCount: window.__trafficEverywhere.state.vehicles.filter((v) => Boolean(v.pose)).length,
      blockedCount: window.__trafficEverywhere.blocked.length,
      clippingPairs: window.__trafficEverywhere.getSceneTelemetry()?.crowd?.clippingPairs ?? 99,
    }));
    tierResults.push({ ...info, expectedBays: t.expectedBays, bayTierOk: info.baysLen === t.expectedBays });
  }

  // Test Move -> Bump -> Return animation on a blocked diagonal vehicle (Level 21)
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-21'));
  await sleep(380);

  const blockedId = await page.evaluate(() => window.__trafficEverywhere.blocked[0] ?? null);
  if (!blockedId) throw new Error('Expected at least 1 blocked diagonal vehicle on level-21');

  const phaseBefore = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0);
  await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), blockedId);

  let maxTravel = 0;
  let maxObservedOffset = 0;
  let observedBlocker = null;
  for (let i = 0; i < 20; i++) {
    await sleep(55);
    const snap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
    const b = snap?.activeBumps?.[0];
    if (b) {
      maxTravel = Math.max(maxTravel, b.travelDist);
      maxObservedOffset = Math.max(maxObservedOffset, b.currentOffsetDist);
      if (b.blockerVehicleId) observedBlocker = b.blockerVehicleId;
    } else if (maxTravel > 0) {
      break;
    }
  }
  await page.waitForFunction(
    () => (window.__trafficEverywhere.getSceneTelemetry()?.activeBumpCount ?? 1) === 0,
    { timeout: 5000 },
  );
  const afterBump = await page.evaluate(() => ({
    moveCount: window.__trafficEverywhere.moveCount,
    activeBumpCount: window.__trafficEverywhere.getSceneTelemetry()?.activeBumpCount ?? -1,
    phaseAfter: window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0,
  }));

  // Dispatch 2 unblocked angled vehicles on Level 21 and verify clean drive-out + zero bay stacking
  const unblockedIds = await page.evaluate(() => window.__trafficEverywhere.unblocked.slice(0, 2));
  for (const uid of unblockedIds) {
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), uid);
    await sleep(220);
  }
  let maxInBay = 0;
  let maxApronOverlap = 0;
  for (let i = 0; i < 20; i++) {
    await sleep(90);
    const audit = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.bayAudit);
    if (audit) {
      maxInBay = Math.max(maxInBay, audit.maxVehiclesInAnyBay);
      maxApronOverlap = Math.max(maxApronOverlap, audit.apronOverlapCount);
    }
  }

  // Composite 3x2 showcase grid
  execFileSync('magick', [
    '(', shots[0], shots[1], shots[2], '+append', ')',
    '(', shots[3], shots[4], shots[5], '+append', ')',
    '-append',
    '-resize', 'x1440',
    path.join(OUT, 'shaped_levels_showcase.png'),
  ]);

  const phaseDelta = (afterBump.phaseAfter - phaseBefore + 1) % 1;
  const ok =
    errors.length === 0 &&
    tierResults.every((r) => r.bayTierOk && r.angledCount > 0 && r.clippingPairs === 0) &&
    maxTravel > 0.05 &&
    maxObservedOffset > 0.02 &&
    afterBump.moveCount === 0 &&
    afterBump.activeBumpCount === 0 &&
    phaseDelta > 0.002 &&
    phaseDelta < 0.6 &&
    maxInBay <= 1 &&
    maxApronOverlap === 0;

  console.log(JSON.stringify({
    ok,
    errors,
    tierResults,
    diagonalBumpReturn: {
      blockedId,
      observedBlocker,
      maxTravel: Number(maxTravel.toFixed(3)),
      maxObservedOffset: Number(maxObservedOffset.toFixed(3)),
      returnedCleanly: afterBump.activeBumpCount === 0,
      moveCountAfterBump: afterBump.moveCount,
      loopPhasePreserved: phaseDelta > 0.002 && phaseDelta < 0.6,
    },
    diagonalDriveOut: {
      dispatched: unblockedIds,
      maxVehiclesInAnyBay: maxInBay,
      maxApronOverlapCount: maxApronOverlap,
    },
    showcase: 'test-results/eval/shaped/shaped_levels_showcase.png',
  }, null, 2));

  if (!ok) process.exitCode = 1;
} catch (err) {
  console.error('SHAPED_EVAL_FAILED:', err);
  process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  if (browser) await Promise.race([browser.close().catch(() => {}), sleep(1000)]);
  process.exit(process.exitCode || 0);
}
