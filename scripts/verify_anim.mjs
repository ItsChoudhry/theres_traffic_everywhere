import fs from 'node:fs';
import { spawn } from 'node:child_process';

const OUT_DIR = '/tmp/verify_anim';
const CDP_PORT = 9223;
const HTTP_PORT = 4175;
const lvl6 = JSON.parse(fs.readFileSync('levels/level-06.json', 'utf8'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('python3', ['-m', 'http.server', String(HTTP_PORT), '--bind', '127.0.0.1', '--directory', 'web/dist'], {
  stdio: 'ignore',
});

const chrome = spawn(
  'chromium',
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-crash-reporter',
    '--disable-breakpad',
    '--disable-dev-shm-usage',
    '--user-data-dir=/tmp/chrome-prof-cdp',
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    `--remote-debugging-port=${CDP_PORT}`,
    '--window-size=390,844',
    `http://127.0.0.1:${HTTP_PORT}/?play=level-06`,
  ],
  {
    env: { ...process.env, XDG_CONFIG_HOME: '/tmp/xdg-cfg', XDG_CACHE_HOME: '/tmp/xdg-cache' },
    stdio: 'ignore',
  },
);

async function getTargetWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error('Timed out waiting for Chromium CDP target');
}

try {
  await sleep(600);
  const wsUrl = await getTargetWs();
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const errors = [];

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails?.text || 'Runtime exception');
    } else if (msg.method === 'Console.messageAdded' && msg.params.message?.level === 'error') {
      errors.push(msg.params.message.text);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Console.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });

  const evalJs = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true });
    return res.result?.value;
  };

  const snap = async (filename) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${OUT_DIR}/${filename}`, Buffer.from(data, 'base64'));
  };

  for (let i = 0; i < 40; i++) {
    if (await evalJs('Boolean(window.__trafficEverywhere)')) break;
    await sleep(150);
  }

  // Wait for walk-in to settle
  await sleep(5200);

  // Pick one unblocked big bus (16) and two compact cars (8) rapidly to verify zero bay stacking + 2 clean sizes!
  const unblocked = await evalJs('window.__trafficEverywhere.unblocked');
  const byId = Object.fromEntries(lvl6.vehicles.map((v) => [v.id, v]));
  const busPick = unblocked.find((id) => byId[id]?.kind === 'bus');
  const carPicks = unblocked.filter((id) => byId[id]?.kind === 'car').slice(0, 2);
  const picks = [busPick, ...carPicks].filter(Boolean);
  console.log('Dispatching 2-size mix:', picks.map((id) => `${id}:${byId[id].kind}:${byId[id].color}`));

  for (const id of picks) {
    await evalJs(`window.__trafficEverywhere.dispatchVehicle(${JSON.stringify(id)})`);
    await sleep(250);
  }

  // Capture once all 3 pull into Bay 1, Bay 2, Bay 3 side-by-side!
  await sleep(2300);
  await snap('verify_2sizes_side_by_side.png');

  const afterState = await evalJs('({ moveCount: window.__trafficEverywhere.moveCount, boarded: window.__trafficEverywhere.boarded, total: window.__trafficEverywhere.total, status: window.__trafficEverywhere.status })');
  console.log('After dispatch:', afterState);
  console.log('Console/Runtime errors:', errors.length, errors);

  ws.close();
} finally {
  chrome.kill('SIGTERM');
  server.kill('SIGTERM');
}
