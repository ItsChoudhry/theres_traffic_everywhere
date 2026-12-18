import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const BIN = path.resolve('target/debug/bus-server');
const DIST_DIR = path.resolve('web/dist');
const DB_PATH = '/tmp/eval_bus_sync.db';
const OUT_DIR = '/tmp/eval_sync_server';
const PORT = 18089;
const BASE_URL = `http://127.0.0.1:${PORT}`;

fs.rmSync(DB_PATH, { force: true });
fs.rmSync(`${DB_PATH}-wal`, { force: true });
fs.rmSync(`${DB_PATH}-shm`, { force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

const server = spawn(BIN, [], {
  env: {
    ...process.env,
    BIND_ADDR: `127.0.0.1:${PORT}`,
    DATABASE_PATH: DB_PATH,
    STATIC_DIR: DIST_DIR,
    COOKIE_SECURE: 'auto',
    RUST_LOG: 'bus_server=info',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverLogs = '';
server.stdout.on('data', (d) => (serverLogs += d.toString()));
server.stderr.on('data', (d) => (serverLogs += d.toString()));

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`bus-server failed to start:\n${serverLogs}`);
}

let browser;
try {
  const healthRes = await waitForHealth();
  const health = await healthRes.json();
  assert(health.status === 'ok', 'health ok');
  assert(healthRes.headers.get('cache-control') === 'no-store', 'api no-store');

  const swRes = await fetch(`${BASE_URL}/sw.js`);
  assert(swRes.ok && swRes.headers.get('cache-control') === 'no-cache', 'sw.js ok');

  browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome-stable',
    headless: true,
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });

  // Device 0: Clean first-time visit (no ?debug=1) -> Welcome Sync popup appears once, "Maybe later" hides it
  const ctx0 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page0 = await ctx0.newPage();
  await page0.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
  const welcomeDialog = page0.locator('[role="dialog"][aria-label="Save Your Progress"]');
  await welcomeDialog.waitFor({ state: 'visible', timeout: 20000 });
  await page0.screenshot({ path: `${OUT_DIR}/00_welcome_sync_modal.png` });
  await page0.click('button:has-text("Maybe later")');
  await welcomeDialog.waitFor({ state: 'hidden', timeout: 5000 });
  await page0.reload({ waitUntil: 'domcontentloaded' });
  await page0.waitForSelector('button:has-text("Play")', { timeout: 20000 });
  await page0.waitForTimeout(400);
  assert((await welcomeDialog.count()) === 0, 'Welcome modal should stay dismissed after Maybe later');
  await ctx0.close();

  // Device 1: Create account "Sarah" + PIN "2468"
  const ctx1 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page1 = await ctx1.newPage();
  const p1Errors = [];
  page1.on('pageerror', (e) => p1Errors.push(String(e)));

  await page1.goto(`${BASE_URL}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page1.waitForSelector('button:has-text("Settings")', { timeout: 20000 });
  await page1.click('button:has-text("Settings")');
  await page1.fill('input[aria-label="Player name"]', 'Sarah');
  await page1.fill('input[aria-label="PIN"]', '2468');
  await page1.screenshot({ path: `${OUT_DIR}/01_settings_pin_form.png` });

  await page1.click('button:has-text("Create Account")');
  await page1.waitForSelector('text=Signed in as Sarah', { timeout: 10000 });
  // Simulate completing a level by posting directly with page1's session cookie
  await page1.evaluate(async () => {
    const r = await fetch('/api/v1/levels/level-01/complete', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moves: 11, pureClear: true, grade: 'A+' }),
    });
    if (!r.ok) throw new Error('complete failed');
  });
  await page1.screenshot({ path: `${OUT_DIR}/02_settings_signed_in.png` });

  // Device 2 (fresh cookies & localStorage, simulating cleared cookies / new phone)
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page2 = await ctx2.newPage();
  const p2Errors = [];
  page2.on('pageerror', (e) => p2Errors.push(String(e)));

  await page2.goto(`${BASE_URL}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page2.waitForSelector('button:has-text("Settings")', { timeout: 20000 });
  await page2.click('button:has-text("Settings")');
  await page2.fill('input[aria-label="Player name"]', 'sarah');
  await page2.fill('input[aria-label="PIN"]', '2468');
  await page2.click('button:has-text("Sign In")');
  await page2.waitForSelector('text=Signed in as Sarah', { timeout: 10000 });

  const badge = await page2.locator('[role="group"][aria-label="Save Progress"] .toggle-pill').innerText();
  assert(badge === 'Saved', `Expected Saved badge, got ${badge}`);

  const recoveredText = await page2.locator('text=1 cleared').count();
  assert(recoveredText === 1, 'Expected Lv 1 progress restored after sign-in');
  assert(p1Errors.length === 0 && p2Errors.length === 0, 'Zero page errors');

  console.log(JSON.stringify({ ok: true, badge, recoveredLevels: 1 }, null, 2));
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
