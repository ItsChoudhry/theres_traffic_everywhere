import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'test-results', 'audit', 'shapes');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync('/tmp/xdg-cfg', { recursive: true });
fs.mkdirSync('/tmp/xdg-cache', { recursive: true });

const PORT = 4183;
const server = spawn(
  'python3',
  ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', path.join(ROOT, 'web', 'dist')],
  { stdio: 'ignore' },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;

const TARGETS = [
  { id: 'level-01', label: 'oval', expectedShape: 'oval' },
  { id: 'level-03', label: 'capsule', expectedShape: 'capsule' },
  { id: 'level-04', label: 'heart', expectedShape: 'heart' },
  { id: 'level-05', label: 'arch', expectedShape: 'arch' },
  { id: 'level-07', label: 'kidney', expectedShape: 'kidney' },
  { id: 'level-02', label: 'clover', expectedShape: 'clover' },
  { id: 'level-06', label: 'diamond', expectedShape: 'diamond' },
  { id: 'level-08', label: 'bowtie', expectedShape: 'bowtie' },
  { id: 'level-09', label: 'crown', expectedShape: 'crown' },
  { id: 'level-10', label: 'wave', expectedShape: 'wave' },
];

const SHAPE_OVERRIDES = [
  ['level-02', 'clover'],
  ['level-06', 'diamond'],
  ['level-08', 'bowtie'],
  ['level-09', 'crown'],
  ['level-10', 'wave'],
];

try {
  await sleep(400);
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
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));

  await page.route('**/assets/index-*.js', async (route) => {
    const resp = await route.fetch();
    let body = await resp.text();
    for (const [lvlId, newShape] of SHAPE_OVERRIDES) {
      const re = new RegExp(`("${lvlId}"[^;]{0,180}=")((?:oval|capsule|heart|arch|kidney))(")`);
      body = body.replace(re, `$1${newShape}$3`);
    }
    await route.fulfill({ response: resp, body });
  });

  await page.goto(`http://127.0.0.1:${PORT}/?play=level-01&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.getSceneTelemetry()?.assetsReady), { timeout: 20000 });

  const results = [];
  const imgPaths = [];

  for (const t of TARGETS) {
    await page.evaluate((id) => window.__trafficEverywhere.startLevel(id), t.id);
    await sleep(650);
    const snap = await page.evaluate(() => window.__trafficEverywhere.getSceneTelemetry());
    const shotPath = path.join(OUT, `${t.id}_${t.label}.png`);
    await page.screenshot({ path: shotPath });
    imgPaths.push(shotPath);
    results.push({
      level: t.id,
      shape: snap.trackShape,
      clippingPairs: snap.crowd?.clippingPairs ?? -1,
      colorFlickerCount: snap.crowd?.colorFlickerCount ?? -1,
      unplacedLoopSquads: snap.crowd?.unplacedLoopSquads ?? -1,
      visualLoopPawns: snap.crowd?.visualLoopPawns ?? -1,
      authoritativeLoopPawns: snap.crowd?.authoritativeLoopPawns ?? -1,
      loopColorMismatch: snap.crowd?.loopColorMismatch ?? -1,
      minPawnDist: snap.crowd?.minPawnDist ?? -1,
    });
  }

  // Create a crisp 5x2 showcase collage of all 10 track shapes!
  execFileSync('magick', [
    '(', imgPaths[0], imgPaths[1], imgPaths[2], imgPaths[3], imgPaths[4], '+append', ')',
    '(', imgPaths[5], imgPaths[6], imgPaths[7], imgPaths[8], imgPaths[9], '+append', ')',
    '-append',
    '-resize', '1800x',
    path.join(OUT, 'shapes_showcase.png'),
  ]);

  const allClean =
    consoleErrors.length === 0 &&
    results.every((r, idx) => r.shape === TARGETS[idx].expectedShape && r.clippingPairs === 0 && r.unplacedLoopSquads === 0);

  console.log(JSON.stringify({ ok: allClean, consoleErrors, results }, null, 2));
  if (!allClean) process.exitCode = 1;
} catch (err) {
  console.error('AUDIT_SHAPES_ERR:', err);
  process.exitCode = 1;
} finally {
  server.kill('SIGKILL');
  if (browser) {
    await Promise.race([browser.close().catch(() => {}), sleep(1000)]);
  }
  process.exit(process.exitCode || 0);
}
