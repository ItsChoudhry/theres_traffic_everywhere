import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../web/node_modules/playwright-core/index.mjs';

const DIST_DIR = path.resolve('web/dist');
const OUT_DIR = '/tmp/audio_polish_preview';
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

function encodeWavStereo16(left, right, sampleRate) {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = numFrames * numChannels * bytesPerSample;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * bytesPerSample, 28);
  buf.writeUInt16LE(numChannels * bytesPerSample, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }
  return buf;
}

function analyzeStereoPcm(left, right, sampleRate) {
  const n = left.length;
  let peak = 0;
  let sumSqL = 0;
  let sumSqR = 0;
  let sumL = 0;
  let sumR = 0;
  let activeSamples = 0;
  let activeSumSq = 0;
  let crossSum = 0;

  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    sumL += l;
    sumR += r;
    sumSqL += l * l;
    sumSqR += r * r;
    crossSum += l * r;
    const monoSq = 0.5 * (l * l + r * r);
    if (monoSq > 1e-6) {
      activeSamples++;
      activeSumSq += monoSq;
    }
  }

  const peakDbfs = peak > 0 ? 20 * Math.log10(peak) : -120;
  const activeRms = activeSamples > 0 ? Math.sqrt(activeSumSq / activeSamples) : 0;
  const activeRmsDbfs = activeRms > 0 ? 20 * Math.log10(activeRms) : -120;
  const dcOffset = Math.max(Math.abs(sumL / n), Math.abs(sumR / n));
  const denom = Math.sqrt(sumSqL * sumSqR);
  const stereoCorr = denom > 1e-12 ? crossSum / denom : 1;

  // Spectral centroid & >6kHz harshness via windowed FFT-like bank on 128 log-spaced bins (60 Hz .. 14 kHz)
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = 0.5 * (left[i] + right[i]);

  // Compute averaged short-time spectrum across active frames (frameLen = 1024, hop = 512)
  const frameLen = 1024;
  const hop = 512;
  const binFreqs = [];
  for (let f = 80; f <= 14000; f *= 1.075) {
    binFreqs.push(f);
  }
  const binEnergy = new Float64Array(binFreqs.length);
  const hann = new Float64Array(frameLen);
  for (let i = 0; i < frameLen; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameLen - 1)));
  }

  // Goertzel per frequency bin across active frames
  for (let start = 0; start + frameLen <= n; start += hop) {
    let e = 0;
    for (let i = 0; i < frameLen; i++) e += mono[start + i] * mono[start + i];
    if (e / frameLen < 5e-6) continue;

    for (let b = 0; b < binFreqs.length; b++) {
      const w = (2 * Math.PI * binFreqs[b]) / sampleRate;
      const coeff = 2 * Math.cos(w);
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let i = 0; i < frameLen; i++) {
        s0 = mono[start + i] * hann[i] + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      if (power > 0) binEnergy[b] += power;
    }
  }

  let totalE = 0;
  let weightedF = 0;
  let highFreqE = 0;
  for (let b = 0; b < binFreqs.length; b++) {
    totalE += binEnergy[b];
    weightedF += binEnergy[b] * binFreqs[b];
    if (binFreqs[b] >= 6000) highFreqE += binEnergy[b];
  }

  const spectralCentroidHz = totalE > 0 ? weightedF / totalE : 0;
  const harshnessRatio = totalE > 0 ? highFreqE / totalE : 0;

  return {
    peak: Number(peak.toFixed(4)),
    peakDbfs: Number(peakDbfs.toFixed(2)),
    activeRmsDbfs: Number(activeRmsDbfs.toFixed(2)),
    dcOffset: Number(dcOffset.toFixed(6)),
    stereoCorr: Number(stereoCorr.toFixed(3)),
    spectralCentroidHz: Math.round(spectralCentroidHz),
    harshnessPct: Number((harshnessRatio * 100).toFixed(2)),
  };
}

