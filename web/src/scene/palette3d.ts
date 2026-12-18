import * as THREE from 'three';
import type { ColorId, Direction } from '../engine/types';

export interface CandyColorSpec {
  label: string;
  hex: string;
  num: number;
  pillText: string;
}

/**
 * Vibrant hyper-casual low-poly candy palette for There's Traffic Everywhere.
 */
export const CANDY_PALETTE: Record<ColorId, CandyColorSpec> = {
  red: {
    label: 'Red',
    hex: '#d45050',
    num: 0xd45050,
    pillText: '#ffffff',
  },
  blue: {
    label: 'Blue',
    hex: '#3d79c4',
    num: 0x3d79c4,
    pillText: '#ffffff',
  },
  cyan: {
    label: 'Cyan',
    hex: '#3fb2c9',
    num: 0x3fb2c9,
    pillText: '#ffffff',
  },
  yellow: {
    label: 'Yellow',
    hex: '#e2be42',
    num: 0xe2be42,
    pillText: '#3a2408',
  },
  green: {
    label: 'Green',
    hex: '#5cb852',
    num: 0x5cb852,
    pillText: '#ffffff',
  },
  purple: {
    label: 'Purple',
    hex: '#7c48b0',
    num: 0x7c48b0,
    pillText: '#ffffff',
  },
  orange: {
    label: 'Orange',
    hex: '#d9823b',
    num: 0xd9823b,
    pillText: '#ffffff',
  },
  pink: {
    label: 'Pink',
    hex: '#d160a6',
    num: 0xd160a6,
    pillText: '#ffffff',
  },
  teal: {
    label: 'Teal',
    hex: '#2c7d73',
    num: 0x2c7d73,
    pillText: '#ffffff',
  },
  brown: {
    label: 'Brown',
    hex: '#8c5e3c',
    num: 0x8c5e3c,
    pillText: '#ffffff',
  },
  navy: {
    label: 'Navy',
    hex: '#2e4470',
    num: 0x2e4470,
    pillText: '#ffffff',
  },
  lavender: {
    label: 'Lavender',
    hex: '#b39ddb',
    num: 0xb39ddb,
    pillText: '#2c1f4a',
  },
  vip: {
    label: 'VIP',
    hex: '#222733',
    num: 0x222733,
    pillText: '#e6c86e',
  },
  medic: {
    label: 'Medic',
    hex: '#f1f4f8',
    num: 0xf1f4f8,
    pillText: '#b84242',
  },
};

const textureCache = new Map<string, THREE.CanvasTexture>();

