import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore, type Store } from "../src/store.js";
import { readRwaSnapshot, refreshRwaSnapshot, RWA_SNAPSHOT_KEY } from "../src/rwa.js";
import { refreshMarkets } from "../src/market.js";
import { readAssets, refreshAssetAnalytics } from "../src/assets.js";
import type { Upstream } from "../src/upstream.js";

const now = 1_796_900_000_000;
const stores: Store[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
  vi.restoreAllMocks();
});

async function memory() {
  const store = await createStore({ memory: true, databaseUrl: "" });
  stores.push(store);
  return store;
}

function mockFetcher(bodyMap: Record<string, unknown>): typeof fetch {
  return vi.fn(async (_url, init) => {
    const reqBody = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const key =
      reqBody.type === "candleSnapshot"
        ? `candle:${reqBody.req?.interval}`
        : String(reqBody.type);
    const payload = bodyMap[key];
    if (payload === undefined) {
      return new Response("not found", { status: 404 });
    }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

function mockUpstream(responses: Record<string, unknown>): Upstream {
  return {
    request: vi.fn(async (path: string, schema) => {
      if (path in responses) return schema.parse(responses[path]);
      throw new Error(`Unexpected upstream path: ${path}`);
    }),
  } as unknown as Upstream;
}

describe("RWA & S&P 500 snapshot collector", () => {
  it("ingests Hyperliquid xyz:SP500 market/candles + Papertrade RWA pool and seed raise", async () => {
    const store = await memory();
    await store.put(
      "summary",
      {
        rwa: {
          cashRaw: "250000000000000000000000",
          bankrollAvailableRaw: "240000000000000000000000",
          totalQueuedRaw: "10000000000000000000000",
          queuePendingCount: 3,
          sideBucketRaw: "5000000000000000000000",
          trackedLpRaw: "250000000000000000000000",
          openPositionCount: 4,
        },
        seedRaise: {
          state: "Open",
          openedAt: 1796800000,
          closesAt: 1797200000,
          launchedAt: null,
          publicRaisedRaw: "185000000000000000000000",
        },
      },
      now,
    );

    const fetcher = mockFetcher({
      metaAndAssetCtxs: [
        { universe: [{ name: "xyz:TSLA" }, { name: "xyz:SP500" }] },
        [
          { markPx: "400.0" },
          {
            markPx: "7050.5",
            oraclePx: "7049.8",
            prevDayPx: "7000.0",
            funding: "0.0000125",
            openInterest: "1234.5",
            dayNtlVlm: "98765432.1",
          },
        ],
      ],
      "candle:5m": [
        { t: now - 300_000, T: now, o: "7040", h: "7052", l: "7038", c: "7050.5", v: "120" },
      ],
      "candle:15m": [
        { t: now - 900_000, T: now, o: "7020", h: "7055", l: "7018", c: "7050.5", v: "340" },
      ],
      "candle:1h": [
        { t: now - 3_600_000, T: now, o: "7000", h: "7055", l: "6995", c: "7050.5", v: "1200" },
      ],
    });

    const upstream = mockUpstream({
      "/state/house/current?pool=rwa": {
        legend: ["t", "l_sp500", "s_sp500"],
        head: [now, 45000, 15000],
      },
      "/query/seed-raise/history": {
        launchedAtMs: null,
        raised: [
          [1796810000000, 100000, 0],
          [1796820000000, 185000, 5000],
        ],
        contributors: 29,
      },
      "/query/seed-raise/activity": [
        {
          timeMs: now - 60_000,
          kind: "contribute",
          account: "0xAbCdEf0123456789012345678901234567890123",
          amount: "5000000000000000000000",
        },
      ],
    });

    const snap = await refreshRwaSnapshot(store, upstream, now, fetcher);
    expect(snap.stale).toBe(false);
    expect(snap.market.markPx).toBe(7050.5);
    expect(snap.market.change24hPts).toBeCloseTo(50.5, 4);
    expect(snap.market.change24hPct).toBeCloseTo((50.5 / 7000) * 100, 4);
    expect(snap.market.candles5m).toHaveLength(1);
    expect(snap.market.candles15m).toHaveLength(1);
    expect(snap.market.candles1h).toHaveLength(1);

    expect(snap.pool.openPositionCount).toBe(4);
    expect(snap.pool.longOiRaw).toBe("45000000000000000000000");
    expect(snap.pool.shortOiRaw).toBe("15000000000000000000000");
    expect(snap.pool.totalOiRaw).toBe("60000000000000000000000");

    expect(snap.seedRaise.state).toBe("Open");
    expect(snap.seedRaise.contributors).toBe(29);
    expect(snap.seedRaise.history).toHaveLength(2);
    expect(snap.seedRaise.activity[0].account).toBe(
      "0xabcdef0123456789012345678901234567890123",
    );

    const stored = await store.get(RWA_SNAPSHOT_KEY);
    expect(stored).not.toBeNull();
  });

  it("reads named RWA columns and preserves zero, missing data and anonymous events", async () => {
    const store = await memory();
    const upstream = mockUpstream({
      "/state/house/current?pool=rwa": {
        ok: true, sourceAsOfMs: now - 389, head: [now - 389,100,0,0,123,456],
        heads: { "1000": { baseTimeMs: now - 2000, timeOffsetsMs: [0,1000],
          columns: { l_SP500: [99,0], s_SP500: [88,12.25], l_ANT: [0,2], s_ANT: [0,3], l_NEW1: [0,0], s_NEW1: [0,6], l_ORPHAN: [0,2] } } },
      },
      "/query/seed-raise/history": { raised: [[now, 12, 9]], contributors: 1 },
      "/query/seed-raise/activity": [
        { kind: "payout", account: null, timeMs: now, amount: "15" },
        { kind: "withdraw", account: "0x" + "A".repeat(40), timeMs: now, amount: "125" },
      ],
    });
    const fetcher = mockFetcher({});
    const snap = await refreshRwaSnapshot(store, upstream, now, fetcher);
    expect(snap.pool).toMatchObject({ longOiRaw: "0", totalOiRaw: "12250000000000000000", oiSourceAt: now - 389 });
    expect(snap.seedRaise.history[0].raisedUsd).toBe(12);
    expect(snap.seedRaise.activity.map(a => a.kind)).toEqual(["withdraw"]);
    await refreshAssetAnalytics(store, now);
    const { assets } = await readAssets(store, now);
    expect(assets.map(a => a.symbol)).toEqual(["SP500", "ANT", "NEW1"]);
    expect(assets[1].openInterest.totalRaw).toBe("5000000000000000000");
    expect(assets[2].openInterest.longRaw).toBe("0");
    await refreshMarkets(store, now);
    expect((await store.get(`market:${assets[2].instrument}`))?.value).toMatchObject({ symbol: "NEW1", price: null });
    const asset = assets.find(a => a.instrument === 2);
    expect(asset?.openInterest).toMatchObject({ longSharePct: 0, shortSharePct: 100 });
    expect(asset?.history.at(-1)?.sourceAt).toBe(now - 389);
    const fallback = await refreshRwaSnapshot(store, mockUpstream({}), now + 20000, fetcher);
    expect(fallback.pool).toEqual(snap.pool);
    expect(fallback.market.sourceAt).toBeNull();
    expect((await readRwaSnapshot(await memory(), now)).pool.totalOiRaw).toBeNull();
  });

  it("overlays fresher live BBO quotes on readRwaSnapshot and preserves last good state on upstream failure", async () => {
    const store = await memory();
    const initialFetcher = mockFetcher({
      metaAndAssetCtxs: [
        { universe: [{ name: "xyz:SP500" }] },
        [{ markPx: "7000.0", prevDayPx: "6950.0", openInterest: "100", dayNtlVlm: "1000000" }],
      ],
      "candle:5m": [],
      "candle:15m": [],
      "candle:1h": [],
    });
    const failingUpstream = mockUpstream({});

    await refreshRwaSnapshot(store, failingUpstream, now, initialFetcher);

    // Push a fresher live WS quote for instrument 2 (xyz:SP500)
    await store.market.quote({
      instrument: 2,
      priceUsd: 7025.0,
      sourceAt: now + 5_000,
      receivedAt: now + 5_000,
    });

    await refreshMarkets(store, now + 5_500);
    const scans = vi.spyOn(store.market, "read");
    const read = await readRwaSnapshot(store, now + 6_000);
    expect(scans).not.toHaveBeenCalled();
    expect(read.stale).toBe(false);
    expect(read.market.markPx).toBe(7025.0);
    expect(read.market.change24hPts).toBeCloseTo(75.0, 4);

    // Subsequent failing refresh preserves previous good market price
    const failingFetcher = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const afterFail = await refreshRwaSnapshot(
      store,
      failingUpstream,
      now + 10_000,
      failingFetcher,
    );
    expect(afterFail.market.markPx).toBe(7000.0);
    expect(afterFail.market.sourceAt).toBe(now);
    await refreshRwaSnapshot(store, failingUpstream, now + 200_000, failingFetcher);
    expect((await readRwaSnapshot(store, now + 200_001)).stale).toBe(true);
  });
});
