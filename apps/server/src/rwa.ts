import { z } from "zod";
import type {
  ProtocolSummary,
  RwaPoolSnapshot,
  RwaSnapshotResponse,
  SeedRaiseActivityItem,
  SeedRaiseHistoryPoint,
  SeedRaiseSnapshot,
  Sp500Candle,
  Sp500MarketSnapshot,
} from "../../../packages/shared/src/types.js";
import type { Store } from "./store.js";
import type { Upstream } from "./upstream.js";
import { sourceUsdRaw } from "./assets.js";

export const RWA_SNAPSHOT_KEY = "rwa-snapshot";
const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
const SP500_FEED_COIN = "xyz:SP500";
const RWA_STALE_MS = 120_000;

const rwaHouseSchema = z.object({
  ok: z.boolean().default(true),
  sourceAsOfMs: z.number().int().nonnegative().safe().optional(),
  legend: z.array(z.string()).default([]),
  head: z.array(z.number().finite()).default([]),
});

const seedRaiseHistorySchema = z.object({
  raised: z.array(z.array(z.number().finite()).min(2)).default([]),
  contributors: z
    .union([z.number().finite(), z.array(z.array(z.number().finite()).min(2))])
    .default(0),
  launchedAtMs: z.number().int().nonnegative().nullable().optional(),
});

const seedRaiseActivityItemSchema = z
  .object({
    timeMs: z.number().int().nonnegative().safe().optional(),
    timestampMs: z.number().int().nonnegative().safe().optional(),
    kind: z.string().max(64),
    account: z.string().max(128),
    amount: z.string().max(80).optional(),
    amountRaw: z.string().max(80).optional(),
  })
  .refine(
    (item) =>
      (item.timeMs !== undefined || item.timestampMs !== undefined) &&
      (item.amount !== undefined || item.amountRaw !== undefined),
    { message: "Activity item requires timestamp and amount" },
  );

const seedRaiseActivitySchema = z.array(seedRaiseActivityItemSchema).max(500);

