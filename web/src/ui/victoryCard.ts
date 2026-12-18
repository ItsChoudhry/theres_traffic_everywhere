import type { Difficulty } from '../engine/types';
import type { BayGrade } from '../persistence/types';
import { REGION_DEFINITIONS, type RegionThemeId } from '../scene/RegionRegistry';
import { formatDuration } from './OutcomeModal';

export interface VictoryCardInput {
  isDaily: boolean;
  dailyDateKey?: string | null;
  dailyDateLabel?: string | null;
  dailyRank?: number | null;
  dailyTotalFinishers?: number | null;
  levelOrder: number;
  levelTitle: string;
  difficulty: Difficulty;
  regionId: RegionThemeId;
  grade: BayGrade;
  gradeLabel: string;
  moves: number | null;
  elapsedSeconds: number | null;
  totalPassengers?: number | null;
  pureClear?: boolean;
  playerName?: string | null;
}

export type ShareCardResult = 'shared' | 'downloaded' | 'cancelled';

interface CardTheme {
  bgTop: string;
  bgMid: string;
  bgBot: string;
  accent: string;
  pillBg: string;
  pillText: string;
}

const REGION_CARD_THEMES: Record<RegionThemeId, CardTheme> = {
  east_asia: {
    bgTop: '#1e1b4b',
    bgMid: '#312e81',
    bgBot: '#4c1d95',
    accent: '#f472b6',
    pillBg: 'rgba(244, 114, 182, 0.22)',
    pillText: '#fbcfe8',
  },
  south_asia: {
    bgTop: '#134e4a',
    bgMid: '#0f766e',
    bgBot: '#1e3a5f',
    accent: '#fbbf24',
    pillBg: 'rgba(251, 191, 36, 0.22)',
    pillText: '#fef3c7',
  },
  middle_east: {
    bgTop: '#451a03',
    bgMid: '#92400e',
    bgBot: '#1e293b',
    accent: '#f59e0b',
    pillBg: 'rgba(245, 158, 11, 0.24)',
    pillText: '#fef3c7',
  },
  africa: {
    bgTop: '#431407',
    bgMid: '#9a3412',
    bgBot: '#1c1917',
    accent: '#fb923c',
    pillBg: 'rgba(251, 146, 60, 0.24)',
    pillText: '#ffedd5',
  },
  latin_america: {
    bgTop: '#064e3b',
    bgMid: '#047857',
    bgBot: '#1e3a5f',
    accent: '#34d399',
    pillBg: 'rgba(52, 211, 153, 0.22)',
    pillText: '#d1fae5',
  },
  america: {
    bgTop: '#0f172a',
    bgMid: '#1e3a8a',
    bgBot: '#1e293b',
    accent: '#38bdf8',
    pillBg: 'rgba(56, 189, 248, 0.22)',
    pillText: '#e0f2fe',
  },
};

const DAILY_CARD_THEME: CardTheme = {
  bgTop: '#1e1b4b',
  bgMid: '#3b2478',
  bgBot: '#0f172a',
  accent: '#fbbf24',
  pillBg: 'rgba(251, 191, 36, 0.24)',
  pillText: '#fef08a',
};

const GRADE_STYLE: Record<
  BayGrade,
  { ringTop: string; ringBot: string; glow: string; starCount: number }
> = {
  'A+': { ringTop: '#fde047', ringBot: '#d97706', glow: 'rgba(251, 191, 36, 0.45)', starCount: 3 },
  A: { ringTop: '#6ee7b7', ringBot: '#059669', glow: 'rgba(16, 185, 129, 0.4)', starCount: 2 },
  B: { ringTop: '#7dd3fc', ringBot: '#0284c7', glow: 'rgba(14, 165, 233, 0.38)', starCount: 1 },
  C: { ringTop: '#cbd5e1', ringBot: '#64748b', glow: 'rgba(148, 163, 184, 0.32)', starCount: 0 },
};

export function buildVictoryCardFilename(input: VictoryCardInput): string {
  if (input.isDaily && input.dailyDateKey) {
    return `traffic-everywhere-daily-${input.dailyDateKey}.png`;
  }
  return `traffic-everywhere-level-${input.levelOrder}.png`;
}

