import type {
  AssetMarketResponse,
  RwaSnapshotResponse,
  Sp500Candle,
} from "../../../../packages/shared/src/types";

export type Sp500Window = "session" | "24h" | "5d" | "live";

export interface Sp500Point {
  time: number;
  price: number;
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
  spanMinutes: number;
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
  state: "open" | "premarket" | "afterhours" | "weekend";
  label: string;
  detail: string;
  nyTimeLabel: string;
  isOpen: boolean;
  /** Approximate timestamp (ms) of the most recent NY 09:30 ET open */
  lastSessionOpenMs: number;
}

const NY_TZ = "America/New_York";

function nyParts(now: number) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(new Date(now));
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const weekday = get("weekday");
  const hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  const minutesOfDay = hour * 60 + minute;
  return {
    weekday,
    hour,
    minute,
    minutesOfDay,
    dateStr: `${get("year")}-${get("month")}-${get("day")}`,
  };
}

function formatDurationMinutes(totalMinutes: number): string {
  const m = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h >= 24) {
    const days = Math.floor(h / 24);
    const hours = h % 24;
    return `${days}d ${hours}h`;
  }
  if (h > 0) return `${h}h ${rem}m`;
  return `${rem}m`;
}

/** Compute the NY regular cash session status (Mon-Fri 09:30-16:00 ET). */
export function getNyMarketClock(now = Date.now()): NyMarketClock {
  const p = nyParts(now);
  const OPEN_MIN = 9 * 60 + 30;
  const CLOSE_MIN = 16 * 60;
  const isSat = p.weekday === "Sat";
  const isSun = p.weekday === "Sun";
  const isWeekday = !isSat && !isSun;

  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  const nyTimeLabel = `${hh}:${mm} ET`;

  // Compute approximate timestamp of most recent 09:30 ET open.
  const minutesSinceTodayOpen = p.minutesOfDay - OPEN_MIN;
  let daysBack = 0;
  if (isSat) daysBack = 1;
  else if (isSun) daysBack = 2;
  else if (minutesSinceTodayOpen < 0) {
    daysBack = p.weekday === "Mon" ? 3 : 1;
  }
  const lastSessionOpenMs =
    now - (minutesSinceTodayOpen + daysBack * 24 * 60) * 60_000;

  if (isWeekday && p.minutesOfDay >= OPEN_MIN && p.minutesOfDay < CLOSE_MIN) {
    const remaining = CLOSE_MIN - p.minutesOfDay;
    return {
      state: "open",
      label: "NY Session Open",
      detail: `${formatDurationMinutes(remaining)} to 16:00 ET close`,
      nyTimeLabel,
      isOpen: true,
      lastSessionOpenMs,
    };
  }

  if (isWeekday && p.minutesOfDay < OPEN_MIN) {
    const until = OPEN_MIN - p.minutesOfDay;
    return {
      state: "premarket",
      label: "Pre-Market Tape",
      detail: `Opens in ${formatDurationMinutes(until)} (09:30 ET)`,
      nyTimeLabel,
      isOpen: false,
      lastSessionOpenMs,
    };
  }

  if (isWeekday && p.minutesOfDay >= CLOSE_MIN) {
    const nextIsMon = p.weekday === "Fri";
    const until = nextIsMon
      ? 24 * 60 - p.minutesOfDay + 2 * 24 * 60 + OPEN_MIN
      : 24 * 60 - p.minutesOfDay + OPEN_MIN;
    return {
      state: nextIsMon ? "weekend" : "afterhours",
      label: nextIsMon ? "After-Hours · Fri" : "After-Hours Tape",
      detail: `Next bell in ${formatDurationMinutes(until)}`,
      nyTimeLabel,
      isOpen: false,
      lastSessionOpenMs,
    };
  }

  const daysUntilMon = isSat ? 2 : 1;
  const until = daysUntilMon * 24 * 60 - p.minutesOfDay + OPEN_MIN;
  return {
    state: "weekend",
    label: "Weekend Tape",
    detail: `NY bell in ${formatDurationMinutes(until)}`,
    nyTimeLabel,
    isOpen: false,
    lastSessionOpenMs,
  };
}

