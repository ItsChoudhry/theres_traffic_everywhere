import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve('.');
const OUT_DIR = path.join(ROOT, 'test-results', 'assets');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4177;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')], {
  stdio: 'ignore',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
let browser;

try {
  await sleep(400);
  browser = await chromium.launch({
    executablePath: '/usr/bin/chromium',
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

  const page = await browser.newPage({ viewport: { width: 960, height: 580 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(12000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`http://127.0.0.1:${PORT}/?preview=assets`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__assetPreview?.ready), { timeout: 12000 });
  await sleep(300);
  await page.screenshot({ path: path.join(OUT_DIR, 'threejs_preview_hero.png'), animations: 'disabled' });

  await page.evaluate(() => window.__assetPreview.setPreset('gameplay'));
  await sleep(250);
  await page.screenshot({ path: path.join(OUT_DIR, 'threejs_preview_gameplay.png'), animations: 'disabled' });

  await page.evaluate(() => window.__assetPreview.setPreset('closeup'));
  await sleep(250);
  await page.screenshot({ path: path.join(OUT_DIR, 'threejs_preview_closeup.png'), animations: 'disabled' });

  console.log(JSON.stringify({ ok: errors.length === 0, errors }));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
