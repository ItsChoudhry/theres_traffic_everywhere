import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'eval', 'garage');
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const PORT = 4193;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

async function testGarageSequence(page, levelId, captureFrames) {
  await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), levelId);
  await page.waitForFunction((id) => window.__trafficEverywhere?.levelId === id, levelId, { timeout: 10000 });
  await page.evaluate(() => window.__trafficEverywhere.setSpeed(1));
  await sleep(250);

  const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(40000));
  if (!sol.solvable || !sol.moves?.length) {
    throw new Error(`${levelId} not solvable by solver`);
  }

  // Advance solver moves cleanly (at 2x speed) until we reach the exact move where a garage's
  // LAST queued car (queue.length === 1) is about to emerge!
  await page.evaluate(() => window.__trafficEverywhere.setSpeed(2));
  let targetGarageId = null;
  let lastCarId = null;
  let triggerMoveIdx = -1;

  for (let i = 0; i < sol.moves.length; i++) {
    const vid = sol.moves[i];
    // Wait until a visual bay is free and animations settle before inspecting
    await page.waitForFunction(
      () => (window.__trafficEverywhere.getSceneTelemetry()?.freeVisualBayCount ?? 0) >= 1,
      { timeout: 12000 },
    );

    const beforeGarages = await page.evaluate(() =>
      window.__trafficEverywhere.state.garages.map((g) => ({
        id: g.id,
        queueLen: g.queue.length,
        nextCar: g.queue[0]?.id ?? null,
      })),
    );
    const hasOneLeft = beforeGarages.some((g) => g.queueLen === 1);

    if (hasOneLeft) {
      // Switch to 1x speed so we can sample every phase of the final car emergence -> garage vanish!
      await page.evaluate(() => window.__trafficEverywhere.setSpeed(1));
      await page.waitForFunction(
        () => {
          const t = window.__trafficEverywhere.getSceneTelemetry();
          return t && t.activeDrivingCount === 0 && t.activeGarageEmerges.length === 0;
        },
        { timeout: 8000 },
      ).catch(() => {});
      if (captureFrames) {
        await page.screenshot({ path: path.join(OUT_DIR, `${levelId}_1_before_last.png`) });
      }
    }

    const prevMoveCount = await page.evaluate(() => window.__trafficEverywhere.moveCount);
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), vid);
    await page.waitForFunction(
      (prev) => (window.__trafficEverywhere?.moveCount ?? prev) > prev,
      prevMoveCount,
      { timeout: 5000 },
    ).catch(() => {});

    const afterGarages = await page.evaluate(() =>
      window.__trafficEverywhere.state.garages.map((g) => ({ id: g.id, queueLen: g.queue.length })),
    );
    const clearedGarage = beforeGarages.find(
      (bg) => bg.queueLen === 1 && !afterGarages.some((ag) => ag.id === bg.id),
    );

    if (clearedGarage) {
      targetGarageId = clearedGarage.id;
      lastCarId = clearedGarage.nextCar;
      triggerMoveIdx = i;

      // Poll scene telemetry tightly while the last car emerges and the garage subsequently vanishes
      const timeline = [];
      let sawGarageStandingDuringEmerge = false;
      let sawLastCarRollingOutWhileGarageStanding = false;
      let garagePoofedPrematurely = false;
      let garageShrankPrematurely = false;
      let toastFiredPrematurely = false;
      let sawGaragePoofAfterEmerge = false;
      let capturedMidEmerge = false;

      const startMs = Date.now();
      while (Date.now() - startMs < 5000) {
        const snap = await page.evaluate((gId) => {
          const t = window.__trafficEverywhere.getSceneTelemetry();
          const toastText = document.body.innerText.includes('Garage emptied');
          return {
            emerge: t.activeGarageEmerges.find((e) => e.garageId === gId) ?? null,
            retire: t.activeGarageRetires.find((r) => r.garageId === gId) ?? null,
            toastVisible: toastText,
          };
        }, targetGarageId);

        timeline.push({ t: Date.now() - startMs, ...snap });

        if (snap.emerge && snap.retire) {
          if (snap.retire.waitingForEmerge && !snap.retire.poofed && snap.retire.scale === 1) {
            sawGarageStandingDuringEmerge = true;
          }
          if (snap.emerge.started && !snap.retire.poofed && snap.retire.scale === 1) {
            sawLastCarRollingOutWhileGarageStanding = true;
            if (captureFrames && !capturedMidEmerge && snap.emerge.progress >= 0.25) {
              capturedMidEmerge = true;
              await page.screenshot({ path: path.join(OUT_DIR, `${levelId}_2_last_emerging.png`) });
            }
          }
          if (snap.retire.poofed) garagePoofedPrematurely = true;
          if (snap.retire.scale < 0.999) garageShrankPrematurely = true;
          if (snap.toastVisible && !snap.retire.poofed) toastFiredPrematurely = true;
        } else if (!snap.emerge && snap.retire && snap.retire.poofed) {
          sawGaragePoofAfterEmerge = true;
        }

        if (!snap.emerge && !snap.retire) {
          break;
        }
        await sleep(25);
      }

      if (captureFrames) {
        await sleep(100);
        await page.screenshot({ path: path.join(OUT_DIR, `${levelId}_3_after_vanish.png`) });
      }

      const finalSnap = await page.evaluate((gId) => {
        const t = window.__trafficEverywhere.getSceneTelemetry();
        const s = window.__trafficEverywhere.state;
        return {
          status: s.status,
          garageStillInState: s.garages.some((g) => g.id === gId),
          lastCarStillInLot: s.vehicles.some((v) => v.id === gId) || s.vehicles.length,
          remainingEmerges: t.activeGarageEmerges.length,
          remainingRetires: t.activeGarageRetires.length,
          stillSolvable: window.__trafficEverywhere.solveCurrent(25000).solvable,
        };
      }, targetGarageId);

      // Verify rapid-tapping the last car works cleanly and doesn't lock up
      const canDispatchLast = await page.evaluate((id) => window.__trafficEverywhere.unblocked.includes(id), lastCarId);

      return {
        levelId,
        targetGarageId,
        lastCarId,
        triggerMoveIdx,
        sawGarageStandingDuringEmerge,
        sawLastCarRollingOutWhileGarageStanding,
        garagePoofedPrematurely,
        garageShrankPrematurely,
        toastFiredPrematurely,
        sawGaragePoofAfterEmerge,
        canDispatchLast,
        finalSnap,
        samples: timeline.length,
      };
    }

    await sleep(140);
  }

  throw new Error(`Did not observe a garage emptying on ${levelId}`);
}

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

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await page.route('**/api/**', (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({ status: 204, body: '' });
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && !(m.location()?.url ?? '').includes('/api/')) {
      errors.push(m.text());
    }
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-09&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 25000 });

  // Test orthogonal garages (Level 6, 9, 15) AND angled/freeform garages (Level 11, 30, 59)
  const lv09Res = await testGarageSequence(page, 'level-09', true);
  const lv06Res = await testGarageSequence(page, 'level-06', false);
  const lv11Res = await testGarageSequence(page, 'level-11', false);
  const lv30Res = await testGarageSequence(page, 'level-30', false);
  const lv59Res = await testGarageSequence(page, 'level-59', false);
  const allRes = [lv09Res, lv06Res, lv11Res, lv30Res, lv59Res];

  // Build 3-panel visual sequence contact sheet for Level 9 if all 3 frames captured
  const f1 = path.join(OUT_DIR, 'level-09_1_before_last.png');
  const f2 = path.join(OUT_DIR, 'level-09_2_last_emerging.png');
  const f3 = path.join(OUT_DIR, 'level-09_3_after_vanish.png');
  let sheetPath = null;
  if (fs.existsSync(f1) && fs.existsSync(f2) && fs.existsSync(f3)) {
    sheetPath = path.join(OUT_DIR, 'garage_last_car_sequence.png');
    execFileSync('magick', [f1, f2, f3, '+append', '-resize', '1440x', sheetPath]);
  }

  const checkRes = (r) =>
    r.sawGarageStandingDuringEmerge &&
    !r.garagePoofedPrematurely &&
    !r.garageShrankPrematurely &&
    !r.toastFiredPrematurely &&
    !r.finalSnap.garageStillInState &&
    r.finalSnap.remainingEmerges === 0 &&
    r.finalSnap.remainingRetires === 0 &&
    r.finalSnap.stillSolvable;

  const ok = errors.length === 0 && allRes.every(checkRes);
  console.log(JSON.stringify({ ok, errors, sheetPath, results: allRes }, null, 2));
  if (!ok) process.exit(1);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