function getOrCreateTexture(
  key: string,
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture {
  const existing = textureCache.get(key);
  if (existing) return existing;

  const scale = width <= 256 && height <= 256 ? 2 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (scale !== 1) ctx.scale(scale, scale);
    draw(ctx, width, height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

/**
 * Crisp cool silver-gray tiled plaza floor texture.
 */
/**
 * Beveled ceramic plaza floor tiles (soft top-left catchlight + crisp grout).
 */
export function getPlazaTileTexture(): THREE.CanvasTexture {
  const tex = getOrCreateTexture('plaza-tiles-v5', 128, 128, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#dde6f2');
    grad.addColorStop(1, '#cfd9e8');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle top-left bevel catchlight inside each ceramic square
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(4, h - 5);
    ctx.lineTo(4, 4);
    ctx.lineTo(w - 5, 4);
    ctx.stroke();

    // Soft cool recessed grout border
    ctx.strokeStyle = '#b4c2d7';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(62 * 4, 31 * 2);
  return tex;
}

/**
 * Lush spring meadow grass plaza texture.
 */
export function getMeadowGrassTexture(): THREE.CanvasTexture {
  const tex = getOrCreateTexture('plaza-meadow-v1', 128, 128, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#8bb868');
    grad.addColorStop(1, '#78a457');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle soft lawn checkerboard & grass speckles
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(0, 0, w / 2, h / 2);
    ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
    ctx.fillStyle = 'rgba(34, 110, 18, 0.10)';
    for (let i = 0; i < 32; i++) {
      const x = (i * 37) % w;
      const y = (i * 61) % h;
      ctx.fillRect(x, y, 4, 8);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(34 * 4, 18 * 2);
  return tex;
}

/**
 * Warm sunset sandstone plaza tile texture for Master Tier chapters (Levels 41-55).
 */
export function getSunsetPlazaTexture(): THREE.CanvasTexture {
  const tex = getOrCreateTexture('plaza-sunset-v1', 128, 128, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#f4d9be');
    grad.addColorStop(1, '#e8c29e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 248, 238, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(4, h - 5);
    ctx.lineTo(4, 4);
    ctx.lineTo(w - 5, 4);
    ctx.stroke();

    ctx.strokeStyle = '#d4a67e';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(58 * 4, 30 * 2);
  return tex;
}

/**
 * Bold emergency red/white countdown badge floating above ambulances.
 */
export function getAmbulanceCountdownTexture(remainingTurns: number): THREE.CanvasTexture {
  const urgent = remainingTurns <= 3;
  return getOrCreateTexture(`amb-cd-v2-${remainingTurns}`, 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = urgent ? '#c44545' : '#d45050';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    if (remainingTurns === 0) {
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#7f1d1d';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 56, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 60px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(127, 29, 29, 0.72)';
    ctx.strokeText(String(remainingTurns), w / 2, h / 2 + 4);
    ctx.fillText(String(remainingTurns), w / 2, h / 2 + 4);
  });
}

/**
 * Crisp icy cyan frost badge showing remaining departures needed to thaw a frozen vehicle.
 */
export function getIceCountTexture(remaining: number): THREE.CanvasTexture {
  return getOrCreateTexture(`ice-cd-v2-${remaining}`, 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 14, 18, w - 28, h - 36, 26);
    ctx.fillStyle = 'rgba(52, 132, 178, 0.96)';
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 52px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(12, 74, 110, 0.8)';
    ctx.strokeText(`❄${remaining}`, w / 2, h / 2 + 3);
    ctx.fillText(`❄${remaining}`, w / 2, h / 2 + 3);
  });
}

/**
 * Compact high-contrast '?' badge for Mystery vehicles, paired alongside a directional arrow.
 */
export function getMysteryBadgeTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('mystery-badge-v1', 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 66px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', w / 2, h / 2 + 4);
  });
}

/**
 * Wooden/orange signpost badge on striped feeder boom gates showing remaining passengers to unlock.
 */
export function getBoomGateSignTexture(remainingToOpen: number): THREE.CanvasTexture {
  return getOrCreateTexture(`boom-sign-${remainingToOpen}`, 160, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 8, 10, w - 16, h - 20, 18);
    ctx.fillStyle = '#b45309';
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#fde68a';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 46px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(remainingToOpen), w / 2, h / 2 + 2);
  });
}

/**
 * Red & white diagonal striped crossing barrier texture for Feeder Boom Gates.
 */
export function getBoomStripeTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('boom-stripes-v1', 256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ef4444';
    for (let x = -64; x < w + 64; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 24, 0);
      ctx.lineTo(x + 48, h);
      ctx.lineTo(x + 24, h);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/**
 * Rich textured slate boarding apron tarmac with subtle asphalt micro-grain & soft studio gradient.
 */
export function getApronTarmacTexture(): THREE.CanvasTexture {
  const tex = getOrCreateTexture('apron-tarmac-v1', 256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#747a93');
    grad.addColorStop(0.45, '#8288a2');
    grad.addColorStop(1, '#6f758e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Deterministic fine tarmac grain (no random flicker across sessions)
    let seed = 1337;
    for (let i = 0; i < 3600; i++) {
      seed = (seed * 16807) % 2147483647;
      const x = (seed % w);
      seed = (seed * 16807) % 2147483647;
      const y = (seed % h);
      const bright = (seed & 1) === 0;
      ctx.fillStyle = bright ? 'rgba(255, 255, 255, 0.045)' : 'rgba(15, 23, 42, 0.055)';
      ctx.fillRect(x, y, 2, 2);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.32, 0.32);
  return tex;
}

/**
 * Smooth studio-lit cool periwinkle concrete gradient for the parking lot tarmac.
 */
export function getLotTarmacTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('lot-tarmac-v1', 512, 512, (ctx, w, h) => {
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.44, 30, w * 0.5, h * 0.5, w * 0.62);
    grad.addColorStop(0, '#d5dff0');
    grad.addColorStop(0.65, '#cad6e8');
    grad.addColorStop(1, '#bac8de');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

/**
 * Soft directional fade texture for wall-to-floor ambient occlusion ribbons.
 */
export function getWallAOTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('wall-ao-v1', 64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(28, 38, 60, 0.0)');
    grad.addColorStop(0.5, 'rgba(28, 38, 60, 0.34)');
    grad.addColorStop(1, 'rgba(28, 38, 60, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

/**
 * Crisp flat white roof arrow (points +Y on canvas = forward -Z on vehicle).
 */
export function getRoofArrowTexture(isMystery = false): THREE.CanvasTexture {
  const key = `roof-${isMystery ? 'mystery' : 'arrow'}-plain`;
  return getOrCreateTexture(key, 128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    if (isMystery) {
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 154px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', w / 2, h / 2 + 8);
      return;
    }

    drawRoofArrowPath(ctx, w, h);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  });
}

/**
 * Crisp roof decal for spin (bidirectional) vehicles:
 * - Front half (-Z): bold white directional arrow showing the vehicle's CURRENT exit direction.
 * - Rear half (+Z): high-contrast dark circular badge with a bold clockwise ↻ spin icon
 *   indicating the vehicle rotates 180° every time any vehicle parks in a bay.
 */
export function getBidirectionalArrowTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('roof-arrow-spin-v3', 128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    // 1. Forward directional arrow (front half: points toward -Z / top of canvas)
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.05);
    ctx.lineTo(w * 0.87, h * 0.30);
    ctx.lineTo(w * 0.65, h * 0.30);
    ctx.lineTo(w * 0.65, h * 0.48);
    ctx.lineTo(w * 0.35, h * 0.48);
    ctx.lineTo(w * 0.35, h * 0.30);
    ctx.lineTo(w * 0.13, h * 0.30);
    ctx.closePath();

    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // 2. High-contrast circular ↻ spin icon badge (rear half)
    const cx = w * 0.5;
    const cy = h * 0.74;
    const badgeR = w * 0.36;

    ctx.beginPath();
    ctx.arc(cx, cy, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Clockwise ↻ 275° arc inside the badge
    const r = badgeR * 0.58;
    const startA = -Math.PI * 0.65;
    const endA = Math.PI * 0.88;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA, false);
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#fde047';
    ctx.stroke();

    // Arrowhead at the clockwise end of the arc (endA)
    const tipX = cx + Math.cos(endA) * r;
    const tipY = cy + Math.sin(endA) * r;
    const tangent = endA + Math.PI / 2;
    const headLen = 15;
    ctx.beginPath();
    ctx.moveTo(tipX + Math.cos(tangent) * 5, tipY + Math.sin(tangent) * 5);
    ctx.lineTo(
      tipX - Math.cos(tangent - 0.65) * headLen,
      tipY - Math.sin(tangent - 0.65) * headLen,
    );
    ctx.lineTo(
      tipX - Math.cos(tangent + 0.65) * headLen,
      tipY - Math.sin(tangent + 0.65) * headLen,
    );
    ctx.closePath();
    ctx.fillStyle = '#fde047';
    ctx.fill();
  });
}

/**
 * Metallic dark-slate underground lift deck plate with subtle hazard border stripes.
 */
export function getLiftPadTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('lift-pad-plate-v1', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, w, h);

    // Subtle metallic deck slats
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    for (let y = 24; y < h - 24; y += 22) {
      ctx.fillRect(18, y, w - 36, 4);
    }

    // Diagonal amber hazard border along all 4 edges
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(18, 18, w - 36, h - 36);
    ctx.clip('evenodd');
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d4a442';
    for (let x = -h; x < w + h; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 14, 0);
      ctx.lineTo(x + 14 - h, h);
      ctx.lineTo(x - h, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Subtle upward chevron watermark in center
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.24)';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const cy of [h * 0.44, h * 0.62]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.34, cy + 16);
      ctx.lineTo(w * 0.5, cy - 12);
      ctx.lineTo(w * 0.66, cy + 16);
      ctx.stroke();
    }
  });
}

