import { canvasPng, imageCanvas } from "./image-export";
import {
  formatNyTime,
  formatSignedPct,
  formatSignedPts,
  formatSp500Price,
  type Sp500MoveAnalysis,
  type Sp500Window,
} from "./sp500-moves";

export interface Sp500MoveCardOptions {
  analysis: Sp500MoveAnalysis;
  window: Sp500Window;
  windowLabel: string;
  sessionLabel: string;
  seedRaiseUsd: string | null;
  contributors: number;
  now?: number;
}

const FONT_SANS = '"DM Sans", system-ui, -apple-system, sans-serif';
const FONT_SERIF = '"Newsreader", Georgia, "Times New Roman", serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

const PAPER = "#f5f2e9";
const PANEL = "#faf7ef";
const INK = "#252922";
const MUTED = "#6d7168";
const GREEN = "#506746";
const RED = "#a25b4e";
const GOLD = "#9a7230";
const GOLD_SOFT = "#efe4cb";
const BORDER = "rgba(37, 41, 34, 0.14)";

/** Render an X-ready high-DPI editorial broadsheet PNG card of the S&P 500 move. */
export async function renderSp500MoveCardPng(
  opts: Sp500MoveCardOptions,
): Promise<Blob> {
  const width = 1600;
  const height = 920;
  const pad = 64;
  const { canvas, ctx } = await imageCanvas(width, height);
  const { analysis } = opts;
  const positive = analysis.netPts >= 0;
  const accent = positive ? GREEN : RED;

  // Archival paper background + editorial frame
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, width - 48, height - 48);
  ctx.strokeStyle = "rgba(154, 114, 48, 0.28)";
  ctx.lineWidth = 1;
  ctx.strokeRect(30, 30, width - 60, height - 60);

  // Top broadsheet masthead
  ctx.fillStyle = INK;
  ctx.font = `700 28px ${FONT_SANS}`;
  ctx.textBaseline = "alphabetic";
  ctx.fillText("paperclub.", pad, 88);

  // Gilded SP500 Daily Markets pill
  const pillX = pad + 162;
  const pillY = 62;
  const pillW = 248;
  const pillH = 34;
  ctx.fillStyle = GOLD_SOFT;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 999);
  ctx.fill();
  ctx.strokeStyle = "rgba(154, 114, 48, 0.42)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(pillX + 18, pillY + pillH / 2, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#5d4214";
  ctx.font = `700 13px ${FONT_SANS}`;
  ctx.fillText("DAILY MARKETS  ·  SP500", pillX + 32, pillY + 22);

  // Right masthead timestamp & window
  const nowLabel = formatNyTime(opts.now ?? Date.now(), true);
  ctx.textAlign = "right";
  ctx.fillStyle = MUTED;
  ctx.font = `600 15px ${FONT_MONO}`;
  ctx.fillText(
    `${opts.windowLabel.toUpperCase()}  ·  ${opts.sessionLabel.toUpperCase()}  ·  ${nowLabel}`,
    width - pad,
    84,
  );
  ctx.textAlign = "left";

  // Double hairline rule
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, 114);
  ctx.lineTo(width - pad, 114);
  ctx.moveTo(pad, 119);
  ctx.lineTo(width - pad, 119);
  ctx.stroke();

  // Headline + Price row
  ctx.fillStyle = INK;
  ctx.font = `italic 500 36px ${FONT_SERIF}`;
  ctx.fillText("S&P 500 Index Tape", pad, 174);

  ctx.fillStyle = MUTED;
  ctx.font = `500 15px ${FONT_SANS}`;
  ctx.fillText(
    "Live xyz:SP500 index feed powering Papertrade Daily Markets (09:30–16:00 ET)",
    pad,
    202,
  );

  // Big right-aligned price + move
  ctx.textAlign = "right";
  ctx.fillStyle = INK;
  ctx.font = `700 54px ${FONT_MONO}`;
  ctx.fillText(formatSp500Price(analysis.latestPrice), width - pad, 176);

  ctx.fillStyle = accent;
  ctx.font = `700 22px ${FONT_MONO}`;
  ctx.fillText(
    `${formatSignedPts(analysis.netPts)}  (${formatSignedPct(analysis.netPct)})`,
    width - pad,
    210,
  );
  ctx.textAlign = "left";

  // Chart canvas panel
  const chartX = pad;
  const chartY = 236;
  const chartW = width - pad * 2;
  const chartH = 432;

  ctx.fillStyle = PANEL;
  ctx.beginPath();
  ctx.roundRect(chartX, chartY, chartW, chartH, 16);
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  const innerLeft = chartX + 28;
  const innerRight = chartX + chartW - 104;
  const innerTop = chartY + 42;
  const innerBottom = chartY + chartH - 46;
  const plotW = innerRight - innerLeft;
  const plotH = innerBottom - innerTop;

  const pts = analysis.points;
  const minTime = pts[0].time;
  const maxTime = Math.max(pts[pts.length - 1].time, minTime + 1);
  const padPrice = Math.max((analysis.high.price - analysis.low.price) * 0.14, 4);
  const yMin = analysis.low.price - padPrice;
  const yMax = analysis.high.price + padPrice;
  const ySpan = Math.max(yMax - yMin, 1);

  const px = (t: number) => innerLeft + ((t - minTime) / (maxTime - minTime)) * plotW;
  const py = (v: number) => innerBottom - ((v - yMin) / ySpan) * plotH;

  // Horizontal subtle gridlines + Y labels
  ctx.font = `500 13px ${FONT_MONO}`;
  for (let i = 0; i <= 4; i++) {
    const val = yMin + (ySpan * i) / 4;
    const y = py(val);
    ctx.strokeStyle = "rgba(37, 41, 34, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(innerLeft, y);
    ctx.lineTo(innerRight, y);
    ctx.stroke();

    ctx.fillStyle = MUTED;
    ctx.textAlign = "left";
    ctx.fillText(
      val.toLocaleString("en-US", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
      innerRight + 14,
      y + 4,
    );
  }

  // Session open reference line if in view
  if (analysis.sessionOpenPrice !== null) {
    const yOpen = py(analysis.sessionOpenPrice);
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = "rgba(154, 114, 48, 0.65)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(innerLeft, yOpen);
    ctx.lineTo(innerRight, yOpen);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#5d4214";
    ctx.font = `600 12px ${FONT_MONO}`;
    ctx.fillText(
      `NY OPEN ${formatSp500Price(analysis.sessionOpenPrice)}`,
      innerLeft + 8,
      yOpen - 8,
    );
  }

  // Area fill under price curve
  const grad = ctx.createLinearGradient(0, innerTop, 0, innerBottom);
  grad.addColorStop(
    0,
    positive ? "rgba(80, 103, 70, 0.22)" : "rgba(162, 91, 78, 0.22)",
  );
  grad.addColorStop(1, "rgba(250, 247, 239, 0.0)");

  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = px(p.time);
    const y = py(p.price);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(px(pts[pts.length - 1].time), innerBottom);
  ctx.lineTo(px(pts[0].time), innerBottom);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Main curve
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = px(p.time);
    const y = py(p.price);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Highlight biggest impulse segment
  if (analysis.biggestImpulse) {
    const imp = analysis.biggestImpulse;
    ctx.beginPath();
    for (let i = imp.startIndex; i <= imp.endIndex; i++) {
      const x = px(pts[i].time);
      const y = py(pts[i].price);
      if (i === imp.startIndex) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 5;
    ctx.stroke();

    const midIdx = Math.floor((imp.startIndex + imp.endIndex) / 2);
    const midPt = pts[midIdx];
    if (midPt) {
      const mx = px(midPt.time);
      const my = py(midPt.price);
      const pillText = `${formatSignedPts(imp.deltaPts)} · ${imp.spanMinutes}m`;
      ctx.font = `700 12px ${FONT_MONO}`;
      const pillW = ctx.measureText(pillText).width + 20;
      const pillX = Math.max(innerLeft + 4, Math.min(innerRight - pillW - 4, mx - pillW / 2));
      const pillY = Math.max(innerTop + 8, my - 36);
      ctx.fillStyle = "#7b581e";
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, 24, 6);
      ctx.fill();
      ctx.fillStyle = "#faf7ef";
      ctx.fillText(pillText, pillX + 10, pillY + 16);
    }
  }

  // High & Low pins (anchored with subtle wick stems to candle close)
  const drawPin = (
    p: { time: number; price: number },
    label: string,
    color: string,
    above: boolean,
  ) => {
    const x = px(p.time);
    const y = py(p.price);
    const closePrice =
      pts.find((pt) => pt.time === p.time)?.price ?? p.price;
    const yClose = py(closePrice);

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, yClose);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = PANEL;
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const text = `${label} ${formatSp500Price(p.price)}`;
    ctx.font = `700 12px ${FONT_MONO}`;
    const textW = ctx.measureText(text).width + 18;
    const bx = Math.max(innerLeft, Math.min(innerRight - textW, x - textW / 2));
    const by = above ? Math.max(chartY + 10, y - 34) : Math.min(innerBottom + 8, y + 12);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(bx, by, textW, 22, 6);
    ctx.fill();
    ctx.fillStyle = "#faf7ef";
    ctx.fillText(text, bx + 9, by + 15);
  };

  drawPin(analysis.high, "HIGH", GREEN, true);
  drawPin(analysis.low, "LOW", RED, false);

  // Latest dot
  const last = pts[pts.length - 1];
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(px(last.time), py(last.price), 6, 0, Math.PI * 2);
  ctx.fill();

  // Bottom 4-cell telemetry strip
  const stripY = 696;
  const gap = 20;
  const cardW = (width - pad * 2 - gap * 3) / 4;
  const cardH = 118;

  const imp = analysis.biggestImpulse;
  const cards = [
    {
      kicker: "WINDOW RANGE",
      value: `${analysis.rangePts.toFixed(1)} pts`,
      sub: `${analysis.rangePct.toFixed(2)}%  ·  ${formatSp500Price(analysis.low.price)} – ${formatSp500Price(analysis.high.price)}`,
    },
    {
      kicker: "BIGGEST IMPULSE",
      value: imp ? formatSignedPts(imp.deltaPts) : "—",
      sub: imp
        ? `${formatSignedPct(imp.deltaPct)} in ${imp.spanMinutes}m · ${formatNyTime(imp.endTime)}`
        : "Collecting tape",
    },
    {
      kicker: "MAX SWINGS",
      value: `−${analysis.maxDrawdownPts.toFixed(1)} / +${analysis.maxRallyPts.toFixed(1)}`,
      sub: `DD −${analysis.maxDrawdownPct.toFixed(2)}%  ·  Rally +${analysis.maxRallyPct.toFixed(2)}%`,
    },
    {
      kicker: "PAPERTRADE RWA POOL",
      value: opts.seedRaiseUsd ?? "Seed Raise Open",
      sub:
        opts.contributors > 0
          ? `${opts.contributors} LPs · Isolated Daily Pool`
          : "Isolated Daily Market LP",
    },
  ];

  cards.forEach((card, idx) => {
    const x = pad + idx * (cardW + gap);
    ctx.fillStyle = PANEL;
    ctx.beginPath();
    ctx.roundRect(x, stripY, cardW, cardH, 12);
    ctx.fill();
    ctx.strokeStyle = BORDER;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = MUTED;
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.fillText(card.kicker, x + 20, stripY + 30);

    ctx.fillStyle = INK;
    ctx.font = `700 24px ${FONT_MONO}`;
    ctx.fillText(card.value, x + 20, stripY + 68, cardW - 40);

    ctx.fillStyle = MUTED;
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillText(card.sub, x + 20, stripY + 98, cardW - 40);
  });

  // Footer colophon
  ctx.fillStyle = MUTED;
  ctx.font = `500 13px ${FONT_SANS}`;
  ctx.fillText(
    "papertrade.club  ·  Public analytics for Papertrade & Daily RWA Markets",
    pad,
    height - 46,
  );
  ctx.textAlign = "right";
  ctx.font = `600 13px ${FONT_MONO}`;
  ctx.fillText("FEED: HYPERLIQUID xyz:SP500", width - pad, height - 46);
  ctx.textAlign = "left";

  return canvasPng(canvas);
}
