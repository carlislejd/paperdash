import { instrumentFor, RWA_HEADS, maxMarkets, type NamedOi } from "./instruments.js";
import { z } from "zod";
import type {
  AssetMarketResponse,
  ProtocolSummary,
  RwaPoolSnapshot,
  RwaSnapshotResponse,
  SeedRaiseSnapshot,
  Sp500Candle,
  Sp500MarketSnapshot,
} from "../../../packages/shared/src/types.js";
import type { Store } from "./store.js";
import type { Upstream } from "./upstream.js";
import { nySession } from "../../../packages/shared/src/ny-session.js";
import { addressSchema } from "./schemas.js";
import { sourceUsdRaw } from "./assets.js";

export const RWA_SNAPSHOT_KEY = "rwa-snapshot";
const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";
const SP500_FEED_COIN = "xyz:SP500";
const RWA_STALE_MS = 120_000;

const rwaHouseSchema = z.object({
  ok: z.literal(true).default(true),
  sourceAsOfMs: z.number().int().nonnegative().safe().optional(),
  heads: z.object({
    "1000": z.object({
      baseTimeMs: z.number().int().nonnegative().safe(),
      timeOffsetsMs: z.array(z.number().int().nonnegative().safe()),
      columns: z.record(z.string(), z.unknown()),
    }).optional(),
  }).optional(),
  legend: z.array(z.string()).default([]),
  head: z.array(z.number().finite().nullable()).default([]),
});

const seedRaiseHistorySchema = z.object({
  raised: z.array(z.array(z.number().finite()).min(2)).max(100000),
  contributors: z
    .union([z.number().finite(), z.array(z.array(z.number().finite()).min(2))])
    .optional(),
  launchedAtMs: z.number().int().nonnegative().nullable().optional(),
});

const seedRaiseActivityItemSchema = z
  .object({
    timeMs: z.number().int().nonnegative().safe().optional(),
    timestampMs: z.number().int().nonnegative().safe().optional(),
    kind: z.string().max(64),
    account: addressSchema,
    amount: z.string().regex(/^(0|[1-9]\d{0,77})$/).optional(),
    amountRaw: z.string().regex(/^(0|[1-9]\d{0,77})$/).optional(),
  })
  .refine(
    (item) =>
      (item.timeMs !== undefined || item.timestampMs !== undefined) &&
      (item.amount !== undefined || item.amountRaw !== undefined),
    { message: "Activity item requires timestamp and amount" },
  );

const seedRaiseActivitySchema = z.array(z.unknown()).max(500);

