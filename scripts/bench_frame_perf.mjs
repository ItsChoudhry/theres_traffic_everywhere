import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = '/tmp/perf_verify';
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const PORT = 4192;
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
  await sleep(300);

  const measureRafFrames = async (count = 45) =>
    page.evaluate(
      (n) =>
        new Promise((resolve) => {
          const deltas = [];
          let last = performance.now();
          let i = 0;
          const step = (now) => {
            deltas.push(now - last);
            last = now;
            i += 1;
            if (i >= n) {
              const sorted = [...deltas].sort((a, b) => a - b);
              const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
              const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
              resolve({
                frames: deltas.length,
                avgMs: Number(avg.toFixed(2)),
                p50Ms: Number(pct(0.5).toFixed(2)),
                p95Ms: Number(pct(0.95).toFixed(2)),
                maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
              });
            } else {
              requestAnimationFrame(step);
            }
          };
          requestAnimationFrame((t) => {
            last = t;
            requestAnimationFrame(step);
          });
        }),
      count,
    );

  const report = {};

  for (const levelId of LEVELS) {
    await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), levelId);
    await page.waitForFunction((id) => window.__trafficEverywhere?.levelId === id, levelId, { timeout: 10000 });
    await sleep(350);

    await page.screenshot({ path: path.join(OUT_DIR, `${levelId}_initial.png`) });

    const idleTel = await page.evaluate(() => {
      const t = window.__trafficEverywhere.getSceneTelemetry();
      const s = window.__trafficEverywhere.state;
      return {
        vehicles: s.vehicles.length,
        passengers: window.__trafficEverywhere.total,
        bays: s.bays.length,
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        lotMeshCount: t.lotVehicleMeshes.length,
        crowd: t.crowd
          ? {
              visualLoopPawns: t.crowd.visualLoopPawns,
              authoritativeLoopPawns: t.crowd.authoritativeLoopPawns,
              clippingPairs: t.crowd.clippingPairs,
              minPawnDist: t.crowd.minPawnDist,
              speed: t.crowd.speed,
            }
          : null,
      };
    });

    const idleRaf = await measureRafFrames(30);

    const sol = await page.evaluate(() => window.__trafficEverywhere.solveCurrent(40000));
    const moves = (sol.moves || []).slice(0, 6);
    const handlerTimes = [];
    const raf1Times = [];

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

      const measured = await page.evaluate(
        ({ x, y }) =>
          new Promise((resolve) => {
            const canvas = document.querySelector('canvas');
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
              resolve({ handlerMs, raf1Ms });
            });
          }),
        pt,
      );
      handlerTimes.push(measured.handlerMs);
      raf1Times.push(measured.raf1Ms);
      await sleep(180);
    }

    const activeRaf = await measureRafFrames(30);
    await page.screenshot({ path: path.join(OUT_DIR, `${levelId}_active.png`) });

    const activeTel = await page.evaluate(() => {
      const t = window.__trafficEverywhere.getSceneTelemetry();
      return {
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        clippingPairs: t.crowd?.clippingPairs ?? -1,
        minPawnDist: t.crowd?.minPawnDist ?? -1,
      };
    });

    const summarize = (arr) => {
      const s = [...arr].sort((a, b) => a - b);
      const avg = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
      const pct = (p) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0);
      return {
        avg: Number(avg.toFixed(2)),
        p50: Number(pct(0.5).toFixed(2)),
        p95: Number(pct(0.95).toFixed(2)),
        max: Number((s[s.length - 1] ?? 0).toFixed(2)),
      };
    };

    report[levelId] = {
      idle: idleTel,
      idleRaf,
      active: activeTel,
      activeRaf,
      tapsMeasured: handlerTimes.length,
      clickHandlerMs: summarize(handlerTimes),
      clickRaf1Ms: summarize(raf1Times),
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
