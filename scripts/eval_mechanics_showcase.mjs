import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT = path.join(ROOT, 'test-results', 'eval', 'mechanics');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4187;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

const MECHANIC_TARGETS = [
  { id: 'level-02', label: 'l02_4sizes_8_16_24_40', expect: 'coach' },
  { id: 'level-15', label: 'l15_boulder_city', expect: 'boulder' },
  { id: 'level-23', label: 'l23_limo_suit_meadow', expect: 'limo' },
  { id: 'level-26', label: 'l26_ambulance_medic', expect: 'ambulance' },
  { id: 'level-30', label: 'l30_angled_garage', expect: 'garage' },
  { id: 'level-33', label: 'l33_frozen_ice', expect: 'ice' },
  { id: 'level-38', label: 'l38_boom_gate', expect: 'gate' },
  { id: 'level-55', label: 'l55_sunset_master_5bay', expect: 'master' },
];

try {
  await sleep(400);
  const CHROME_PATH = [
    '/usr/bin/chromium',
    '/usr/bin/google-chrome-stable',
  ].find((p) => fs.existsSync(p));

  browser = await chromium.launch({
    executablePath: CHROME_PATH,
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

  const results = [];
  const shots = [];

  await page.goto(`http://127.0.0.1:${PORT}/?play=${MECHANIC_TARGETS[0].id}&debug=1`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), {
    timeout: 15000,
  });

  for (let i = 0; i < MECHANIC_TARGETS.length; i++) {
    const t = MECHANIC_TARGETS[i];
    if (i > 0) {
      await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), t.id);
    }
    await sleep(440);
    const shotPath = path.join(OUT, `${t.label}.png`);
    await page.screenshot({ path: shotPath });
    shots.push(shotPath);

    const info = await page.evaluate(() => {
      const s = window.__trafficEverywhere.state;
      const tel = window.__trafficEverywhere.getSceneTelemetry();
      return {
        levelId: window.__trafficEverywhere.levelId,
        baysLen: s.bays.length,
        boulderBays: s.bays.filter((b) => b.kind === 'boulder').length,
        vans: s.vehicles.filter((v) => v.kind === 'van').length,
        buses: s.vehicles.filter((v) => v.kind === 'bus').length,
        coaches: s.vehicles.filter((v) => v.kind === 'coach').length,
        limos: s.vehicles.filter((v) => v.kind === 'limo').length,
        ambulances: s.vehicles.filter((v) => v.kind === 'ambulance').length,
        frozen: s.vehicles.filter((v) => (v.frozenDepartures ?? 0) > 0).length,
        angledGarages: s.garages.filter((g) => Boolean(g.pose)).length,
        feederGates: (s.feederGates ?? []).length,
        gatedPax: (s.gatedPassengers ?? []).length,
        clippingPairs: tel?.crowd?.clippingPairs ?? 99,
        maxVehiclesInAnyBay: tel?.bayAudit?.maxVehiclesInAnyBay ?? 99,
      };
    });
    results.push({ ...info, expect: t.expect });
  }

  // Interactive test 1: Ambulance countdown ticks down on a valid dispatch on Level 26
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-26'));
  await sleep(360);
  const ambBefore = await page.evaluate(() => {
    const amb = window.__trafficEverywhere.state.vehicles.find((v) => v.kind === 'ambulance');
    const firstValid = window.__trafficEverywhere.unblocked.find((id) => id !== amb?.id);
    return { ambId: amb?.id, countdownBefore: amb?.ambulanceCountdown ?? 0, firstValid };
  });
  await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), ambBefore.firstValid);
  await sleep(250);
  const ambAfter = await page.evaluate((ambId) => {
    const amb = window.__trafficEverywhere.state.vehicles.find((v) => v.id === ambId);
    return { countdownAfter: amb?.ambulanceCountdown ?? -1, moveCount: window.__trafficEverywhere.moveCount };
  }, ambBefore.ambId);

  // Interactive test 2: Tapping a Frozen Ice vehicle on Level 33 is rejected without incrementing moveCount
  await page.evaluate(() => window.__trafficEverywhere.startLevel('level-33'));
  await sleep(360);
  const frozenBefore = await page.evaluate(() => {
    const fv = window.__trafficEverywhere.state.vehicles.find((v) => (v.frozenDepartures ?? 0) > 0);
    return { id: fv?.id, frozenDepartures: fv?.frozenDepartures ?? 0, moveCount: window.__trafficEverywhere.moveCount };
  });
  await page.evaluate((id) => window.__trafficEverywhere.dispatchVehicle(id), frozenBefore.id);
  await sleep(250);
  const frozenAfter = await page.evaluate(() => ({
    moveCount: window.__trafficEverywhere.moveCount,
    toastText: document.querySelector('.hud-toast')?.textContent ?? '',
  }));

  // Composite 4x2 showcase sheet
  execFileSync('magick', [
    '(', shots[0], shots[1], shots[2], shots[3], '+append', ')',
    '(', shots[4], shots[5], shots[6], shots[7], '+append', ')',
    '-append',
    '-resize', 'x1440',
    path.join(OUT, 'mechanics_showcase_sheet.png'),
  ]);

  const ok =
    errors.length === 0 &&
    results.every((r) => r.clippingPairs === 0 && r.maxVehiclesInAnyBay <= 1) &&
    results[0].vans > 0 &&
    results[0].buses > 0 &&
    results[0].coaches > 0 &&
    results[1].boulderBays > 0 &&
    results[2].limos > 0 &&
    results[3].ambulances > 0 &&
    results[4].angledGarages > 0 &&
    results[5].frozen > 0 &&
    results[6].feederGates > 0 &&
    results[7].baysLen === 5 &&
    ambAfter.moveCount === 1 &&
    ambAfter.countdownAfter === ambBefore.countdownBefore - 1 &&
    frozenAfter.moveCount === 0 &&
    frozenAfter.toastText.toLowerCase().includes('frozen');

  console.log(JSON.stringify({
    ok,
    errors,
    results,
    ambulanceTickCheck: { ...ambBefore, ...ambAfter },
    frozenRejectCheck: { ...frozenBefore, ...frozenAfter },
    showcase: 'test-results/eval/mechanics/mechanics_showcase_sheet.png',
  }, null, 2));

  if (!ok) process.exitCode = 1;
} catch (err) {
  console.error('MECHANICS_SHOWCASE_FAILED:', err);
  process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  if (browser) await Promise.race([browser.close().catch(() => {}), sleep(1000)]);
  process.exit(process.exitCode || 0);
}