function candlesToPoints(candles: Sp500Candle[]): Sp500Point[] {
  return candles
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({
      time: c.time,
      price: c.close,
      open: c.open,
      high: c.high,
      low: c.low,
      volume: c.volume,
    }));
}

export function buildSp500Series(
  rwa: RwaSnapshotResponse | null,
  liveMarket: AssetMarketResponse | null,
  window: Sp500Window,
  now = Date.now(),
): Sp500Point[] {
  const livePoints: Sp500Point[] = (liveMarket?.points ?? [])
    .filter((p) => Number.isFinite(p.priceUsd) && p.priceUsd > 0)
    .map((p) => ({ time: p.time, price: p.priceUsd }));

  let base: Sp500Point[] = [];
  if (window === "live") {
    if (livePoints.length >= 2) {
      base = livePoints;
    } else if (rwa?.market.candles5m.length) {
      base = candlesToPoints(rwa.market.candles5m.slice(-36));
    }
  } else if (window === "session") {
    const c5 = rwa?.market.candles5m ?? [];
    const c15 = rwa?.market.candles15m ?? [];
    if (c5.length >= 2) {
      const clock = getNyMarketClock(now);
      const fromSession = c5.filter(
        (c) => c.time >= clock.lastSessionOpenMs - 30 * 60_000,
      );
      base = candlesToPoints(
        fromSession.length >= 8 ? fromSession : c5.slice(-84),
      );
    } else if (c15.length >= 2) {
      base = candlesToPoints(c15.slice(-36));
    }
  } else if (window === "24h") {
    const c15 = rwa?.market.candles15m ?? [];
    const cutoff = now - 24 * 3600 * 1000;
    const recent = c15.filter((c) => c.time >= cutoff);
    base = candlesToPoints(recent.length >= 4 ? recent : c15);
  } else if (window === "5d") {
    const c1h = rwa?.market.candles1h ?? [];
    base = candlesToPoints(c1h);
  }

  // Append freshest live mark price if it is newer than the final candle.
  const latestMark = liveMarket?.price?.priceUsd ?? rwa?.market.markPx ?? null;
  const latestTime =
    liveMarket?.price?.sourceAt ?? rwa?.market.sourceAt ?? now;
  if (
    latestMark !== null &&
    Number.isFinite(latestMark) &&
    latestMark > 0 &&
    base.length > 0 &&
    latestTime > base[base.length - 1].time + 15_000
  ) {
    base = [
      ...base,
      {
        time: latestTime,
        price: latestMark,
        open: base[base.length - 1].price,
        high: Math.max(base[base.length - 1].price, latestMark),
        low: Math.min(base[base.length - 1].price, latestMark),
        volume: 0,
      },
    ];
  } else if (base.length === 0 && livePoints.length > 0) {
    base = livePoints;
  }

  return base;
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
      const deltaPts = b.price - a.price;
      const deltaPct = a.price > 0 ? (deltaPts / a.price) * 100 : 0;
      const spanMinutes = Math.max(1, Math.round((b.time - a.time) / 60_000));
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
          spanMinutes,
        };
      }
    }
  }

  // Max peak-to-trough drawdown & trough-to-peak rally across the window.
  let runningPeak = points[0].price;
  let maxDrawdownPts = 0;
  let maxDrawdownPct = 0;
  let runningTrough = points[0].price;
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
  const firstT = points[0].time;
  const lastT = points[points.length - 1].time;
  let sessionOpenTime: number | null = null;
  let sessionOpenPrice: number | null = null;
  if (clock.lastSessionOpenMs >= firstT && clock.lastSessionOpenMs <= lastT) {
    let closest = points[0];
    let bestDiff = Math.abs(points[0].time - clock.lastSessionOpenMs);
    for (const p of points) {
      const diff = Math.abs(p.time - clock.lastSessionOpenMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = p;
      }
    }
    if (bestDiff <= 90 * 60_000) {
      sessionOpenTime = closest.time;
      sessionOpenPrice = closest.open ?? closest.price;
    }
  }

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

export function formatNyTime(ms: number, includeDate = false): string {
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
  return `${new Intl.DateTimeFormat("en-US", opts).format(new Date(ms))} ET`;
}