/**
 * Warm terracotta-orange badge showing remaining departures needed to release a clamp blocker.
 */
export function getClampCountTexture(count: number): THREE.CanvasTexture {
  return getOrCreateTexture(`clamp-count-v1-${count}`, 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#d46a3a';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 9;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 58px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(67, 20, 7, 0.65)';
    ctx.strokeText(String(count), w / 2, h / 2 + 3);
    ctx.fillText(String(count), w / 2, h / 2 + 3);
  });
}

/**
 * Bold crimson ambulance roof arrow (#dc2626) with crisp white border & soft dark halo
 * so it pops unmistakably on pearl-white ambulance roofs.
 */
export function getAmbulanceRoofArrowTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('roof-arrow-ambulance-v1', 128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    drawRoofArrowPath(ctx, w, h);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 18;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.30)';
    ctx.stroke();
    ctx.lineWidth = 12;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#c44545';
    ctx.fill();
  });
}

function drawRoofArrowPath(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.10);
  ctx.lineTo(w * 0.86, h * 0.45);
  ctx.lineTo(w * 0.65, h * 0.45);
  ctx.lineTo(w * 0.65, h * 0.88);
  ctx.lineTo(w * 0.35, h * 0.88);
  ctx.lineTo(w * 0.35, h * 0.45);
  ctx.lineTo(w * 0.14, h * 0.45);
  ctx.closePath();
}

