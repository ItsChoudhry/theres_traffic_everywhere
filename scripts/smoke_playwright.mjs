import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'smoke');
const FRAMES_DIR = path.join(OUT_DIR, 'frames');
fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4176;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')], {
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const consoleErrors = [];
const pageErrors = [];

let browser;
try {
  await sleep(400);
  browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
    headless: true,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: '/tmp/xdg-cfg',
      XDG_CACHE_HOME: '/tmp/xdg-cache',
    },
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
  page.setDefaultTimeout(10000);
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  // Use CDP Page.startScreencast so video recording uses system ffmpeg cleanly inside sandbox
  const cdp = await context.newCDPSession(page);
  let frameIdx = 0;
  cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
    const file = path.join(FRAMES_DIR, `frame_${String(frameIdx++).padStart(4, '0')}.png`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-06`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere), { timeout: 8000 });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 2 });

  await sleep(2600);
  await page.screenshot({ path: path.join(OUT_DIR, 'level06_initial.png') });

  const initialState = await page.evaluate(() => ({
    levelId: window.__trafficEverywhere.levelId,
    moveCount: window.__trafficEverywhere.moveCount,
    unblocked: window.__trafficEverywhere.unblocked,
    boarded: window.__trafficEverywhere.boarded,
    total: window.__trafficEverywhere.total,
    status: window.__trafficEverywhere.status,
  }));

  // Also test real touch/mouse tap on the canvas and dispatch 2 unblocked vehicles
  await page.mouse.click(195, 560);
  await sleep(200);
  const picks = initialState.unblocked.slice(0, 2);
  for (const id of picks) {
    await page.evaluate((vid) => window.__trafficEverywhere.dispatchVehicle(vid), id);
    await sleep(700);
  }
  await sleep(1600);
  await page.screenshot({ path: path.join(OUT_DIR, 'level06_after_moves.png') });

  await cdp.send('Page.stopScreencast');

  const afterState = await page.evaluate(() => ({
    moveCount: window.__trafficEverywhere.moveCount,
    boarded: window.__trafficEverywhere.boarded,
    total: window.__trafficEverywhere.total,
    status: window.__trafficEverywhere.status,
  }));

  await context.close();

  const videoPath = path.join(OUT_DIR, 'gameplay_smoke.mp4');
  if (frameIdx > 0) {
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-framerate', '12',
      '-i', path.join(FRAMES_DIR, 'frame_%04d.png'),
      '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      videoPath,
    ]);
  }

  console.log(JSON.stringify({
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && frameIdx > 0,
    capturedFrames: frameIdx,
    videoPath: frameIdx > 0 ? videoPath : null,
    initialState,
    picks,
    afterState,
    consoleErrors,
    pageErrors,
  }, null, 2));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
