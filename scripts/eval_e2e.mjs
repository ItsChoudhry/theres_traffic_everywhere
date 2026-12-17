import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'eval');
const FRAMES_DIR = path.join(OUT_DIR, 'frames');
fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4178;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')], {
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const consoleErrors = [];
const pageErrors = [];
let browser;

try {
  await sleep(450);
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
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  // 1. Verify production build hides debug harness when ?debug=1 is NOT set
  await page.goto(`http://127.0.0.1:${PORT}/?play=level-06`, { waitUntil: 'domcontentloaded' });
  await sleep(700);
  const debugHiddenInProd = await page.evaluate(() => typeof window.__trafficEverywhere === 'undefined');

  // 2. Load Level 6 with ?debug=1 for Gate 3 static scene + Mobile Audio + Gate 4/5 animation audit
  await page.goto(`http://127.0.0.1:${PORT}/?play=level-06&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 20000 });
  await sleep(500);

  // Verify real mobile touchscreen tap synchronously unlocks Web Audio!
  await page.touchscreen.tap(195, 720);
  await sleep(150);
  const audioUnlockedAfterTouch = await page.evaluate(() => window.__trafficEverywhere.audioUnlocked());

  await page.screenshot({ path: path.join(OUT_DIR, 'level06_static_scene.png') });

  const staticTelemetry = await page.evaluate(() => ({
    scene: window.__trafficEverywhere.getSceneTelemetry(),
    unblocked: window.__trafficEverywhere.unblocked,
    blocked: window.__trafficEverywhere.blocked,
    moveCount: window.__trafficEverywhere.moveCount,
    total: window.__trafficEverywhere.total,
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
  }));

  // 3. Test blocked vehicle tap -> zero state change AND ZERO loopPhase reset!
  const blockedId = staticTelemetry.blocked[0];
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const phaseBeforeBlocked = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0);
  if (blockedId) {
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), blockedId);
    await sleep(450);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }
  const afterBlockedMoveCount = await page.evaluate(() => window.__trafficEverywhere.moveCount);
  const phaseAfterBlocked = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0);
  const blockedPhaseDelta = (phaseAfterBlocked - phaseBeforeBlocked + 1) % 1;
  const blockedNoLoopReset = phaseAfterBlocked > 0.005 && blockedPhaseDelta > 0.002 && blockedPhaseDelta < 0.45;

  // 3b. Verify starting 3 unlocked + 4 locked bays, and Shuffle does NOT reset loopPhase!
  const initialUnlockedBays = await page.evaluate(() => window.__trafficEverywhere.state.bays.length);
  const phaseBeforeShuffle = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0);
  await page.evaluate(() => window.__trafficEverywhere.dispatchAction({ type: 'USE_SHUFFLE', seed: 42 }));
  await sleep(350);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const phaseAfterShuffle = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.crowd?.loopPhase ?? 0);
  const shufflePhaseDelta = (phaseAfterShuffle - phaseBeforeShuffle + 1) % 1;
  const shuffleNoLoopReset = phaseAfterShuffle > 0.005 && shufflePhaseDelta > 0.002 && shufflePhaseDelta < 0.45;
  // Undo shuffle so Level 6 stays clean for boarding audit
  await page.evaluate(() => window.__trafficEverywhere.undo());
  await sleep(200);

  // 4. Start CDP screencast to record drive-out, zero-swap arrow fade, clockwise gate boarding, feeder refill & confetti departure!
  const cdp = await context.newCDPSession(page);
  let frameIdx = 0;
  cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
    fs.writeFileSync(path.join(FRAMES_DIR, `f_${String(frameIdx++).padStart(4, '0')}.png`), Buffer.from(data, 'base64'));
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 2 });

  // Pick a color-matching unblocked vehicle on Level 6 so we observe BOTH drive-out AND full boarding + departure!
  const pickInfo = await page.evaluate(() => {
    const st = window.__trafficEverywhere.state;
    const loopColors = new Set(st.activeLoop);
    const unblockedSet = new Set(window.__trafficEverywhere.unblocked);
    const matching = st.vehicles.filter((v) => unblockedSet.has(v.id) && loopColors.has(v.color));
    const chosen = matching[0] ?? st.vehicles.find((v) => unblockedSet.has(v.id));
    const lotMesh = window.__trafficEverywhere.getSceneTelemetry()?.lotVehicleMeshes.find((m) => m.id === chosen?.id);
    return { id: chosen?.id, kind: chosen?.kind, color: chosen?.color, lotAsset: lotMesh?.asset };
  });

  await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), pickInfo.id);
  await sleep(260);
  const midDriveTelemetry = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry()?.drivingVehicleMeshes ?? []);
  await page.screenshot({ path: path.join(OUT_DIR, 'level06_mid_drive.png') });

  // Dispatch a second unblocked vehicle to see side-by-side bays & continuous gate boarding
  const secondPick = await page.evaluate(() => {
    const st = window.__trafficEverywhere.state;
    const loopColors = new Set(st.activeLoop);
    const unblockedSet = new Set(window.__trafficEverywhere.unblocked);
    const matching = st.vehicles.find((v) => unblockedSet.has(v.id) && loopColors.has(v.color));
    return matching?.id ?? window.__trafficEverywhere.unblocked[0];
  });
  await sleep(320);
  if (secondPick) {
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), secondPick);
  }

  // Poll during active bay occupancy + boarding to verify:
  // (a) ZERO unit clipping during motion/boarding
  // (b) Steady loopSpeed === 1.65 (does NOT speed up while cars remain outside the bays!)
  let maxMotionClip = 0;
  let loopSpeedWithCarsInLot = 0;
  let lotClearedWithCarsInLot = true;
  let capturedActiveBoarding = false;
  for (let i = 0; i < 24; i++) {
    await sleep(180);
    const snap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
    const c = snap?.crowd;
    if (c) {
      if (c.clippingPairs > maxMotionClip) maxMotionClip = c.clippingPairs;
      if (snap.stagingBayCount >= 1) {
        loopSpeedWithCarsInLot = c.loopSpeed;
        lotClearedWithCarsInLot = c.lotCleared;
      }
      if (!capturedActiveBoarding && snap.stagingBayCount >= 1 && (c.boardingSquads > 0 || i >= 16)) {
        await page.screenshot({ path: path.join(OUT_DIR, 'level06_boarding_active.png') });
        capturedActiveBoarding = true;
      }
    }
  }
  if (!capturedActiveBoarding) {
    await page.screenshot({ path: path.join(OUT_DIR, 'level06_boarding_active.png') });
  }
  await sleep(1200);
  const afterSnap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
  if (loopSpeedWithCarsInLot === 0 && afterSnap?.crowd) {
    loopSpeedWithCarsInLot = afterSnap.crowd.loopSpeed;
    lotClearedWithCarsInLot = afterSnap.crowd.lotCleared;
  }
  await page.screenshot({ path: path.join(OUT_DIR, 'level06_after_boarding.png') });

  await cdp.send('Page.stopScreencast');

  const animTelemetry = await page.evaluate(() => ({
    scene: window.__trafficEverywhere.getSceneTelemetry(),
    moveCount: window.__trafficEverywhere.moveCount,
    boarded: window.__trafficEverywhere.boarded,
  }));

  // Assemble gameplay MP4 & contact sheet for visual temporal review
  if (frameIdx > 0) {
    const mp4Path = path.join(OUT_DIR, 'level06_gameplay.mp4');
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-framerate', '10',
      '-i', path.join(FRAMES_DIR, 'f_%04d.png'),
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      mp4Path,
    ]);
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-i', mp4Path,
      '-vf', 'scale=200:-1,tile=5x3',
      '-frames:v', '1',
      path.join(OUT_DIR, 'level06_sequence_sheet.jpg'),
    ]);
  }

  // 5. Verify Reset Confirmation popup & Unlock Extra Bay + Undo on Level 6
  await page.click('button[aria-label="Restart level"]');
  await sleep(180);
  const resetConfirmVisible = await page.evaluate(() =>
    Boolean(document.querySelector('[aria-label="Confirm Restart"]')),
  );
  if (resetConfirmVisible) {
    await page.click('[aria-label="Confirm Restart"] button:has-text("Cancel")');
    await sleep(150);
  }

  await page.evaluate(() => window.__trafficEverywhere.dispatchAction({ type: 'USE_EXTRA_BAY' }));
  await sleep(180);
  const baysAfterUnlock = await page.evaluate(() => ({
    baysLen: window.__trafficEverywhere.state.bays.length,
    extraUnlocked: window.__trafficEverywhere.state.extraBaysUnlocked,
  }));
  await page.evaluate(() => window.__trafficEverywhere.undo());
  await sleep(180);

  const beforeUndoMoves = await page.evaluate(() => window.__trafficEverywhere.moveCount);
  await page.evaluate(() => window.__trafficEverywhere.undo());
  await sleep(250);
  const afterUndoMoves = await page.evaluate(() => window.__trafficEverywhere.moveCount);

  // 6. Full Playable Level End-to-End (Gate 6): Play Level 1 from start to Win via WASM solver!
  await page.evaluate(() => {
    window.__trafficEverywhere.startLevel('level-01');
    window.__trafficEverywhere.setSpeed(2);
  });
  await sleep(450);
  await page.screenshot({ path: path.join(OUT_DIR, 'level01_start.png') });

  const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(25000));
  if (!sol.solvable) throw new Error('Level 1 solver failed unexpectedly');

  let loopSpeedAfterLotCleared = 0;
  let lotClearedAfterLastCar = false;
  let maxVehiclesInAnyBay = 0;
  let maxApronOverlapCount = 0;
  for (let mi = 0; mi < sol.moves.length; mi++) {
    const vid = sol.moves[mi];
    await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), vid);
    await sleep(260);
    const snap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
    if (snap?.bayAudit) {
      maxVehiclesInAnyBay = Math.max(maxVehiclesInAnyBay, snap.bayAudit.maxVehiclesInAnyBay);
      maxApronOverlapCount = Math.max(maxApronOverlapCount, snap.bayAudit.apronOverlapCount);
    }
    if (mi === sol.moves.length - 1) {
      const c = snap?.crowd;
      loopSpeedAfterLotCleared = c?.loopSpeed ?? 0;
      lotClearedAfterLastCar = Boolean(c?.lotCleared);
    }
  }

  // Wait for final animations to settle and Level Complete modal to appear!
  await page.waitForSelector('.modal-card', { timeout: 18000 });
  await sleep(300);
  await page.screenshot({ path: path.join(OUT_DIR, 'level01_won_modal.png') });
  const level1WinState = await page.evaluate(() => ({
    status: window.__trafficEverywhere.status,
    boarded: window.__trafficEverywhere.boarded,
    total: window.__trafficEverywhere.total,
    moveCount: window.__trafficEverywhere.moveCount,
    crowd: window.__trafficEverywhere.getSceneTelemetry()?.crowd,
  }));

  // 7. Mobile viewport responsive checks (375x812 & 430x932)
  const viewportChecks = [];
  for (const [w, h] of [[375, 812], [430, 932]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(() => window.__trafficEverywhere.startLevel('level-06'));
    await sleep(350);
    const check = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      minButtonSize: Math.min(
        ...Array.from(document.querySelectorAll('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return Math.min(r.width, r.height);
        }),
      ),
    }));
    viewportChecks.push(check);
  }

  await context.close();

  const drivingMatch = midDriveTelemetry.find((m) => m.id === pickInfo.id);
  const staticClipPairs = staticTelemetry.scene?.crowd?.clippingPairs ?? 99;
  const staticCrowd = staticTelemetry.scene?.crowd;
  const exactCircleParity =
    staticCrowd?.unplacedLoopSquads === 0 &&
    staticCrowd?.visualLoopPawns === staticCrowd?.authoritativeLoopPawns &&
    staticCrowd?.loopColorMismatch === 0 &&
    (animTelemetry.scene?.crowd?.unplacedLoopSquads ?? 99) === 0 &&
    (level1WinState.crowd?.unplacedLoopSquads ?? 99) === 0;
  const report = {
    ok:
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      debugHiddenInProd &&
      audioUnlockedAfterTouch &&
      exactCircleParity &&
      blockedNoLoopReset &&
      shuffleNoLoopReset &&
      initialUnlockedBays === 3 &&
      baysAfterUnlock.baysLen === 4 &&
      baysAfterUnlock.extraUnlocked === 1 &&
      resetConfirmVisible &&
      staticClipPairs === 0 &&
      maxMotionClip === 0 &&
      maxVehiclesInAnyBay <= 1 &&
      maxApronOverlapCount === 0 &&
      (level1WinState.crowd?.clippingPairs ?? 99) === 0 &&
      (animTelemetry.scene?.crowd?.colorFlickerCount ?? 99) === 0 &&
      (level1WinState.crowd?.colorFlickerCount ?? 99) === 0 &&
      loopSpeedWithCarsInLot === 1.65 &&
      lotClearedWithCarsInLot === false &&
      lotClearedAfterLastCar === true &&
      loopSpeedAfterLotCleared === 4.2 &&
      afterBlockedMoveCount === 0 &&
      afterUndoMoves === beforeUndoMoves - 1 &&
      level1WinState.status === 'won' &&
      level1WinState.boarded === level1WinState.total &&
      drivingMatch?.asset === pickInfo.lotAsset &&
      (animTelemetry.scene?.crowd?.maxStepJump ?? 99) < 0.75,
    debugHiddenInProd,
    audioUnlockedAfterTouch,
    exactCircleParity,
    playtestFixes: {
      blockedNoLoopReset,
      phaseBeforeBlocked: Number(phaseBeforeBlocked.toFixed(4)),
      phaseAfterBlocked: Number(phaseAfterBlocked.toFixed(4)),
      blockedPhaseDelta: Number(blockedPhaseDelta.toFixed(4)),
      shuffleNoLoopReset,
      initialUnlockedBays,
      baysAfterUnlock,
      resetConfirmVisible,
    },
    circleCountCheck: {
      staticVisualLoopPawns: staticCrowd?.visualLoopPawns,
      staticAuthoritativeLoopPawns: staticCrowd?.authoritativeLoopPawns,
      staticLoopColorMismatch: staticCrowd?.loopColorMismatch,
      staticUnplacedLoopSquads: staticCrowd?.unplacedLoopSquads,
      motionUnplacedLoopSquads: animTelemetry.scene?.crowd?.unplacedLoopSquads,
      level1UnplacedLoopSquads: level1WinState.crowd?.unplacedLoopSquads,
    },
    zeroBayStacking: {
      maxVehiclesInAnyBay,
      maxApronOverlapCount,
    },
    zeroClipping: {
      staticClipPairs,
      maxMotionClip,
      staticMinPawnDist: staticTelemetry.scene?.crowd?.minPawnDist,
    },
    loopSpeedRule: {
      withCarsInLot: { loopSpeed: loopSpeedWithCarsInLot, lotCleared: lotClearedWithCarsInLot },
      afterLotCleared: { loopSpeed: loopSpeedAfterLotCleared, lotCleared: lotClearedAfterLastCar },
    },
    blockedNoOpVerified: afterBlockedMoveCount === 0,
    undoVerified: afterUndoMoves === beforeUndoMoves - 1,
    zeroModelSwap: {
      vehicleId: pickInfo.id,
      lotAsset: pickInfo.lotAsset,
      drivingAsset: drivingMatch?.asset ?? null,
      midDriveArrowOpacity: drivingMatch?.arrowOpacity ?? null,
    },
    staticPerformance: {
      drawCalls: staticTelemetry.scene?.drawCalls,
      triangles: staticTelemetry.scene?.triangles,
      overflowX: staticTelemetry.overflowX,
    },
    crowdContinuity: {
      level6: animTelemetry.scene?.crowd,
      level1FullClear: level1WinState.crowd,
    },
    level1Win: {
      status: level1WinState.status,
      moves: level1WinState.moveCount,
      boarded: level1WinState.boarded,
      total: level1WinState.total,
    },
    capturedFrames: frameIdx,
    viewportChecks,
    consoleErrors,
    pageErrors,
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  if (browser) {
    await Promise.race([browser.close().catch(() => {}), sleep(1000)]);
  }
  process.exit(process.exitCode || 0);
}
