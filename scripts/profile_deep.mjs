import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4198;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();

  // Instrument Long Tasks before navigation
  await page.addInitScript(() => {
    window.__longTasks = [];
    if ('PerformanceObserver' in window) {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__longTasks.push({
              t: Math.round(entry.startTime),
              dur: Math.round(entry.duration),
            });
          }
        });
        obs.observe({ entryTypes: ['longtask'] });
      } catch {}
    }
  });

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-26&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 20000 });
  await sleep(400);

  const report = {};

  for (const levelId of ['level-26', 'level-53', 'level-55']) {
    await page.evaluate((id) => {
      window.__longTasks = [];
      window.__trafficEverywhere.startLevel(id);
    }, levelId);
    await page.waitForFunction((id) => window.__trafficEverywhere?.levelId === id, levelId, { timeout: 10000 });
    await sleep(400);

    const idleSnap = await page.evaluate(() => {
      const t = window.__trafficEverywhere.getSceneTelemetry();
      return {
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        vehicles: window.__trafficEverywhere.state.vehicles.length,
        bays: window.__trafficEverywhere.state.bays.map((b) => b.kind),
        passengers: window.__trafficEverywhere.total,
        longTasksOnLoad: window.__longTasks.slice(),
      };
    });

    // Click 6 solver moves and capture long tasks + handlerMs + rAF spikes after each click!
    const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(25000));
    const moves = (sol.moves || []).slice(0, 6);
    const clickProfiles = [];

    for (let i = 0; i < moves.length; i++) {
      try {
        await page.waitForFunction(
          () => (window.__trafficEverywhere.getSceneTelemetry()?.freeVisualBayCount ?? 0) >= 1,
          { timeout: 6000 },
        );
      } catch {
        break;
      }
      const vid = moves[i];
      const pt = await page.evaluate((id) => window.__trafficEverywhere.getVehicleScreenPoint(id), vid);
      if (!pt) continue;

      await page.evaluate(() => {
        window.__longTasks = [];
      });

      const tapRes = await page.evaluate(
        ({ x, y }) =>
          new Promise((resolve) => {
            const canvas = document.querySelector('canvas');
            const t0 = performance.now();
            canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }));
            canvas.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }));
            const handlerMs = Math.round((performance.now() - t0) * 10) / 10;
            requestAnimationFrame(() => {
              const raf1Ms = Math.round((performance.now() - t0) * 10) / 10;
              resolve({ handlerMs, raf1Ms });
            });
          }),
        pt,
      );

      await sleep(350);
      const after = await page.evaluate(() => {
        const t = window.__trafficEverywhere.getSceneTelemetry();
        return {
          drawCalls: t.drawCalls,
          triangles: t.triangles,
          emptyBays: window.__trafficEverywhere.state.bays.filter((b) => b.kind === 'empty').length,
          longTasksAfterClick: window.__longTasks.slice(),
        };
      });
      clickProfiles.push({ move: i + 1, vid, ...tapRes, ...after });
    }

    report[levelId] = { idleSnap, clickProfiles };
  }

  console.log(JSON.stringify(report, null, 2));
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
