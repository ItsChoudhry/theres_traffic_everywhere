import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4189;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEVELS = ['level-21', 'level-52', 'level-55'];
const errors = [];
let browser;

try {
  await sleep(350);
  browser = await chromium.launch({
    executablePath: [
      '/usr/bin/chromium',
      '/usr/bin/google-chrome-stable',
      ].find((p) => fs.existsSync(p)),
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
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-21&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 20000 });
  await page.evaluate(() => window.__trafficEverywhere.setSpeed(2));
  await sleep(250);

  const report = {};

  for (const levelId of LEVELS) {
    await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), levelId);
    await page.waitForFunction((id) => window.__trafficEverywhere?.levelId === id, levelId, { timeout: 10000 });
    await sleep(250);

    const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(40000));
    const moves = (sol.moves || []).slice(0, 10);
    const meta = await page.evaluate(() => ({
      vehicles: window.__trafficEverywhere.state.vehicles.length,
      passengers: window.__trafficEverywhere.total,
      bays: window.__trafficEverywhere.state.bays.length,
    }));

    // Measure pointer-click -> next rAF completion latency and JS main-thread stall on each real click
    const samples = [];
    for (let i = 0; i < moves.length; i++) {
      // Wait until at least 1 visual bay is free (up to 8s) so taps trigger real dispatches
      try {
        await page.waitForFunction(
          () => (window.__trafficEverywhere.getSceneTelemetry()?.freeVisualBayCount ?? 0) >= 1,
          { timeout: 8000 },
        );
      } catch {
        break;
      }
      const vid = moves[i];
      const pt = await page.evaluate((id) => window.__trafficEverywhere.getVehicleScreenPoint(id), vid);
      if (!pt) continue;

      const measured = await page.evaluate(
        ({ x, y }) =>
          new Promise((resolve) => {
            const canvas = document.querySelector('canvas');
            if (!canvas) {
              resolve({ handlerMs: -1, raf1Ms: -1, raf2Ms: -1 });
              return;
            }
            const t0 = performance.now();
            canvas.dispatchEvent(
              new PointerEvent('pointerdown', {
                bubbles: true,
                cancelable: true,
                clientX: x,
                clientY: y,
                pointerId: 1,
                pointerType: 'touch',
              }),
            );
            canvas.dispatchEvent(
              new PointerEvent('pointerup', {
                bubbles: true,
                cancelable: true,
                clientX: x,
                clientY: y,
                pointerId: 1,
                pointerType: 'touch',
              }),
            );
            const handlerMs = performance.now() - t0;
            requestAnimationFrame(() => {
              const raf1Ms = performance.now() - t0;
              requestAnimationFrame(() => {
                const raf2Ms = performance.now() - t0;
                resolve({
                  handlerMs: Number(handlerMs.toFixed(2)),
                  raf1Ms: Number(raf1Ms.toFixed(2)),
                  raf2Ms: Number(raf2Ms.toFixed(2)),
                });
              });
            });
          }),
        pt,
      );

      const moveAfter = await page.evaluate(() => window.__trafficEverywhere.moveCount);
      samples.push({ moveIndex: i + 1, vid, moveAfter, ...measured });
      await sleep(300);
    }

    const handlerTimes = samples.map((s) => s.handlerMs).filter((n) => n >= 0).sort((a, b) => a - b);
    const raf1Times = samples.map((s) => s.raf1Ms).filter((n) => n >= 0).sort((a, b) => a - b);
    const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);
    const pct = (arr, p) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0);

    report[levelId] = {
      ...meta,
      tapsMeasured: samples.length,
      handlerMs: {
        avg: avg(handlerTimes),
        p50: pct(handlerTimes, 0.5),
        p95: pct(handlerTimes, 0.95),
        max: handlerTimes[handlerTimes.length - 1] ?? 0,
      },
      raf1Ms: {
        avg: avg(raf1Times),
        p50: pct(raf1Times, 0.5),
        p95: pct(raf1Times, 0.95),
        max: raf1Times[raf1Times.length - 1] ?? 0,
      },
      samples,
    };
  }

  console.log(JSON.stringify({ ok: errors.length === 0, errors, report }, null, 2));
  if (errors.length > 0) process.exit(1);
} catch (err) {
  console.error('BENCH_FAILED:', err);
  process.exit(1);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
