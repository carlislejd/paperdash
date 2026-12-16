import type {
  AssetMarketResponse,
  RwaSnapshotResponse,
} from "../../../../packages/shared/src/types";

import { nySession } from "../../../../packages/shared/src/ny-session";

export type Sp500Window = "session" | "24h" | "5d" | "live";

export interface Sp500Point {
  time: number;
  price: number;
  openTime?: number;
  gapBefore?: boolean;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface Sp500Impulse {
  startIndex: number;
  endIndex: number;
  startTime: number;
  endTime: number;
  startPrice: number;
  endPrice: number;
  deltaPts: number;
  deltaPct: number;
  direction: "up" | "down";
  spanSeconds: number;
}

export interface Sp500MoveAnalysis {
  points: Sp500Point[];
  openPrice: number;
  latestPrice: number;
  netPts: number;
  netPct: number;
  high: Sp500Point;
  low: Sp500Point;
  highIndex: number;
  lowIndex: number;
  rangePts: number;
  rangePct: number;
  rangePositionPct: number;
  biggestImpulse: Sp500Impulse | null;
  maxDrawdownPts: number;
  maxDrawdownPct: number;
  maxRallyPts: number;
  maxRallyPct: number;
  sessionOpenTime: number | null;
  sessionOpenPrice: number | null;
  totalVolume: number;
}

export interface NyMarketClock {
  state: "open" | "premarket" | "afterhours" | "weekend" | "holiday";
  label: string;
  detail: string;
  nyTimeLabel: string;
  isOpen: boolean;
  /** Timestamp (ms) of the most recent NY 09:30 ET open */
  lastSessionOpenMs: number;
}

const NY_TZ = "America/New_York";

export function getNyMarketClock(now = Date.now()): NyMarketClock {
  const { today, last, next, isOpen, minutes, weekday } = nySession(now);
  const state = isOpen ? "open" : !today ? (weekday === 0 || weekday === 6 ? "weekend" : "holiday")
    : now < today.open ? "premarket" : "afterhours";
  const labels = {
    open: "NY session open", holiday: "NY holiday", weekend: "Weekend",
    premarket: "Pre-market", afterhours: "After hours",
  };
  return {
    state, label: labels[state], isOpen,
    detail: isOpen ? `NY close ${formatNyTime(last.close)}` : `Next NY open ${formatNyTime(next.open, true)}`,
    nyTimeLabel: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")} ET`,
    lastSessionOpenMs: last.open,
  };
}

type LivePrices = Pick<AssetMarketResponse, "price" | "points" | "instrument">;
type PriceHistory = {
  receivedAt: number;
  market: Pick<RwaSnapshotResponse["market"], "candles5m" | "candles15m" | "candles1h" | "candlesAt" | "markPx" | "sourceAt">;
};

export function buildSp500Series(
  rwa: PriceHistory | null,
  liveMarket: LivePrices | null,
  window: Sp500Window,
  now = Date.now(),
): Sp500Point[] {
  const market = rwa?.market;
  const live = liveMarket?.instrument === 2 ? liveMarket : null;
  const session = window === "session" ? nySession(now).last : null;
  const from = session?.open ?? now - (window === "live" ? 900000 : window === "24h" ? 86400000 : 5 * 86400000);
  const to = Math.min(now, session?.close ?? now);
  const step = window === "live" ? 30000 : session ? 300000 : window === "24h" ? 900000 : 3600000;
  const byTime = new Map<number, Sp500Point>();
  if (window === "live") {
    for (const p of live?.points ?? []) {
      if (p.time >= from && p.time <= to && Number.isFinite(p.priceUsd) && p.priceUsd > 0)
        byTime.set(p.time, { time: p.time, price: p.priceUsd, gapBefore: p.gapBefore });
    }
  } else if (market && rwa) {
    const candles = session ? market.candles5m : window === "24h" ? market.candles15m : market.candles1h;
    for (const c of candles) {
      if (c.time < from || c.time >= to || c.closeTime <= c.time ||
          ![c.open, c.low, c.high, c.close].every(n => Number.isFinite(n) && n > 0) ||
          c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close)) continue;
      // Hyperliquid ends a complete candle 1 ms before the next boundary.
      const close = c.closeTime - c.time === step - 1 ? c.closeTime + 1 : c.closeTime;
      const time = Math.min(close, c.observedAt ?? market.candlesAt ?? rwa.receivedAt, to);
      if (time <= c.time) continue;
      byTime.set(time, {
        time, price: c.close, openTime: c.time, open: c.open,
        high: c.high, low: c.low, volume: c.volume,
      });
    }
  }
  const base = [...byTime.values()].sort((a, b) => a.time - b.time);
  const quotes = [live?.price];
  if (window !== "live" && market?.markPx != null && market.sourceAt != null)
    quotes.push({ priceUsd: market.markPx, sourceAt: market.sourceAt, receivedAt: rwa!.receivedAt });
  const quote = quotes.filter(q => q && q.sourceAt >= from && q.sourceAt <= to &&
    Number.isFinite(q.priceUsd) && q.priceUsd > 0).sort((a, b) => b!.sourceAt - a!.sourceAt)[0];
  const last = base.at(-1);
  if (quote && last && quote.sourceAt === last.time) {
    last.price = quote.priceUsd;
    if (last.high != null) last.high = Math.max(last.high, last.price);
    if (last.low != null) last.low = Math.min(last.low, last.price);
  } else if (quote && (last ? quote.sourceAt > last.time : window === "live")) {
    base.push({ time: quote.sourceAt, price: quote.priceUsd });
  }
  if (session && base[0]?.openTime === session.open)
    base.unshift({ time: session.open, price: base[0].open! });
  for (let i = 1; i < base.length; i++) {
    if (base[i].time - base[i - 1].time > step * 1.5 ||
        (base[i].openTime ?? 0) > base[i - 1].time + step * 0.5) base[i].gapBefore = true;
  }
  return base;
}