export function formatOrdinalRank(rank: number): string {
  if (rank === 1) return '#1 FIRST TO CLEAR';
  const mod100 = rank % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? 'TH'
      : rank % 10 === 1
        ? 'ST'
        : rank % 10 === 2
          ? 'ND'
          : rank % 10 === 3
            ? 'RD'
            : 'TH';
  return `#${rank} · ${rank}${suffix} FINISHER`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  filled: boolean,
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  if (filled) {
    ctx.fillStyle = '#fbbf24';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#92400e';
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.stroke();
  }
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
  font: string,
  padX = 34,
  height = 56,
): void {
  ctx.font = font;
  const width = Math.max(160, ctx.measureText(text).width + padX * 2);
  drawRoundedRect(ctx, cx - width / 2, y, width, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, y + height / 2 + 1);
}

/**
 * Renders a crisp, image-only 1080x1350 (4:5) victory card onto an HTMLCanvasElement.
 * Deliberately contains NO URLs or invite links so it can be shared cleanly on WhatsApp,
 * Snapchat, or Stories.
 */
export function renderVictoryCardCanvas(input: VictoryCardInput): HTMLCanvasElement {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for victory card');
  }

  const theme = input.isDaily ? DAILY_CARD_THEME : (REGION_CARD_THEMES[input.regionId] ?? REGION_CARD_THEMES.america);
  const gradeStyle = GRADE_STYLE[input.grade];
  const regionName = REGION_DEFINITIONS[input.regionId]?.name ?? 'World Tour';

  // 1. Rich vertical gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.25, H);
  bgGrad.addColorStop(0, theme.bgTop);
  bgGrad.addColorStop(0.55, theme.bgMid);
  bgGrad.addColorStop(1, theme.bgBot);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. Subtle stylized looped-road watermark behind the card
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.lineWidth = 64;
  drawRoundedRect(ctx, -120, 120, W + 240, 440, 220);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 6;
  ctx.setLineDash([28, 24]);
  drawRoundedRect(ctx, -120, 120, W + 240, 440, 220);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Soft accent radial glow behind centerpiece seal
  const radial = ctx.createRadialGradient(W / 2, 610, 40, W / 2, 610, 420);
  radial.addColorStop(0, gradeStyle.glow);
  radial.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 160, W, 900);

  // 3. Frosted main card frame
  const cardX = 64;
  const cardY = 64;
  const cardW = W - 128;
  const cardH = H - 128;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.36)';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
  ctx.fill();
  ctx.restore();

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();

  const fontStack = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  // 4. Header pill
  const diffLabel =
    input.levelOrder >= 301
      ? 'ENDLESS'
      : input.difficulty === 'expert'
        ? 'SUPER HARD'
        : input.difficulty.toUpperCase();
  const topPillText = input.isDaily
    ? `DAILY CHALLENGE · ${(input.dailyDateLabel ?? input.dailyDateKey ?? '').toUpperCase()}`
    : `LEVEL ${input.levelOrder} · ${diffLabel}`;
  drawPill(ctx, W / 2, 134, topPillText, theme.pillBg, theme.pillText, `800 28px ${fontStack}`, 38, 60);

  // 5. Title + subtitle
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  const titleText = input.isDaily ? 'Daily Challenge Cleared!' : input.levelTitle;
  let titleSize = 62;
  ctx.font = `900 ${titleSize}px ${fontStack}`;
  while (titleSize > 38 && ctx.measureText(titleText).width > cardW - 96) {
    titleSize -= 4;
    ctx.font = `900 ${titleSize}px ${fontStack}`;
  }
  ctx.fillText(titleText, W / 2, 254);

  const subParts: string[] = [];
  if (input.isDaily) {
    subParts.push('1-TRY GLOBAL PUZZLE');
  } else {
    subParts.push(regionName.toUpperCase());
  }
  if (input.playerName && input.playerName.trim().length > 0) {
    subParts.push(input.playerName.trim().toUpperCase());
  }
  ctx.font = `700 26px ${fontStack}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
  ctx.fillText(subParts.join('  ·  '), W / 2, 322);

  // Optional Daily Rank ribbon (e.g. "#1 FIRST TO CLEAR")
  if (input.isDaily && input.dailyRank && input.dailyRank > 0) {
    const rankText =
      input.dailyTotalFinishers && input.dailyTotalFinishers > 1
        ? `${formatOrdinalRank(input.dailyRank)} OF ${input.dailyTotalFinishers}`
        : formatOrdinalRank(input.dailyRank);
    drawPill(
      ctx,
      W / 2,
      364,
      rankText,
      input.dailyRank === 1 ? 'rgba(250, 204, 21, 0.28)' : 'rgba(255, 255, 255, 0.14)',
      input.dailyRank === 1 ? '#fde047' : '#f8fafc',
      `800 25px ${fontStack}`,
      32,
      50,
    );
  }

  // 6. Centerpiece Grade Medallion
  const sealY = 588;
  const sealR = 148;
  ctx.save();
  ctx.shadowColor = gradeStyle.glow;
  ctx.shadowBlur = 46;
  const ringGrad = ctx.createLinearGradient(W / 2, sealY - sealR, W / 2, sealY + sealR);
  ringGrad.addColorStop(0, gradeStyle.ringTop);
  ringGrad.addColorStop(1, gradeStyle.ringBot);
  ctx.beginPath();
  ctx.arc(W / 2, sealY, sealR, 0, Math.PI * 2);
  ctx.fillStyle = ringGrad;
  ctx.fill();
  ctx.restore();

  // Inner seal face
  ctx.beginPath();
  ctx.arc(W / 2, sealY, sealR - 14, 0, Math.PI * 2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(W / 2, sealY, sealR - 22, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.stroke();

  // Grade letter
  ctx.font = `900 132px ${fontStack}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(input.grade, W / 2, sealY + 6);

  // 3 Vector Stars beneath the seal
  const starY = 796;
  const starSpacing = 74;
  for (let i = 0; i < 3; i++) {
    const sx = W / 2 + (i - 1) * starSpacing;
    drawStar(ctx, sx, starY, 30, 13, i < gradeStyle.starCount);
  }

  // Bay grade label + optional NO BOOSTERS pill
  const labelText = input.pureClear
    ? `${input.gradeLabel.toUpperCase()}  ·  NO BOOSTERS`
    : input.gradeLabel.toUpperCase();
  ctx.font = `800 28px ${fontStack}`;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillText(labelText, W / 2, 864);

  // 7. Stat tiles (TIME, MOVES, RIDERS or GRADE)
  const statItems: Array<{ label: string; value: string }> = [
    {
      label: 'TIME',
      value: input.elapsedSeconds != null ? formatDuration(input.elapsedSeconds) : '—',
    },
    {
      label: 'MOVES',
      value: input.moves != null ? String(input.moves) : '—',
    },
  ];
  if (input.totalPassengers != null && input.totalPassengers > 0) {
    statItems.push({
      label: 'RIDERS',
      value: input.totalPassengers.toLocaleString('en-US'),
    });
  } else {
    statItems.push({
      label: 'GRADE',
      value: input.grade,
    });
  }

  const rowX = cardX + 54;
  const rowW = cardW - 108;
  const gap = 24;
  const boxW = (rowW - gap * (statItems.length - 1)) / statItems.length;
  const boxY = 934;
  const boxH = 186;

  statItems.forEach((item, idx) => {
    const bx = rowX + idx * (boxW + gap);
    drawRoundedRect(ctx, bx, boxY, boxW, boxH, 28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 58px ${fontStack}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(item.value, bx + boxW / 2, boxY + 76);

    ctx.font = `800 24px ${fontStack}`;
    ctx.fillStyle = 'rgba(203, 213, 225, 0.78)';
    ctx.fillText(item.label, bx + boxW / 2, boxY + 138);
  });

  // 8. Clean footer wordmark (NO URL, NO invite link)
  ctx.font = `800 24px ${fontStack}`;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.52)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText("THERE'S TRAFFIC EVERYWHERE", W / 2, 1212);

  return canvas;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode victory card PNG'));
      },
      'image/png',
      1.0,
    );
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Shares an image-only PNG victory card via the native Web Share sheet (WhatsApp, Snapchat,
 * Instagram, iMessage, etc.), falling back to PNG download when file sharing isn't supported.
 */
export async function shareVictoryCard(input: VictoryCardInput): Promise<ShareCardResult> {
  const canvas = renderVictoryCardCanvas(input);
  const blob = await canvasToPngBlob(canvas);
  const filename = buildVictoryCardFilename(input);

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const file = new File([blob], filename, { type: 'image/png' });
    const sharePayload: ShareData = { files: [file] };
    const canShareFiles =
      typeof navigator.canShare === 'function' ? navigator.canShare(sharePayload) : false;
    if (canShareFiles) {
      try {
        await navigator.share(sharePayload);
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return 'cancelled';
        }
        // Fall through to clean PNG download if share failed for another reason
      }
    }
  }

  triggerBlobDownload(blob, filename);
  return 'downloaded';
}

export async function downloadVictoryCard(input: VictoryCardInput): Promise<void> {
  const canvas = renderVictoryCardCanvas(input);
  const blob = await canvasToPngBlob(canvas);
  triggerBlobDownload(blob, buildVictoryCardFilename(input));
}