/**
 * Tunnel garage crisp white directional roof arrow with clean dark outline.
 */
export function getTunnelArrowTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('tunnel-arrow-v2', 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.14);
    ctx.lineTo(w * 0.86, h * 0.52);
    ctx.lineTo(w * 0.65, h * 0.52);
    ctx.lineTo(w * 0.65, h * 0.86);
    ctx.lineTo(w * 0.35, h * 0.86);
    ctx.lineTo(w * 0.35, h * 0.52);
    ctx.lineTo(w * 0.14, h * 0.52);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.52)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  });
}

/**
 * Orange rounded square count badge for tunnel garages.
 */
export function getGarageCountTexture(count: number): THREE.CanvasTexture {
  return getOrCreateTexture(`garage-count-${count}`, 96, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 8, 8, w - 16, h - 16, 18);
    ctx.fillStyle = count > 0 ? '#c97e3e' : '#64748b';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 48px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), w / 2, h / 2 + 2);
  });
}

/**
 * Golden VIP stall pad texture (vertical "VIP" text + crisp white border).
 */
export function getVipBayTexture(activeGlow: boolean): THREE.CanvasTexture {
  return getOrCreateTexture(`vip-bay-${activeGlow ? 'glow' : 'std'}`, 160, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 10, 10, w - 20, h - 20, 26);
    ctx.fillStyle = activeGlow ? '#dfc056' : '#bfa03d';
    ctx.fill();
    ctx.lineWidth = activeGlow ? 10 : 7;
    ctx.strokeStyle = activeGlow ? '#ffffff' : 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = activeGlow ? '#713f12' : '#fef9c3';
    ctx.font = '900 56px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VIP', 0, 2);
    ctx.restore();
  });
}

/**
 * Locked boarding stall texture with dashed slate border + glossy green '+' emblem.
 * Tapping a locked '+' bay unlocks it freely, tracked for the Level Complete Bay Grade (A+/A/B/C).
 */
export function getLockedBayTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('locked-bay-v1', 160, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRectPath(ctx, 12, 12, w - 24, h - 24, 28);
    ctx.fillStyle = 'rgba(72, 82, 108, 0.72)';
    ctx.fill();

    ctx.save();
    roundRectPath(ctx, 12, 12, w - 24, h - 24, 28);
    ctx.setLineDash([16, 12]);
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.58)';
    ctx.stroke();
    ctx.restore();

    // Chunky glossy green '+' emblem
    const cx = w / 2;
    const cy = h / 2;
    const arm = 24;
    const thick = 14;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(cx - thick / 2, cy - arm, thick, arm * 2, 6);
    ctx.roundRect(cx - arm, cy - thick / 2, arm * 2, thick, 6);
    ctx.fillStyle = '#38e624';
    ctx.strokeStyle = '#14532d';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  });
}

/**
 * Standard unlocked boarding stall texture with recessed inner drop shadow + soft beveled rim.
 */