function measureFundamentalHz(samples, sampleRate, targetHz) {
  // Search +/- 22% around targetHz using fine Goertzel scan on the sustain segment (18ms..75ms)
  const startIdx = Math.floor(sampleRate * 0.018);
  const endIdx = Math.min(samples.length, Math.floor(sampleRate * 0.078));
  const len = endIdx - startIdx;
  if (len < 128) return 0;

  const hann = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (len - 1)));
  }

  const fMin = targetHz * 0.8;
  const fMax = targetHz * 1.22;
  let bestF = targetHz;
  let bestP = -1;

  for (let f = fMin; f <= fMax; f += 1.0) {
    const w = (2 * Math.PI * f) / sampleRate;
    const coeff = 2 * Math.cos(w);
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let i = 0; i < len; i++) {
      s0 = samples[startIdx + i] * hann[i] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if (power > bestP) {
      bestP = power;
      bestF = f;
    }
  }
  return bestF;
}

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
const url = `http://127.0.0.1:${port}/?debug=1&play=level-01`;

const browser = await chromium.launch({
  executablePath: resolveBrowserPath(),
  headless: true,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
const page = await context.newPage();

const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
page.on('pageerror', (err) => errors.push(String(err)));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__trafficEverywhere?.createOfflineSoundEngine), { timeout: 25000 });

const SAMPLE_RATE = 44100;
const REGIONS = ['east_asia', 'south_asia', 'middle_east', 'africa', 'latin_america', 'america'];

async function renderInChromium(durationSec, scheduleFnSrc, arg) {
  const result = await page.evaluate(
    async ({ sampleRate, durSec, fnSrc, payload }) => {
      const len = Math.ceil(sampleRate * durSec);
      const offCtx = new OfflineAudioContext(2, len, sampleRate);
      const eng = window.__trafficEverywhere.createOfflineSoundEngine(offCtx);
      const fn = new Function('eng', 'payload', 'profiles', fnSrc);
      fn(eng, payload, window.__trafficEverywhere.regionAudioProfiles);
      const rendered = await offCtx.startRendering();
      const ch0 = rendered.getChannelData(0);
      const ch1 = rendered.getChannelData(1);
      // Quantize to Int16 for fast IPC transfer
      const l16 = new Int16Array(ch0.length);
      const r16 = new Int16Array(ch1.length);
      let truePeak = 0;
      for (let i = 0; i < ch0.length; i++) {
        const a0 = Math.abs(ch0[i]);
        const a1 = Math.abs(ch1[i]);
        if (a0 > truePeak) truePeak = a0;
        if (a1 > truePeak) truePeak = a1;
        l16[i] = Math.max(-32767, Math.min(32767, Math.round(ch0[i] * 32767)));
        r16[i] = Math.max(-32767, Math.min(32767, Math.round(ch1[i] * 32767)));
      }
      const toBase64 = (typed) => {
        const bytes = new Uint8Array(typed.buffer);
        let bin = '';
        const CHUNK = 16384;
        for (let i = 0; i < bytes.length; i += CHUNK) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
        }
        return btoa(bin);
      };
      return {
        truePeak,
        lB64: toBase64(l16),
        rB64: toBase64(r16),
        stats: eng.getStats(),
      };
    },
    { sampleRate: SAMPLE_RATE, durSec: durationSec, fnSrc: scheduleFnSrc, payload: arg },
  );

  const lBuf = Buffer.from(result.lB64, 'base64');
  const rBuf = Buffer.from(result.rB64, 'base64');
  const n = lBuf.length / 2;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = lBuf.readInt16LE(i * 2) / 32767;
    right[i] = rBuf.readInt16LE(i * 2) / 32767;
  }
  return { left, right, truePeak: result.truePeak, stats: result.stats };
}

