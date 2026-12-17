import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const DIST_DIR = path.resolve('web/dist');
const OUT_DIR = '/tmp/eval_undo_audio';
fs.mkdirSync(OUT_DIR, { recursive: true });

function resolveBrowserPath() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/?debug=1&play=level-06`;

const browser = await chromium.launch({
  executablePath: resolveBrowserPath(),
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();

const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
page.on('pageerror', (err) => errors.push(String(err)));

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function getBoardAudit() {
  return page.evaluate(() => {
    const h = window.__trafficEverywhere;
    const t = h.getSceneTelemetry();
    const stateIds = h.state.vehicles.map((v) => v.id);
    const meshIds = t.lotVehicleMeshes.map((m) => m.id);
    const missingLotMeshes = stateIds.filter((id) => !meshIds.includes(id));
    const extraLotMeshes = meshIds.filter((id) => !stateIds.includes(id));
    const stateBayIds = h.state.bays
      .filter((b) => b.kind === 'occupied')
      .map((b) => b.vehicle.id);
    return {
      levelId: h.levelId,
      moveCount: h.state.moveCount,
      stateVehicleCount: stateIds.length,
      lotMeshCount: meshIds.length,
      missingLotMeshes,
      extraLotMeshes,
      stateBayIds,
      staticBayVehicleIds: t.staticBayVehicleIds,
      stagingBayVehicleIds: t.stagingBayVehicleIds,
      drivingIds: t.drivingVehicleMeshes.map((d) => d.id),
      activeDrivingCount: t.activeDrivingCount,
      stagingBayCount: t.stagingBayCount,
      maxVehiclesInAnyBay: t.bayAudit.maxVehiclesInAnyBay,
      apronOverlapCount: t.bayAudit.apronOverlapCount,
      garages: h.state.garages.map((g) => ({ id: g.id, q: g.queue.length })),
      audio: h.getAudioStats(),
    };
  });
}

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__trafficEverywhere?.getSceneTelemetry?.()?.assetsReady === true, { timeout: 25000 });
await page.waitForTimeout(350);

// === TEST 1: Level 6 - Mid-drive 2-tap Undo must NOT despawn Car 1, and 2nd Undo restores Car 1 ===
const initL6 = await getBoardAudit();
assert(initL6.missingLotMeshes.length === 0 && initL6.extraLotMeshes.length === 0, 'L6 init 1:1 lot parity');

const twoCars = await page.evaluate(() => {
  const h = window.__trafficEverywhere;
  const loopColors = new Set(h.state.activeLoop.slice(0, 16));
  const matching = h.state.vehicles.find((v) => h.unblocked.includes(v.id) && loopColors.has(v.color));
  const firstId = matching ? matching.id : h.unblocked[0];
  const secondId = h.unblocked.find((id) => id !== firstId);
  return {
    firstId,
    firstPt: h.getVehicleScreenPoint(firstId),
    secondId,
    secondPt: secondId ? h.getVehicleScreenPoint(secondId) : null,
  };
});

await page.mouse.click(twoCars.firstPt.x, twoCars.firstPt.y);
await page.waitForTimeout(140);
await page.mouse.click(twoCars.secondPt.x, twoCars.secondPt.y);
await page.waitForTimeout(140);
const afterTwoTaps = await getBoardAudit();
assert(afterTwoTaps.moveCount === 2, `Expected moveCount=2 after 2 taps, got ${afterTwoTaps.moveCount}`);
assert(afterTwoTaps.activeDrivingCount >= 2, `Expected >=2 driving cars, got ${afterTwoTaps.activeDrivingCount}`);

// Undo once (move 2 -> move 1): Car 2 returns to lot, Car 1 MUST NOT DESPAWN!
await page.click('button[aria-label="Undo last move"]');
await page.waitForTimeout(120);
const afterUndo1 = await getBoardAudit();
await page.screenshot({ path: `${OUT_DIR}/01_l6_undo_preserves_car1.png` });
assert(afterUndo1.moveCount === 1, `Expected moveCount=1 after Undo1, got ${afterUndo1.moveCount}`);
assert(
  afterUndo1.missingLotMeshes.length === 0 && afterUndo1.extraLotMeshes.length === 0,
  `Undo1 lot mismatch: missing=${afterUndo1.missingLotMeshes} extra=${afterUndo1.extraLotMeshes}`,
);
assert(
  afterUndo1.activeDrivingCount >= 1 || afterUndo1.staticBayVehicleIds.includes(twoCars.firstId),
  `Car 1 (${twoCars.firstId}) DESPAWNED on Undo1! driving=${afterUndo1.drivingIds} staticBays=${afterUndo1.staticBayVehicleIds}`,
);

// Undo a second time (move 1 -> move 0): Car 1 cleanly cancels drive/depart and returns 1:1 to lot!
await page.click('button[aria-label="Undo last move"]');
await page.waitForTimeout(200);
const afterUndo2 = await getBoardAudit();
await page.screenshot({ path: `${OUT_DIR}/02_l6_undo_back_to_init.png` });
assert(afterUndo2.moveCount === 0, `Expected moveCount=0 after Undo2, got ${afterUndo2.moveCount}`);
assert(afterUndo2.stateVehicleCount === initL6.stateVehicleCount, 'L6 vehicle count restored');
assert(afterUndo2.lotMeshCount === initL6.stateVehicleCount, 'L6 lot mesh count restored');
assert(afterUndo2.activeDrivingCount === 0, `Expected 0 active driving after full undo, got ${afterUndo2.activeDrivingCount}`);
assert(afterUndo2.missingLotMeshes.length === 0 && afterUndo2.extraLotMeshes.length === 0, 'L6 full undo 1:1 lot parity');

// === TEST 2: Level 21 - Non-matching bay car + Shuffle + Extra Bay + Undo chain ===
await page.evaluate(() => window.__trafficEverywhere.startLevel('level-21'));
await page.waitForTimeout(350);
const initL21 = await getBoardAudit();
const l21Pick = await page.evaluate(() => {
  const h = window.__trafficEverywhere;
  const ids = h.unblocked.slice(0, 2);
  return ids.map((id) => ({ id, pt: h.getVehicleScreenPoint(id) }));
});
await page.mouse.click(l21Pick[0].pt.x, l21Pick[0].pt.y);
await page.waitForTimeout(1400); // let car 0 settle into bay 0
await page.click('button[aria-label="Shuffle lot vehicle colors"]');
await page.waitForTimeout(180);
await page.mouse.click(l21Pick[1].pt.x, l21Pick[1].pt.y);
await page.waitForTimeout(180);
await page.click('button[aria-label="Undo last move"]'); // undo tap 2
await page.waitForTimeout(160);
const l21AfterUndoTap2 = await getBoardAudit();
await page.screenshot({ path: `${OUT_DIR}/03_l21_bay_preserved_on_undo.png` });
assert(
  l21AfterUndoTap2.missingLotMeshes.length === 0 && l21AfterUndoTap2.extraLotMeshes.length === 0,
  'L21 undo tap2 1:1 lot parity',
);
assert(
  l21AfterUndoTap2.staticBayVehicleIds.includes(l21Pick[0].id) ||
    l21AfterUndoTap2.drivingIds.some((d) => d.startsWith(l21Pick[0].id)),
  `L21 Bay 0 car ${l21Pick[0].id} vanished after Undo!`,
);
await page.click('button[aria-label="Undo last move"]'); // undo shuffle
await page.waitForTimeout(160);
await page.click('button[aria-label="Undo last move"]'); // undo tap 1
await page.waitForTimeout(200);
const l21FullUndo = await getBoardAudit();
assert(l21FullUndo.moveCount === 0, 'L21 full undo moveCount=0');
assert(l21FullUndo.lotMeshCount === initL21.stateVehicleCount, 'L21 full undo exact mesh count');
assert(l21FullUndo.missingLotMeshes.length === 0 && l21FullUndo.extraLotMeshes.length === 0, 'L21 full undo 1:1 parity');

// === TEST 3: Level 1 - Rapid polyphonic multi-bus boarding + soundscape telemetry ===
await page.evaluate(() => window.__trafficEverywhere.startLevel('level-01'));
await page.waitForTimeout(350);

// Dispatch 3 cars in quick succession so multiple vehicles board & depart polyphonically!
for (let step = 0; step < 3; step++) {
  const pick = await page.evaluate(() => {
    const h = window.__trafficEverywhere;
    const id = h.unblocked[0];
    return id ? { id, pt: h.getVehicleScreenPoint(id) } : null;
  });
  if (!pick) break;
  await page.mouse.click(pick.pt.x, pick.pt.y);
  await page.waitForTimeout(260);
}
await page.waitForTimeout(2800);
await page.screenshot({ path: `${OUT_DIR}/04_l1_polyphonic_boarding.png` });
const finalAudit = await getBoardAudit();

assert(finalAudit.maxVehiclesInAnyBay <= 1, `Bay stacking detected: ${finalAudit.maxVehiclesInAnyBay}`);
assert(finalAudit.apronOverlapCount === 0, `Apron overlap detected: ${finalAudit.apronOverlapCount}`);
assert(finalAudit.audio.unlocked === true, 'Audio must be unlocked after real user clicks');
assert((finalAudit.audio.byKind.unitBoardPop ?? 0) >= 8, `Expected >=8 per-unit boarding pops, got ${finalAudit.audio.byKind.unitBoardPop}`);
assert((finalAudit.audio.byKind.dispatch ?? 0) >= 3, `Expected >=3 dispatch sounds, got ${finalAudit.audio.byKind.dispatch}`);
assert((finalAudit.audio.byKind.depart ?? 0) >= 1, `Expected >=1 depart sound, got ${finalAudit.audio.byKind.depart}`);
assert((finalAudit.audio.byKind.undo ?? 0) >= 4, `Expected >=4 undo sounds, got ${finalAudit.audio.byKind.undo}`);
assert((finalAudit.audio.byKind.shuffle ?? 0) >= 1, `Expected >=1 shuffle sound, got ${finalAudit.audio.byKind.shuffle}`);
assert(finalAudit.audio.maxConcurrentVoices >= 3, `Expected polyphonic overlap (>=3 voices), got ${finalAudit.audio.maxConcurrentVoices}`);
assert(errors.length === 0, `Console/page errors: ${errors.join(' | ')}`);

console.log(
  JSON.stringify(
    {
      ok: true,
      l6UndoPreservedDriving: afterUndo1.drivingIds,
      l6FullUndoMeshes: `${afterUndo2.lotMeshCount}/${initL6.stateVehicleCount}`,
      l21BayPreserved: l21AfterUndoTap2.staticBayVehicleIds,
      l21FullUndoMeshes: `${l21FullUndo.lotMeshCount}/${initL21.stateVehicleCount}`,
      audio: finalAudit.audio,
      errors: errors.length,
    },
    null,
    2,
  ),
);

await browser.close();
server.close();