/** Separate SVG and PNG subpaths across missing observations. */
export function sp500Paths(points: Sp500Point[], x: (time: number) => number, y: (price: number) => number, bottom: number) {
  let line = "", area = "", start = 0;
  points.forEach((point, i) => {
    const left = i === 0 || point.gapBefore;
    if (left) start = x(point.time);
    const vertex = `${left ? "M" : "L"}${x(point.time).toFixed(2)},${y(point.price).toFixed(2)} `;
    line += vertex;
    area += vertex;
    if (!points[i + 1] || points[i + 1].gapBefore)
      area += `L${x(point.time)},${bottom} L${start},${bottom} Z `;
  });
  return { line, area };
}

export function analyzeSp500Moves(
  points: Sp500Point[],
  now = Date.now(),
): Sp500MoveAnalysis | null {
  if (points.length < 2) return null;

  const openPrice = points[0].open ?? points[0].price;
  const latestPrice = points[points.length - 1].price;
  const netPts = latestPrice - openPrice;
  const netPct = openPrice > 0 ? (netPts / openPrice) * 100 : 0;

  let highIndex = 0;
  let lowIndex = 0;
  let highVal = points[0].high ?? points[0].price;
  let lowVal = points[0].low ?? points[0].price;
  let totalVolume = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const h = p.high ?? p.price;
    const l = p.low ?? p.price;
    if (h > highVal) {
      highVal = h;
      highIndex = i;
    }
    if (l < lowVal) {
      lowVal = l;
      lowIndex = i;
    }
    totalVolume += p.volume ?? 0;
  }

  const high: Sp500Point = { ...points[highIndex], price: highVal };
  const low: Sp500Point = { ...points[lowIndex], price: lowVal };
  const rangePts = Math.max(0, highVal - lowVal);
  const rangePct = lowVal > 0 ? (rangePts / lowVal) * 100 : 0;
  const rangePositionPct =
    rangePts > 0
      ? Math.max(0, Math.min(100, ((latestPrice - lowVal) / rangePts) * 100))
      : 50;

  // Detect biggest sharp impulse (1 to 3 steps) so big S&P 500 swings pop out.
  let biggestImpulse: Sp500Impulse | null = null;
  const maxStep = Math.min(3, points.length - 1);
  for (let i = 0; i < points.length - 1; i++) {
    for (let step = 1; step <= maxStep && i + step < points.length; step++) {
      const a = points[i];
      const b = points[i + step];
      if (b.gapBefore) break;
      const deltaPts = b.price - a.price;
      if (!deltaPts) continue;
      const deltaPct = a.price > 0 ? (deltaPts / a.price) * 100 : 0;
      const spanSeconds = Math.max(1, Math.round((b.time - a.time) / 1000));
      if (
        !biggestImpulse ||
        Math.abs(deltaPts) > Math.abs(biggestImpulse.deltaPts)
      ) {
        biggestImpulse = {
          startIndex: i,
          endIndex: i + step,
          startTime: a.time,
          endTime: b.time,
          startPrice: a.price,
          endPrice: b.price,
          deltaPts,
          deltaPct,
          direction: deltaPts >= 0 ? "up" : "down",
          spanSeconds,
        };
      }
    }
  }

  // Max peak-to-trough drawdown & trough-to-peak rally across the window.
  let runningPeak = openPrice;
  let maxDrawdownPts = 0;
  let maxDrawdownPct = 0;
  let runningTrough = openPrice;
  let maxRallyPts = 0;
  let maxRallyPct = 0;

  for (const p of points) {
    if (p.price > runningPeak) runningPeak = p.price;
    const ddPts = runningPeak - p.price;
    if (ddPts > maxDrawdownPts) {
      maxDrawdownPts = ddPts;
      maxDrawdownPct = runningPeak > 0 ? (ddPts / runningPeak) * 100 : 0;
    }
    if (p.price < runningTrough) runningTrough = p.price;
    const rallyPts = p.price - runningTrough;
    if (rallyPts > maxRallyPts) {
      maxRallyPts = rallyPts;
      maxRallyPct = runningTrough > 0 ? (rallyPts / runningTrough) * 100 : 0;
    }
  }

  // Locate NY 09:30 ET open inside the window if present.
  const clock = getNyMarketClock(now);
  const opening = points.find(p => p.openTime === clock.lastSessionOpenMs || (p.openTime === undefined && p.time === clock.lastSessionOpenMs));
  const sessionOpenTime = opening ? clock.lastSessionOpenMs : null;
  const sessionOpenPrice = opening ? opening.open ?? opening.price : null;

  return {
    points,
    openPrice,
    latestPrice,
    netPts,
    netPct,
    high,
    low,
    highIndex,
    lowIndex,
    rangePts,
    rangePct,
    rangePositionPct,
    biggestImpulse,
    maxDrawdownPts,
    maxDrawdownPct,
    maxRallyPts,
    maxRallyPct,
    sessionOpenTime,
    sessionOpenPrice,
    totalVolume,
  };
}

export function formatImpulseSpan(impulse: Sp500Impulse): string {
  const seconds = impulse.spanSeconds;
  return seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`;
}

export function formatSp500Price(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPts(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} pts`;
}

export function formatSignedPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(2)}%`;
}

const timeLabels = new Map<boolean, Intl.DateTimeFormat>();
export function formatNyTime(ms: number, includeDate = false): string {
  let format = timeLabels.get(includeDate);
  const opts: Intl.DateTimeFormatOptions = includeDate
    ? {
        timeZone: NY_TZ,
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }
    : {
        timeZone: NY_TZ,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      };
  if (!format) { format = new Intl.DateTimeFormat("en-US", opts); timeLabels.set(includeDate, format); }
  return `${format.format(ms)} ET`;
}