const hlCandleSchema = z.object({
  t: z.number().int().nonnegative().safe(),
  T: z.number().int().nonnegative().safe(),
  o: z.string(),
  h: z.string(),
  l: z.string(),
  c: z.string(),
  v: z.string(),
  n: z.number().int().nonnegative().default(0),
});

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseCandles(raw: unknown): Sp500Candle[] {
  if (!Array.isArray(raw)) return [];
  const out: Sp500Candle[] = [];
  for (const item of raw) {
    const parsed = hlCandleSchema.safeParse(item);
    if (!parsed.success) continue;
    const o = finiteNumber(parsed.data.o);
    const h = finiteNumber(parsed.data.h);
    const l = finiteNumber(parsed.data.l);
    const c = finiteNumber(parsed.data.c);
    const v = finiteNumber(parsed.data.v) ?? 0;
    if (o === null || h === null || l === null || c === null) continue;
    if (o <= 0 || h <= 0 || l <= 0 || c <= 0) continue;
    out.push({
      time: parsed.data.t,
      closeTime: parsed.data.T,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Math.max(0, v),
      trades: parsed.data.n,
    });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

async function postHyperliquid(
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<unknown> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetcher(HYPERLIQUID_INFO_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Hyperliquid info returned HTTP ${response.status}`);
    }
    return response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchSp500MarketData(
  now = Date.now(),
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Sp500MarketSnapshot> {
  if (signal?.aborted) return emptyMarket();
  const [ctxRes, c5mRes, c15mRes, c1hRes] = await Promise.allSettled([
    postHyperliquid({ type: "metaAndAssetCtxs", dex: "xyz" }, fetcher, signal),
    postHyperliquid(
      {
        type: "candleSnapshot",
        req: {
          coin: SP500_FEED_COIN,
          interval: "5m",
          startTime: now - 10 * 3600 * 1000,
          endTime: now,
        },
      },
      fetcher,
      signal,
    ),
    postHyperliquid(
      {
        type: "candleSnapshot",
        req: {
          coin: SP500_FEED_COIN,
          interval: "15m",
          startTime: now - 36 * 3600 * 1000,
          endTime: now,
        },
      },
      fetcher,
      signal,
    ),
    postHyperliquid(
      {
        type: "candleSnapshot",
        req: {
          coin: SP500_FEED_COIN,
          interval: "1h",
          startTime: now - 5 * 24 * 3600 * 1000,
          endTime: now,
        },
      },
      fetcher,
      signal,
    ),
  ]);

  let markPx: number | null = null;
  let prevDayPx: number | null = null;
  let dayNtlVlm: number | null = null;
  let openInterest: number | null = null;
  let fundingRate: number | null = null;

  if (ctxRes.status === "fulfilled" && Array.isArray(ctxRes.value) && ctxRes.value.length >= 2) {
    const meta = ctxRes.value[0] as { universe?: Array<{ name?: string }> };
    const ctxs = ctxRes.value[1] as Array<Record<string, unknown>>;
    const universe = Array.isArray(meta?.universe) ? meta.universe : [];
    const idx = universe.findIndex((u) => u?.name === SP500_FEED_COIN);
    if (idx >= 0 && Array.isArray(ctxs) && ctxs[idx]) {
      const ctx = ctxs[idx];
      markPx = finiteNumber(ctx.markPx) ?? finiteNumber(ctx.midPx) ?? finiteNumber(ctx.oraclePx);
      prevDayPx = finiteNumber(ctx.prevDayPx);
      dayNtlVlm = finiteNumber(ctx.dayNtlVlm);
      openInterest = finiteNumber(ctx.openInterest);
      fundingRate = finiteNumber(ctx.funding);
    }
  }

  const candles5m = c5mRes.status === "fulfilled" ? parseCandles(c5mRes.value) : [];
  const candles15m = c15mRes.status === "fulfilled" ? parseCandles(c15mRes.value) : [];
  const candles1h = c1hRes.status === "fulfilled" ? parseCandles(c1hRes.value) : [];

  if (markPx === null) {
    const latest = candles5m.at(-1) ?? candles15m.at(-1) ?? candles1h.at(-1);
    if (latest) markPx = latest.close;
  }

  const change24hPts =
    markPx !== null && prevDayPx !== null && prevDayPx > 0
      ? markPx - prevDayPx
      : null;
  const change24hPct =
    change24hPts !== null && prevDayPx !== null && prevDayPx > 0
      ? (change24hPts / prevDayPx) * 100
      : null;

  return {
    symbol: "SP500",
    displayName: "S&P 500",
    feedCoin: SP500_FEED_COIN,
    instrument: 2,
    markPx,
    prevDayPx,
    change24hPct,
    change24hPts,
    dayNtlVlm,
    openInterest,
    fundingRate,
    sourceAt: markPx !== null ? now : null,
    candles5m,
    candles15m,
    candles1h,
  };
}

function emptyPool(): RwaPoolSnapshot {
  return {
    cashRaw: "0",
    bankrollAvailableRaw: "0",
    totalQueuedRaw: "0",
    queuePendingCount: 0,
    sideBucketRaw: "0",
    trackedLpRaw: "0",
    openPositionCount: 0,
    longOiRaw: "0",
    shortOiRaw: "0",
    totalOiRaw: "0",
  };
}

function emptySeedRaise(): SeedRaiseSnapshot {
  return {
    state: "Unknown",
    openedAt: null,
    closesAt: null,
    launchedAt: null,
    publicRaisedRaw: "0",
    contributors: 0,
    history: [],
    activity: [],
  };
}

function emptyMarket(): Sp500MarketSnapshot {
  return {
    symbol: "SP500",
    displayName: "S&P 500",
    feedCoin: SP500_FEED_COIN,
    instrument: 2,
    markPx: null,
    prevDayPx: null,
    change24hPct: null,
    change24hPts: null,
    dayNtlVlm: null,
    openInterest: null,
    fundingRate: null,
    sourceAt: null,
    candles5m: [],
    candles15m: [],
    candles1h: [],
  };
}

function extractSp500Oi(
  house: z.infer<typeof rwaHouseSchema> | null,
): { longOiRaw: string; shortOiRaw: string; totalOiRaw: string } {
  if (!house) return { longOiRaw: "0", shortOiRaw: "0", totalOiRaw: "0" };
  const longIdx = house.legend.findIndex(
    (col) => col.toLowerCase() === "l_sp500" || col.toLowerCase() === "sp500_l",
  );
  const shortIdx = house.legend.findIndex(
    (col) => col.toLowerCase() === "s_sp500" || col.toLowerCase() === "sp500_s",
  );
  const longUsd = longIdx >= 0 ? house.head[longIdx] ?? 0 : 0;
  const shortUsd = shortIdx >= 0 ? house.head[shortIdx] ?? 0 : 0;
  const longOiRaw = longUsd > 0 ? sourceUsdRaw(longUsd) : "0";
  const shortOiRaw = shortUsd > 0 ? sourceUsdRaw(shortUsd) : "0";
  const totalOiRaw = (BigInt(longOiRaw) + BigInt(shortOiRaw)).toString();
  return { longOiRaw, shortOiRaw, totalOiRaw };
}

export async function refreshRwaSnapshot(
  store: Store,
  upstream: Upstream,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RwaSnapshotResponse> {
  const [previous, summarySaved, marketRes, houseRes, historyRes, activityRes] =
    await Promise.all([
      store.get<RwaSnapshotResponse>(RWA_SNAPSHOT_KEY),
      store.get<ProtocolSummary>("summary"),
      fetchSp500MarketData(now, fetcher, signal).catch(() => null),
      upstream.request("/state/house/current?pool=rwa", rwaHouseSchema).catch(() => null),
      upstream.request("/query/seed-raise/history", seedRaiseHistorySchema).catch(() => null),
      upstream.request("/query/seed-raise/activity", seedRaiseActivitySchema).catch(() => null),
    ]);

  const summary = summarySaved?.value;
  const market: Sp500MarketSnapshot =
    marketRes && (marketRes.markPx !== null || marketRes.candles15m.length > 0)
      ? marketRes
      : (previous?.value.market ?? emptyMarket());

  const oi = extractSp500Oi(houseRes);
  const summaryRwa = summary?.rwa;
  const pool: RwaPoolSnapshot = summaryRwa
    ? {
        cashRaw: summaryRwa.cashRaw,
        bankrollAvailableRaw: summaryRwa.bankrollAvailableRaw,
        totalQueuedRaw: summaryRwa.totalQueuedRaw,
        queuePendingCount: summaryRwa.queuePendingCount,
        sideBucketRaw: summaryRwa.sideBucketRaw,
        trackedLpRaw: summaryRwa.trackedLpRaw,
        openPositionCount: summaryRwa.openPositionCount,
        ...oi,
      }
    : {
        ...(previous?.value.pool ?? emptyPool()),
        ...(houseRes ? oi : {}),
      };

  const history: SeedRaiseHistoryPoint[] = historyRes
    ? historyRes.raised
        .filter((row) => Number.isFinite(row[0]) && Number.isFinite(row[1]))
        .map((row) => ({
          time: row[0],
          raisedUsd: row[1] + (Number.isFinite(row[2]) ? row[2] : 0),
        }))
        .slice(-300)
    : (previous?.value.seedRaise.history ?? []);

  const contributors = historyRes
    ? typeof historyRes.contributors === "number"
      ? Math.max(0, Math.round(historyRes.contributors))
      : historyRes.contributors.length > 0
        ? Math.max(0, Math.round(historyRes.contributors.at(-1)![1]))
        : (previous?.value.seedRaise.contributors ?? 0)
    : (previous?.value.seedRaise.contributors ?? 0);

  const activity: SeedRaiseActivityItem[] = activityRes
    ? activityRes.slice(0, 25).map((item) => ({
        time: item.timeMs ?? item.timestampMs ?? now,
        kind: item.kind,
        account: item.account.toLowerCase(),
        amountRaw: item.amount ?? item.amountRaw ?? "0",
      }))
    : (previous?.value.seedRaise.activity ?? []);

  const summaryRaise = summary?.seedRaise;
  const seedRaise: SeedRaiseSnapshot = {
    state: summaryRaise?.state ?? previous?.value.seedRaise.state ?? "Unknown",
    openedAt: summaryRaise?.openedAt ?? previous?.value.seedRaise.openedAt ?? null,
    closesAt: summaryRaise?.closesAt ?? previous?.value.seedRaise.closesAt ?? null,
    launchedAt:
      summaryRaise?.launchedAt ??
      (historyRes?.launchedAtMs ? Math.floor(historyRes.launchedAtMs / 1000) : null) ??
      previous?.value.seedRaise.launchedAt ??
      null,
    publicRaisedRaw:
      summaryRaise?.publicRaisedRaw ?? previous?.value.seedRaise.publicRaisedRaw ?? "0",
    contributors,
    history,
    activity,
  };

  const snapshot: RwaSnapshotResponse = {
    receivedAt: now,
    stale: market.markPx === null && seedRaise.state === "Unknown",
    market,
    pool,
    seedRaise,
  };
  await store.put(RWA_SNAPSHOT_KEY, snapshot, now);
  return snapshot;
}

export async function readRwaSnapshot(
  store: Store,
  now = Date.now(),
): Promise<RwaSnapshotResponse> {
  const [saved, summarySaved, liveQuote] = await Promise.all([
    store.get<RwaSnapshotResponse>(RWA_SNAPSHOT_KEY),
    store.get<ProtocolSummary>("summary"),
    store.market.read(2, now).catch(() => null),
  ]);
  const base: RwaSnapshotResponse = saved?.value ?? {
    receivedAt: now,
    stale: true,
    market: emptyMarket(),
    pool: emptyPool(),
    seedRaise: emptySeedRaise(),
  };

  // Overlay latest protocol summary fields (rwa pool + seedRaise) if fresher than saved snapshot
  const summaryRwa = summarySaved?.value.rwa;
  const pool: RwaPoolSnapshot = summaryRwa
    ? {
        ...base.pool,
        cashRaw: summaryRwa.cashRaw,
        bankrollAvailableRaw: summaryRwa.bankrollAvailableRaw,
        totalQueuedRaw: summaryRwa.totalQueuedRaw,
        queuePendingCount: summaryRwa.queuePendingCount,
        sideBucketRaw: summaryRwa.sideBucketRaw,
        trackedLpRaw: summaryRwa.trackedLpRaw,
        openPositionCount: summaryRwa.openPositionCount,
      }
    : base.pool;

  const summaryRaise = summarySaved?.value.seedRaise;
  const seedRaise: SeedRaiseSnapshot = summaryRaise
    ? {
        ...base.seedRaise,
        state: summaryRaise.state,
        openedAt: summaryRaise.openedAt,
        closesAt: summaryRaise.closesAt,
        launchedAt: summaryRaise.launchedAt ?? base.seedRaise.launchedAt,
        publicRaisedRaw: summaryRaise.publicRaisedRaw,
      }
    : base.seedRaise;

  // Overlay fresher streaming BBO mark price from Hyperliquid WS if available.
  const latestMark =
    liveQuote?.price &&
    (base.market.sourceAt === null || liveQuote.price.sourceAt >= base.market.sourceAt)
      ? liveQuote.price.priceUsd
      : base.market.markPx;
  const prevDayPx = base.market.prevDayPx;
  const change24hPts =
    latestMark !== null && prevDayPx !== null && prevDayPx > 0
      ? latestMark - prevDayPx
      : base.market.change24hPts;
  const change24hPct =
    change24hPts !== null && prevDayPx !== null && prevDayPx > 0
      ? (change24hPts / prevDayPx) * 100
      : base.market.change24hPct;

  const stale =
    !saved ||
    now - saved.receivedAt > RWA_STALE_MS ||
    (latestMark === null && seedRaise.state === "Unknown");

  return {
    ...base,
    pool,
    seedRaise,
    receivedAt: saved?.receivedAt ?? now,
    stale,
    market: {
      ...base.market,
      markPx: latestMark,
      change24hPts,
      change24hPct,
      sourceAt:
        liveQuote?.price &&
        (base.market.sourceAt === null || liveQuote.price.sourceAt >= base.market.sourceAt)
          ? liveQuote.price.sourceAt
          : base.market.sourceAt,
    },
  };
}