export function getStandardBayTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('std-bay-v3', 160, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    roundRectPath(ctx, 10, 10, w - 20, h - 20, 28);
    const grad = ctx.createLinearGradient(0, 10, 0, h - 10);
    grad.addColorStop(0, '#5a637c');
    grad.addColorStop(0.28, '#66708a');
    grad.addColorStop(1, '#707a95');
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle recessed top inner shadow inside the bay slot
    ctx.clip();
    const innerShadow = ctx.createLinearGradient(0, 10, 0, 56);
    innerShadow.addColorStop(0, 'rgba(20, 28, 46, 0.32)');
    innerShadow.addColorStop(1, 'rgba(20, 28, 46, 0.0)');
    ctx.fillStyle = innerShadow;
    ctx.fillRect(10, 10, w - 20, 48);
    ctx.restore();

    roundRectPath(ctx, 10, 10, w - 20, h - 20, 28);
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = 'rgba(228, 236, 250, 0.78)';
    ctx.stroke();
  });
}

/**
 * Glossy 3D candy-colored remaining-seats pill displayed directly underneath a parked vehicle.
 */
export function getSeatPillTexture(color: ColorId, remaining: number): THREE.CanvasTexture {
  return getOrCreateTexture(`seat-pill-v2-${color}-${remaining}`, 176, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Soft bottom shadow under pill
    roundRectPath(ctx, 10, 14, w - 20, h - 20, 28);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.fill();

    // Main candy pill body
    ctx.save();
    roundRectPath(ctx, 10, 8, w - 20, h - 22, 26);
    ctx.fillStyle = CANDY_PALETTE[color].hex;
    ctx.fill();
    ctx.clip();

    // Glossy top highlight band
    const gloss = ctx.createLinearGradient(0, 8, 0, h * 0.48);
    gloss.addColorStop(0, 'rgba(255, 255, 255, 0.46)');
    gloss.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = gloss;
    ctx.fillRect(10, 8, w - 20, h * 0.42);
    ctx.restore();

    // Crisp bright border
    roundRectPath(ctx, 10, 8, w - 20, h - 22, 26);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.stroke();

    // Bold cartoon-outlined seat number
    ctx.font = '900 46px "Fredoka", "Nunito", "Arial Rounded MT Bold", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.strokeText(String(remaining), w / 2, h / 2 - 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(remaining), w / 2, h / 2 - 1);
  });
}

/**
 * Soft blurred dark oval contact shadow for vehicles and garages.
 */
export function getContactShadowTexture(): THREE.CanvasTexture {
  return getOrCreateTexture('contact-shadow', 128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, w / 2 - 4);
    grad.addColorStop(0, 'rgba(30, 41, 59, 0.36)');
    grad.addColorStop(0.65, 'rgba(30, 41, 59, 0.2)');
    grad.addColorStop(1, 'rgba(30, 41, 59, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
}

export function directionToYaw(dir: Direction): number {
  switch (dir) {
    case 'N':
      return 0;
    case 'W':
      return Math.PI / 2;
    case 'S':
      return Math.PI;
    case 'E':
      return -Math.PI / 2;
  }
}

/**
 * Converts a Rust FreeformPose `angleDeg` (0=East +X, 90=South +Z, 180=West -X, 270=North -Z)
 * into Three.js Y-rotation where local vehicle forward is `-Z`.
 */
export function angleDegToYaw(angleDeg: number): number {
  return -Math.PI / 2 - (angleDeg * Math.PI) / 180;
}

/**
 * Transforms a world-space offset `(dx, dz)` into local vehicle/pin coordinates
 * by inverting Three.js Y-rotation (`world = (x cos + z sin, -x sin + z cos)`).
 */
export function worldOffsetToLocalXZ(
  dx: number,
  dz: number,
  yaw: number,
): { localX: number; localZ: number } {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return {
    localX: dx * cos - dz * sin,
    localZ: dx * sin + dz * cos,
  };
}

export function vehicleForwardXZ(
  dir: Direction,
  pose?: { angleDeg: number },
): { dx: number; dz: number } {
  if (pose) {
    const rad = (pose.angleDeg * Math.PI) / 180;
    return { dx: Math.cos(rad), dz: Math.sin(rad) };
  }
  switch (dir) {
    case 'E':
      return { dx: 1, dz: 0 };
    case 'W':
      return { dx: -1, dz: 0 };
    case 'S':
      return { dx: 0, dz: 1 };
    case 'N':
      return { dx: 0, dz: -1 };
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