// 1. Pitch accuracy audit on isolated tonic & 5th boarding pops across all 6 regions
const pitchReport = {};
for (const region of REGIONS) {
  const profile = await page.evaluate((r) => window.__trafficEverywhere.regionAudioProfiles[r], region);
  const step0 = await renderInChromium(
    0.16,
    `eng.setRegionTheme(payload.region); eng.playUnitBoardPop(0, 3, 0.0);`,
    { region },
  );
  const step4 = await renderInChromium(
    0.16,
    `eng.setRegionTheme(payload.region); eng.playUnitBoardPop(4, 3, 0.0);`,
    { region },
  );
  const mono0 = new Float32Array(step0.left.length);
  const mono4 = new Float32Array(step4.left.length);
  for (let i = 0; i < mono0.length; i++) mono0[i] = 0.5 * (step0.left[i] + step0.right[i]);
  for (let i = 0; i < mono4.length; i++) mono4[i] = 0.5 * (step4.left[i] + step4.right[i]);

  const meas0 = measureFundamentalHz(mono0, SAMPLE_RATE, profile.scale[0]);
  const meas4 = measureFundamentalHz(mono4, SAMPLE_RATE, profile.scale[4]);
  const cents0 = Math.round(1200 * Math.log2(meas0 / profile.scale[0]));
  const cents4 = Math.round(1200 * Math.log2(meas4 / profile.scale[4]));
  pitchReport[region] = {
    timbre: profile.timbre,
    step0TargetHz: profile.scale[0],
    step0MeasuredHz: Number(meas0.toFixed(1)),
    step0ErrorCents: cents0,
    step4TargetHz: profile.scale[4],
    step4MeasuredHz: Number(meas4.toFixed(1)),
    step4ErrorCents: cents4,
  };
}

// 2. Per-region musical showcase (Park -> 8-unit cascade -> Big Depart -> Win Fanfare)
const regionMetrics = {};
const allRegionsChunksL = [];
const allRegionsChunksR = [];

for (const region of REGIONS) {
  const rendered = await renderInChromium(
    3.1,
    `
    eng.setRegionTheme(payload.region);
    eng.playPark(3, 0.08);
    for (let i = 0; i < 8; i++) {
      eng.playUnitBoardPop(i, 2 + (i % 3), 0.34 + i * 0.085);
    }
    eng.playDepart('coach', 3, 1.24);
    eng.playWin(2.05);
    `,
    { region },
  );

  const metrics = analyzeStereoPcm(rendered.left, rendered.right, SAMPLE_RATE);
  metrics.truePeakRaw = Number(rendered.truePeak.toFixed(4));
  metrics.truePeakDbfs = Number((20 * Math.log10(Math.max(1e-6, rendered.truePeak))).toFixed(2));
  regionMetrics[region] = metrics;

  fs.writeFileSync(
    path.join(OUT_DIR, `region_${region}.wav`),
    encodeWavStereo16(rendered.left, rendered.right, SAMPLE_RATE),
  );
  allRegionsChunksL.push(rendered.left);
  allRegionsChunksR.push(rendered.right);
}

// Concatenate all 6 regions into one easy-to-audition reel
const totalAllLen = allRegionsChunksL.reduce((a, b) => a + b.length, 0);
const reelL = new Float32Array(totalAllLen);
const reelR = new Float32Array(totalAllLen);
let cursor = 0;
for (let i = 0; i < allRegionsChunksL.length; i++) {
  reelL.set(allRegionsChunksL[i], cursor);
  reelR.set(allRegionsChunksR[i], cursor);
  cursor += allRegionsChunksL[i].length;
}
fs.writeFileSync(
  path.join(OUT_DIR, 'all_regions_showcase.wav'),
  encodeWavStereo16(reelL, reelR, SAMPLE_RATE),
);

// 3. Heavy 3-bus polyphonic boarding + simultaneous departures stress test
const polyStress = await renderInChromium(
  2.2,
  `
  eng.setRegionTheme('south_asia');
  for (let i = 0; i < 10; i++) {
    eng.playUnitBoardPop(i, 1, 0.06 + i * 0.075);
    eng.playUnitBoardPop(i + 2, 3, 0.08 + i * 0.075);
    eng.playUnitBoardPop(i + 4, 5, 0.10 + i * 0.075);
  }
  eng.playDepart('coach', 1, 0.92);
  eng.playDepart('bus', 3, 1.02);
  eng.playDepart('limo', 5, 1.12);
  `,
  {},
);
const polyMetrics = analyzeStereoPcm(polyStress.left, polyStress.right, SAMPLE_RATE);
polyMetrics.truePeakRaw = Number(polyStress.truePeak.toFixed(4));
polyMetrics.truePeakDbfs = Number((20 * Math.log10(Math.max(1e-6, polyStress.truePeak))).toFixed(2));
fs.writeFileSync(
  path.join(OUT_DIR, 'polyphonic_stress.wav'),
  encodeWavStereo16(polyStress.left, polyStress.right, SAMPLE_RATE),
);

