import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const PORT = 4194;
const OUT_DIR = path.resolve('test-results/eval/funnel');
fs.mkdirSync(OUT_DIR, { recursive: true });

function resolveBrowserPath() {
  for (const cand of ['/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(cand)) return cand;
  }
  return undefined;
}

const server = spawn('npm', ['--prefix', 'web', 'run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview server failed to start');
}

try {
  await waitReady();
  const browser = await chromium.launch({
    headless: true,
    executablePath: resolveBrowserPath(),
    env: { ...process.env, XDG_CONFIG_HOME: '/tmp/xdg-cfg', XDG_CACHE_HOME: '/tmp/xdg-cache' },
    args: [
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/?debug=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere));

  const cases = [
    // Exact video repro: Level 53 (heart loop) — park blocker, depart 16-seat blue van,
    // wait past the 0.28s idle settle window while all empty gaps fill smoothly from Left with ZERO jump!
    { levelId: 'level-53', movesToPlay: 2, speed: 2, maxAllowedStallSec: 2.0 },
    { levelId: 'level-44', movesToPlay: 5, speed: 2, maxAllowedStallSec: 2.0 },
    { levelId: 'level-26', movesToPlay: 5, speed: 2, maxAllowedStallSec: 1.5 },
    { levelId: 'level-32', movesToPlay: 4, speed: 2, maxAllowedStallSec: 2.0 },
  ];

  const results = [];
  const errors = [];

  for (const tc of cases) {
    await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), tc.levelId);
    await page.waitForFunction(
      (id) => window.__trafficEverywhere.levelId === id && Boolean(window.__trafficEverywhere.getSceneTelemetry()?.crowd),
      tc.levelId,
      { timeout: 15000 },
    );
    await page.waitForTimeout(300);
    await page.evaluate((sp) => window.__trafficEverywhere.setSpeed(sp), tc.speed);
    await page.waitForTimeout(150);
    const initialResetCount = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.crowdResetCount ?? -1);
    const startDetached = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.totalDetachedSquads ?? 0);
    const startMerged = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.totalMergedFeederSquads ?? 0);
    const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(50000));
    if (!sol || !sol.solvable) {
      errors.push(`${tc.levelId}: solver failed`);
      continue;
    }

    let maxClip = 0;
    let maxFlicker = 0;
    let maxUnplaced = 0;
    let maxStepJump = 0;
    let maxStreak = 0;
    let curStreak = 0;
    let levelMerged = 0;

    for (let i = 0; i < tc.movesToPlay; i++) {
      await page.evaluate((vid) => window.__trafficEverywhere.dispatchVehicle(vid), sol.moves[i]);
      for (let t = 0; t < 6; t++) {
        await page.waitForTimeout(250);
        const c = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd);
        if (!c) continue;
        if (c.clippingPairs > maxClip) maxClip = c.clippingPairs;
        if (c.colorFlickerCount > maxFlicker) maxFlicker = c.colorFlickerCount;
        if (c.unplacedLoopSquads > maxUnplaced) maxUnplaced = c.unplacedLoopSquads;
        if (c.maxStepJump > maxStepJump) maxStepJump = c.maxStepJump;
        levelMerged = c.totalMergedFeederSquads - startMerged;

        const gap = c.authoritativeLoopPawns - c.visualLoopPawns;
        if (gap >= 8 && c.boardingSquads === 0 && c.pendingRequests === 0 && c.feederSquads > 0) {
          curStreak += 1;
          if (curStreak > maxStreak) maxStreak = curStreak;
        } else {
          curStreak = 0;
        }
      }
    }

    // Let active vehicle drive-ins, boarding & funnel merges finish cleanly and confirm 0 gap & 0 unexpected crowd resets!
    let settled = false;
    let finalGap = -1;
    let finalPending = -1;
    let finalBoarding = -1;
    let finalColorMismatch = -1;
    let finalResetCount = -1;
    for (let t = 0; t < 140; t++) {
      await page.waitForTimeout(250);
      const c = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd ?? null);
      if (!c) continue;
      if (c.clippingPairs > maxClip) maxClip = c.clippingPairs;
      if (c.colorFlickerCount > maxFlicker) maxFlicker = c.colorFlickerCount;
      if (c.unplacedLoopSquads > maxUnplaced) maxUnplaced = c.unplacedLoopSquads;
      if (c.maxStepJump > maxStepJump) maxStepJump = c.maxStepJump;
      levelMerged = c.totalMergedFeederSquads - startMerged;
      finalGap = c.authoritativeLoopPawns - c.visualLoopPawns;
      finalPending = c.pendingRequests;
      finalBoarding = c.boardingSquads;
      finalColorMismatch = c.loopColorMismatch;
      finalResetCount = c.crowdResetCount;
      if (
        c.totalDetachedSquads > startDetached &&
        levelMerged > 0 &&
        c.boardingSquads === 0 &&
        c.pendingRequests === 0 &&
        finalGap === 0 &&
        finalColorMismatch === 0
      ) {
        settled = true;
        break;
      }
      if (finalGap >= 8 && c.boardingSquads === 0 && c.pendingRequests === 0 && c.feederSquads > 0) {
        curStreak += 1;
        if (curStreak > maxStreak) maxStreak = curStreak;
      } else {
        curStreak = 0;
      }
    }

    const unexpectedCrowdResets = finalResetCount - initialResetCount;
    const maxStallSec = Number((maxStreak * 0.25).toFixed(2));
    if (tc.levelId === 'level-44') {
      await page.screenshot({ path: path.join(OUT_DIR, 'level44_funnel_settled.png') });
    } else if (tc.levelId === 'level-53') {
      await page.screenshot({ path: path.join(OUT_DIR, 'level53_funnel_settled.png') });
    }

    const ok =
      unexpectedCrowdResets === 0 &&
      maxStepJump < 0.70 &&
      maxClip === 0 &&
      maxFlicker === 0 &&
      maxUnplaced === 0 &&
      levelMerged > 0 &&
      maxStallSec <= tc.maxAllowedStallSec &&
      settled &&
      finalColorMismatch === 0;

    if (!ok) {
      errors.push(
        `${tc.levelId} failed: unexpectedResets=${unexpectedCrowdResets}, maxStepJump=${maxStepJump}, maxClip=${maxClip}, maxFlicker=${maxFlicker}, maxUnplaced=${maxUnplaced}, levelMerged=${levelMerged}, maxStallSec=${maxStallSec}, settled=${settled}, finalGap=${finalGap}, finalPending=${finalPending}, finalBoarding=${finalBoarding}, finalColorMismatch=${finalColorMismatch}`,
      );
    }

    results.push({
      levelId: tc.levelId,
      levelMerged,
      unexpectedCrowdResets,
      maxStepJump,
      maxStallSec,
      maxClip,
      maxFlicker,
      maxUnplaced,
      settled,
      finalGap,
      finalPending,
      finalBoarding,
      finalColorMismatch,
      ok,
    });
  }

  const report = {
    ok: errors.length === 0 && consoleErrors.length === 0,
    consoleErrors,
    errors,
    results,
  };
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
  if (!report.ok) process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
}