const hlCandleSchema = z.object({
  s: z.literal(SP500_FEED_COIN).optional(),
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

function parseCandles(raw: unknown, now: number, interval: number): Sp500Candle[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<number, Sp500Candle>();
  for (const item of raw) {
    const parsed = hlCandleSchema.safeParse(item);
    if (!parsed.success) continue;
    const o = finiteNumber(parsed.data.o);
    const h = finiteNumber(parsed.data.h);
    const l = finiteNumber(parsed.data.l);
    const c = finiteNumber(parsed.data.c);
    const v = finiteNumber(parsed.data.v);
    if (o === null || h === null || l === null || c === null) continue;
    const { t, T } = parsed.data;
    if (v === null || v < 0 || l <= 0 || h < Math.max(o,c) || l > Math.min(o,c) ||
        t > now || T <= t || Math.abs(T - t - interval) > 1) continue;
    out.set(t, {
      time: parsed.data.t,
      closeTime: parsed.data.T,
      ...(T > now ? { observedAt: now } : {}),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v,
      trades: parsed.data.n,
    });
  }
  return [...out.values()].sort((a, b) => a.time - b.time).slice(-150);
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
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchSp500MarketData(
  now = Date.now(),
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  previous?: Sp500MarketSnapshot,
): Promise<Sp500MarketSnapshot> {
  if (signal?.aborted) return previous ?? emptyMarket();
  const { last } = nySession(now);
  const refreshCandles = !previous?.candlesAt || now - previous.candlesAt >= 60_000 ||
    previous.candlesAt < last.open;
  const candles = async (interval: string, step: number, startTime: number, endTime: number, saved?: Sp500Candle[]) => {
    if (!refreshCandles && saved?.length) return saved;
    const result = await postHyperliquid({
      type: "candleSnapshot", req: { coin: SP500_FEED_COIN, interval, startTime, endTime },
    }, fetcher, signal).catch(() => null);
    const points = parseCandles(result, now, step);
    return points.length ? points : saved ?? [];
  };
  const [ctxRes, candles5m, candles15m, candles1h] = await Promise.all([
    postHyperliquid({ type: "metaAndAssetCtxs", dex: "xyz" }, fetcher, signal).catch(() => null),
    candles("5m", 300000, last.open, Math.min(now, last.close - 1), previous?.candles5m),
    candles("15m", 900000, now - 86400000, now, previous?.candles15m),
    candles("1h", 3600000, now - 5 * 86400000, now, previous?.candles1h),
  ]);

  let markPx: number | null = null;
  let prevDayPx: number | null = null;
  let dayNtlVlm: number | null = null;
  let openInterest: number | null = null;
  let fundingRate: number | null = null;

  if (Array.isArray(ctxRes) && ctxRes.length >= 2) {
    const meta = ctxRes[0] as { universe?: Array<{ name?: string; isDelisted?: boolean }> };
    const ctxs = ctxRes[1] as Array<Record<string, unknown>>;
    const universe = Array.isArray(meta?.universe) ? meta.universe : [];
    const idx = universe.findIndex((u) => u?.name === SP500_FEED_COIN && !u.isDelisted);
    if (idx >= 0 && Array.isArray(ctxs) && ctxs[idx]) {
      const ctx = ctxs[idx];
      markPx = finiteNumber(ctx.markPx);
      prevDayPx = finiteNumber(ctx.prevDayPx);
      dayNtlVlm = finiteNumber(ctx.dayNtlVlm);
      openInterest = finiteNumber(ctx.openInterest);
      fundingRate = finiteNumber(ctx.funding);
    }
  }

  const updated = candles5m !== previous?.candles5m || candles15m !== previous?.candles15m ||
    candles1h !== previous?.candles1h;
  const candlesAt = updated ? now : previous?.candlesAt;
  const series = { candles5m, candles15m, candles1h, candlesAt };
  if (markPx === null || markPx <= 0) {
    const latest = [...candles5m, ...candles15m, ...candles1h]
      .filter(c => c.closeTime <= now && c.observedAt == null)
      .sort((a, b) => b.closeTime - a.closeTime)[0];
    if (previous?.markPx != null && (!latest || (previous.sourceAt ?? 0) >= latest.closeTime))
      return { ...previous, ...series };
    return { ...emptyMarket(), ...series, markPx: latest?.close ?? null,
      sourceAt: latest?.closeTime ?? null, quoteType: "candle" };
  }
  if (dayNtlVlm !== null && dayNtlVlm < 0) dayNtlVlm = null;
  if (openInterest !== null && openInterest < 0) openInterest = null;
  if (prevDayPx !== null && prevDayPx <= 0) prevDayPx = null;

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
    sourceAt: now,
    quoteType: "mark",
    ...series,
  };
}

function emptyPool(): RwaPoolSnapshot {
  return {
    cashRaw: null,
    bankrollAvailableRaw: null,
    totalQueuedRaw: null,
    queuePendingCount: null,
    sideBucketRaw: null,
    trackedLpRaw: null,
    openPositionCount: null,
    longOiRaw: null,
    shortOiRaw: null,
    totalOiRaw: null,
  };
}

function emptySeedRaise(): SeedRaiseSnapshot {
  return {
    state: "Unknown",
    openedAt: null,
    closesAt: null,
    launchedAt: null,
    publicRaisedRaw: null,
    contributors: null,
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

function extractOi(house: z.infer<typeof rwaHouseSchema> | null, now: number, symbol: string) {
  if (!house) return null;
  const sourceAt = house.sourceAsOfMs ?? house.head[0];
  if (house.sourceAsOfMs != null && house.head.length && house.head[0] !== sourceAt) return null;
  if (sourceAt == null || !Number.isSafeInteger(sourceAt) || sourceAt < 0 || sourceAt > now + 30000) return null;
  const series = house.heads?.["1000"];
  let long: number | null, short: number | null;
  if (series) {
    // Today's response has named one-second columns, without a head legend.
    // Both sides must refer to the very same source time.
    const bucket = Math.floor(sourceAt / 1000) * 1000;
    const i = series.timeOffsetsMs.lastIndexOf(bucket - series.baseTimeMs);
    if (i < 0) return null;
    const side = (key: string) => {
      const column = series.columns[key];
      return Array.isArray(column) && Number.isFinite(column[i]) ? column[i] as number : null;
    };
    long = side(`l_${symbol}`);
    short = side(`s_${symbol}`);
  } else {
    if (symbol !== "SP500") return null;
    const names = house.legend?.map(s => s.toLowerCase()) ?? [];
    long = house.head[names.findIndex(s => s === "l_sp500" || s === "sp500_l")];
    short = house.head[names.findIndex(s => s === "s_sp500" || s === "sp500_s")];
  }
  if (long == null || short == null || long < 0 || short < 0) return null;
  const longOiRaw = sourceUsdRaw(long), shortOiRaw = sourceUsdRaw(short);
  return {
    longOiRaw, shortOiRaw, oiSourceAt: sourceAt,
    totalOiRaw: (BigInt(longOiRaw) + BigInt(shortOiRaw)).toString(),
  };
}

function withSummary(base: RwaSnapshotResponse, summary: ProtocolSummary | undefined, receivedAt?: number) {
  const summaryAt = summary?.source?.at ?? receivedAt;
  if (!summary || summary.ok === false || !summaryAt || summaryAt < (base.summaryAt ?? 0)) return base;
  const { rwa, seedRaise: raise } = summary;
  return {
    ...base,
    summaryAt: rwa || raise ? summaryAt : base.summaryAt,
    pool: rwa ? { ...base.pool, ...rwa } : base.pool,
    seedRaise: raise ? {
      ...base.seedRaise, state: raise.state, openedAt: raise.openedAt,
      closesAt: raise.closesAt, launchedAt: raise.launchedAt ?? base.seedRaise.launchedAt,
      publicRaisedRaw: raise.publicRaisedRaw ?? null, publicAcceptedRaw: raise.publicAcceptedRaw ?? null,
    } : base.seedRaise,
  };
}

function aged(at: number | null | undefined, now: number) {
  return !at || at > now + 30000 || now - at > RWA_STALE_MS;
}

export async function refreshRwaSnapshot(
  store: Store,
  upstream: Upstream,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<RwaSnapshotResponse> {
  const [saved, summary] = await Promise.all([
    store.get<RwaSnapshotResponse>(RWA_SNAPSHOT_KEY),
    store.get<ProtocolSummary>("summary"),
  ]);
  const prior = saved?.value;
  const seed = prior?.seedRaise ?? emptySeedRaise();
  // The closed raise changes much less frequently than prices and exposure.
  const historyInterval = seed.launchedAt ? 3_600_000 : 60_000;
  const [market, house, history, activity] = await Promise.all([
    fetchSp500MarketData(now, fetcher, signal, prior?.market),
    upstream.request("/state/house/current?pool=rwa", rwaHouseSchema).catch(() => null),
    !seed.historyAt || now - seed.historyAt >= historyInterval
      ? upstream.request("/query/seed-raise/history", seedRaiseHistorySchema).catch(() => null) : null,
    !seed.activityAt || now - seed.activityAt >= 60_000
      ? upstream.request("/query/seed-raise/activity", seedRaiseActivitySchema).catch(() => null) : null,
  ]);
  if (signal?.aborted) throw new Error("RWA refresh cancelled");
  const columns = house?.heads?.["1000"]?.columns ?? {};
  const symbols = new Set(["SP500", "ANT", ...Object.keys(columns)
    .filter(key => key.startsWith("l_")).map(key => key.slice(2))]);
  const savedHeads = await store.get<NamedOi[]>(RWA_HEADS);
  const heads = new Map(savedHeads?.value.map(row => [row.instrument, row]));
  let pool = prior?.pool ?? emptyPool();
  for (const symbol of symbols) {
    const oi = extractOi(house, now, symbol);
    if (!oi) continue;
    let instrument: number;
    try { instrument = instrumentFor(symbol); } catch { continue; }
    const previous = heads.get(instrument);
    if (instrument < 2 || (previous && (previous.symbol !== symbol || previous.sourceAt > oi.oiSourceAt))) continue;
    if (!previous && heads.size >= maxMarkets - 2) continue;
    if (instrument === 2) {
      if (oi.oiSourceAt < (pool.oiSourceAt ?? 0)) continue;
      pool = { ...pool, ...oi };
    }
    const sample = {
      instrument, symbol, time: Math.floor(oi.oiSourceAt / 60000) * 60000,
      longRaw: oi.longOiRaw, shortRaw: oi.shortOiRaw, sourceBlock: null,
      sourceAt: oi.oiSourceAt, receivedAt: now,
    };
    await store.analytics.sample(sample);
    heads.set(instrument, sample);
  }
  if (heads.size) await store.put(RWA_HEADS, [...heads.values()], now);
  const seedRaise = { ...seed };
  if (history) {
    const rows = history.raised.filter(([time, value]) =>
      Number.isSafeInteger(time) && time >= 0 && time <= now + 30000 && value >= 0);
    // Column 2 is developer capital. Only column 1 matches publicRaisedRaw.
    const step = (rows.length - 1) / 299;
    seedRaise.history = (rows.length <= 300 ? rows :
      Array.from({ length: 300 }, (_, i) => rows[Math.round(step * i)]))
      .map(([time, raisedUsd]) => ({ time, raisedUsd }));
    const contributors = typeof history.contributors === "number"
      ? history.contributors : history.contributors?.at(-1)?.[1];
    if (contributors != null && Number.isSafeInteger(contributors) && contributors >= 0)
      seedRaise.contributors = contributors;
    if (history.launchedAtMs) seedRaise.launchedAt = Math.floor(history.launchedAtMs / 1000);
    seedRaise.historyAt = now;
  }
  if (activity) {
    // Protocol payout and launch events have no wallet. Keep valid wallet rows.
    seedRaise.activity = activity.flatMap(row => {
      const item = seedRaiseActivityItemSchema.safeParse(row);
      if (!item.success) return [];
      const { kind, account, timeMs, timestampMs, amountRaw, amount } = item.data;
      const time = (timeMs ?? timestampMs)!;
      if (!["contribute", "withdraw"].includes(kind) || time > now + 30000) return [];
      return [{ time, kind, account, amountRaw: (amountRaw ?? amount)! }];
    }).sort((a, b) => b.time - a.time).slice(0, 25);
    seedRaise.activityAt = now;
  }
  const snapshot = withSummary({
    receivedAt: now, stale: aged(market.sourceAt, now),
    summaryAt: prior?.summaryAt, market, pool, seedRaise,
  }, summary?.value, summary?.receivedAt);
  await store.put(RWA_SNAPSHOT_KEY, snapshot, now);
  return snapshot;
}

export async function readRwaSnapshot(store: Store, now = Date.now()): Promise<RwaSnapshotResponse> {
  // Use the saved price publication. market.read() also rebuilds every trade
  // cohort and chart sample and belongs in the collector, never in a page read.
  const [saved, summary, live] = await Promise.all([
    store.get<RwaSnapshotResponse>(RWA_SNAPSHOT_KEY),
    store.get<ProtocolSummary>("summary"),
    store.get<AssetMarketResponse>("market:2"),
  ]);
  const base = withSummary(saved?.value ?? {
    receivedAt: now, stale: true, market: emptyMarket(),
    pool: emptyPool(), seedRaise: emptySeedRaise(),
  }, summary?.value, summary?.receivedAt);
  const price = live?.value.instrument === 2 ? live.value.price : null;
  const market = { ...base.market };
  if (price && Number.isFinite(price.priceUsd) && price.priceUsd > 0 &&
      price.sourceAt > (market.sourceAt ?? 0) && !aged(price.sourceAt, now) && !aged(price.receivedAt, now)) {
    market.markPx = price.priceUsd;
    market.sourceAt = price.sourceAt;
    market.quoteType = "mid";
    const prev = market.prevDayPx;
    market.change24hPts = prev && prev > 0 ? price.priceUsd - prev : null;
    market.change24hPct = market.change24hPts !== null && prev ? market.change24hPts / prev * 100 : null;
  }
  return {
    ...base, market,
    stale: !saved || aged(saved.receivedAt, now) || aged(market.sourceAt, now) ||
      aged(base.market.sourceAt, now) || market.quoteType === "candle",
  };
}