// 4. Complete Mechanics SFX showcase
const sfxShowcase = await renderInChromium(
  7.2,
  `
  eng.setRegionTheme('east_asia');
  eng.playDispatch('car', 0.10);
  eng.playDispatch('coach', 0.42);
  eng.playDispatch('limo', 0.80);
  eng.playDispatch('ambulance', 1.18);
  eng.playBlocked('obstacle', 1.56);
  eng.playBlocked('frozen', 1.90);
  eng.playBlocked('insufficient_bays', 2.22);
  eng.playBoulderCrack(2, 2, 2.58);
  eng.playBoulderShatter(2, 2.92);
  eng.playIceThaw(false, 3.32);
  eng.playIceThaw(true, 3.60);
  eng.playAmbulanceTick(3, 4.02);
  eng.playAmbulanceTick(2, 4.28);
  eng.playAmbulanceTick(1, 4.54);
  eng.playGateOpen(4.92);
  eng.playGarageSpawn(5.38);
  eng.playGarageVanish(5.68);
  eng.playMysteryReveal(6.02);
  eng.playHint(true, 6.32);
  eng.playLose('bays_full', 6.65);
  `,
  {},
);
const sfxMetrics = analyzeStereoPcm(sfxShowcase.left, sfxShowcase.right, SAMPLE_RATE);
sfxMetrics.truePeakRaw = Number(sfxShowcase.truePeak.toFixed(4));
sfxMetrics.truePeakDbfs = Number((20 * Math.log10(Math.max(1e-6, sfxShowcase.truePeak))).toFixed(2));
fs.writeFileSync(
  path.join(OUT_DIR, 'mechanics_sfx_showcase.wav'),
  encodeWavStereo16(sfxShowcase.left, sfxShowcase.right, SAMPLE_RATE),
);

// Assertions
function assert(cond, msg) {
  if (!cond) throw new Error(`AUDIO AUDIT FAILED: ${msg}`);
}

const rmsValues = Object.values(regionMetrics).map((m) => m.activeRmsDbfs);
const rmsSpreadDb = Number((Math.max(...rmsValues) - Math.min(...rmsValues)).toFixed(2));

for (const region of REGIONS) {
  const pr = pitchReport[region];
  assert(
    Math.abs(pr.step0ErrorCents) <= 35 && Math.abs(pr.step4ErrorCents) <= 35,
    `Pitch drift in ${region}: step0=${pr.step0ErrorCents}c step4=${pr.step4ErrorCents}c`,
  );
  const m = regionMetrics[region];
  assert(m.truePeakRaw < 0.99, `Clipping in ${region}: peak=${m.truePeakRaw}`);
  assert(m.dcOffset < 0.002, `DC offset too high in ${region}: ${m.dcOffset}`);
  assert(m.harshnessPct < 10.0, `Harshness (>6kHz) too high in ${region}: ${m.harshnessPct}%`);
  assert(m.stereoCorr < 0.995, `Expected stereo width in ${region}, corr=${m.stereoCorr}`);
}

assert(rmsSpreadDb <= 3.0, `Cross-region loudness spread too wide: ${rmsSpreadDb} dB`);
assert(polyMetrics.truePeakRaw < 0.99, `Polyphonic stress clipped: peak=${polyMetrics.truePeakRaw}`);
assert(sfxMetrics.truePeakRaw < 0.99, `SFX showcase clipped: peak=${sfxMetrics.truePeakRaw}`);
assert(errors.length === 0, `Console/page errors: ${errors.join(' | ')}`);

console.log(
  JSON.stringify(
    {
      ok: true,
      outDir: OUT_DIR,
      rmsSpreadDb,
      pitchReport,
      regionMetrics,
      polyMetrics,
      sfxMetrics,
      errors: errors.length,
    },
    null,
    2,
  ),
);

await browser.close();
server.close();
