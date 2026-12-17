import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'eval', 'world_tour');
const BRAIN_DIR = '/tmp/eval_world_tour';

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(BRAIN_DIR, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4181;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const glbRequests = [];
let browser;

function copyToBrain(filename) {
  fs.copyFileSync(path.join(OUT_DIR, filename), path.join(BRAIN_DIR, filename));
}

try {
  await sleep(450);
  const executablePath = [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
  ].find((p) => fs.existsSync(p));

  browser = await chromium.launch({
    executablePath,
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

  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('requestfailed', (req) => {
    failedRequests.push({ url: req.url(), reason: req.failure()?.errorText || 'failed' });
  });
  page.on('response', (res) => {
    const url = res.url();
    if (url.includes('models/regions/') && url.endsWith('.glb')) {
      glbRequests.push({ url, status: res.status() });
    }
    if (res.status() >= 400) {
      failedRequests.push({ url, status: res.status() });
    }
  });

  // 1. Main Menu (390x844)
  await page.goto(`http://127.0.0.1:${PORT}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button:has-text("How to Play")', { timeout: 15000 });
  await sleep(600);

  await page.screenshot({ path: path.join(OUT_DIR, '00_main_menu.png') });
  fs.copyFileSync(path.join(OUT_DIR, '00_main_menu.png'), path.join(OUT_DIR, 'main_menu.png'));
  copyToBrain('main_menu.png');

  // Click "How to Play" and confirm open & close
  await page.click('button:has-text("How to Play")');
  await page.waitForSelector('[aria-label="How to Play"]', { timeout: 5000 });
  await sleep(150);
  await page.click('button[aria-label="Close How to Play"]');
  await page.waitForSelector('[aria-label="How to Play"]', { state: 'detached', timeout: 5000 });

  // Open Level Select and confirm 100 levels + Infinite World Tour Lv 101+
  await page.click('button:has-text("Levels (")');
  await page.waitForSelector('[aria-label="Select Level"]', { timeout: 5000 });
  const levelSelectInfo = await page.evaluate(() => {
    const dialog = document.querySelector('[aria-label="Select Level"]');
    const text = dialog?.textContent || '';
    const rows = dialog?.querySelectorAll('button.level-row').length || 0;
    return {
      has100Sub: text.includes('/ 100 cleared'),
      hasInfiniteHeader: text.includes('Infinite World Tour (Level 101+)'),
      hasPlay101: text.includes('Play Level 101'),
      rowCount: rows,
    };
  });
  await page.click('button[aria-label="Close level selector"]');
  await page.waitForSelector('[aria-label="Select Level"]', { state: 'detached', timeout: 5000 });

  // 2. Visit all 6 live regions in-game
  const regionsToVisit = [
    { levelId: 'level-01', expectedRegion: 'east_asia', label: 'East Asia' },
    { levelId: 'level-06', expectedRegion: 'south_asia', label: 'South Asia' },
    { levelId: 'level-15', expectedRegion: 'middle_east', label: 'Middle East' },
    { levelId: 'level-18', expectedRegion: 'africa', label: 'Africa' },
    { levelId: 'level-23', expectedRegion: 'latin_america', label: 'Latin America' },
    { levelId: 'level-33', expectedRegion: 'america', label: 'America' },
  ];

  // Enter game first via Play CTA so scene mounts and assetsReady becomes true
  await page.click('button.menu-cta-primary');
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 25000 });

  const regionResults = [];
  const regionShots = [];

  for (let i = 0; i < regionsToVisit.length; i++) {
    const { levelId, expectedRegion, label } = regionsToVisit[i];
    await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), levelId);
    await page.waitForFunction(
      (id) => window.__trafficEverywhere?.levelId === id && window.__trafficEverywhere?.status === 'playing' && Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady),
      levelId,
      { timeout: 20000 }
    );
    // Allow lazy regional GLBs to finish swapping + 2 rAFs
    await sleep(700);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const telemetry = await page.evaluate(() => {
      const bf = window.__trafficEverywhere;
      const sc = bf.getSceneTelemetry();
      const au = bf.getAudioStats();
      return {
        levelId: bf.levelId,
        status: bf.status,
        vehicleCount: bf.state.vehicles.length,
        clippingPairs: sc?.crowd?.clippingPairs ?? -1,
        drawCalls: sc?.drawCalls ?? -1,
        audioRegion: au?.regionTheme ?? null,
      };
    });

    const shotName = `region_${i + 1}_${expectedRegion}.png`;
    const shotPath = path.join(OUT_DIR, shotName);
    await page.screenshot({ path: shotPath });
    regionShots.push(shotPath);
    regionResults.push({ label, expectedRegion, ...telemetry });
  }

  // Stitch 3x2 contact sheet PNG of all 6 regions via ffmpeg
  const contactSheetOut = path.join(OUT_DIR, 'world_tour_6_regions.png');
  execFileSync('ffmpeg', [
    '-y',
    '-i', regionShots[0],
    '-i', regionShots[1],
    '-i', regionShots[2],
    '-i', regionShots[3],
    '-i', regionShots[4],
    '-i', regionShots[5],
    '-filter_complex',
    '[0:v][1:v][2:v]hstack=inputs=3[top];[3:v][4:v][5:v]hstack=inputs=3[bot];[top][bot]vstack=inputs=2[v]',
    '-map', '[v]',
    contactSheetOut,
  ], { stdio: 'ignore' });
  copyToBrain('world_tour_6_regions.png');

  // 3. Test Level 100
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-100'));
  await page.waitForFunction(
    () => window.__trafficEverywhere?.levelId === 'level-100' && window.__trafficEverywhere?.status === 'playing' && Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady),
    { timeout: 20000 }
  );
  await sleep(700);
  const level100Stats = await page.evaluate(() => ({
    levelId: window.__trafficEverywhere.levelId,
    status: window.__trafficEverywhere.status,
    vehicles: window.__trafficEverywhere.state.vehicles.length,
    clippingPairs: window.__trafficEverywhere.getSceneTelemetry()?.crowd?.clippingPairs ?? -1,
    audioRegion: window.__trafficEverywhere.getAudioStats()?.regionTheme ?? null,
  }));

  // 4. Test Level 101 Infinite World Tour (off-thread generation)
  await page.evaluate(() => window.__trafficEverywhere.startEndlessLevel(101));
  await page.waitForFunction(
    () => window.__trafficEverywhere?.levelId === 'level-101' && window.__trafficEverywhere?.status === 'playing' && Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady),
    { timeout: 25000 }
  );
  await sleep(700);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const level101Pre = await page.evaluate(() => {
    const bf = window.__trafficEverywhere;
    const unblockedId = bf.unblocked[0];
    const screenPt = unblockedId ? bf.getVehicleScreenPoint(unblockedId) : null;
    return {
      levelId: bf.levelId,
      status: bf.status,
      vehicleCount: bf.state.vehicles.length,
      moveCount: bf.moveCount,
      unblockedId,
      screenPt,
      clippingPairs: bf.getSceneTelemetry()?.crowd?.clippingPairs ?? -1,
      audioRegion: bf.getAudioStats()?.regionTheme ?? null,
    };
  });

  await page.screenshot({ path: path.join(OUT_DIR, 'level_101_endless.png') });
  copyToBrain('level_101_endless.png');

  // Real click dispatch on unblocked vehicle in Level 101
  let level101MoveAfterClick = level101Pre.moveCount;
  if (level101Pre.screenPt) {
    await page.mouse.click(level101Pre.screenPt.x, level101Pre.screenPt.y);
    await sleep(350);
    level101MoveAfterClick = await page.evaluate(() => window.__trafficEverywhere.moveCount);
  }

  const glb404s = glbRequests.filter((r) => r.status === 404 || r.status >= 400);
  const allRegionsAudioMatch = regionResults.every((r) => r.audioRegion === r.expectedRegion);
  const allRegionsZeroClip = regionResults.every((r) => r.clippingPairs === 0);

  const report = {
    levelSelectInfo,
    regionResults,
    allRegionsAudioMatch,
    allRegionsZeroClip,
    level100Stats,
    level101: {
      ...level101Pre,
      moveCountAfterClick: level101MoveAfterClick,
      dispatchWorked: level101MoveAfterClick > level101Pre.moveCount,
    },
    glbRequestsCount: glbRequests.length,
    glb404s,
    failedRequests,
    consoleErrors,
    pageErrors,
  };

  console.log(JSON.stringify(report, null, 2));

  const passed =
    levelSelectInfo.has100Sub &&
    levelSelectInfo.hasInfiniteHeader &&
    levelSelectInfo.hasPlay101 &&
    levelSelectInfo.rowCount >= 101 &&
    allRegionsAudioMatch &&
    allRegionsZeroClip &&
    level100Stats.status === 'playing' &&
    level100Stats.clippingPairs === 0 &&
    level101Pre.status === 'playing' &&
    level101Pre.vehicleCount >= 30 &&
    level101Pre.clippingPairs === 0 &&
    level101MoveAfterClick > level101Pre.moveCount &&
    glb404s.length === 0 &&
    failedRequests.length === 0 &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0;

  if (!passed) {
    process.exitCode = 1;
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
