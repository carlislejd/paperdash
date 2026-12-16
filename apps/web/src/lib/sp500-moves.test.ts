import { describe, expect, it } from "vitest";
import {
  analyzeSp500Moves,
  buildSp500Series,
  formatImpulseSpan,
  formatSignedPct,
  formatSignedPts,
  formatSp500Price,
  getNyMarketClock,
} from "./sp500-moves";
import type {
  AssetMarketResponse,
  RwaSnapshotResponse,
} from "../../../../packages/shared/src/types";

describe("sp500-moves analytics engine", () => {
  it("computes range, net change, max drawdown/rally, and sharpest impulse burst", () => {
    const base = Date.UTC(2026, 11, 11, 14, 30, 0); // 09:30 ET NY open
    const step = 15 * 60_000;
    const prices = [7000, 7010, 7004, 6980, 6995, 7035, 7060, 7048];
    const points = prices.map((price, idx) => ({
      time: base + idx * step,
      price,
      high: price + 2,
      low: price - 2,
    }));

    const analysis = analyzeSp500Moves(points);
    expect(analysis).not.toBeNull();
    expect(analysis!.openPrice).toBe(7000);
    expect(analysis!.latestPrice).toBe(7048);
    expect(analysis!.netPts).toBeCloseTo(48, 6);
    expect(analysis!.netPct).toBeCloseTo((48 / 7000) * 100, 4);

    expect(analysis!.high.price).toBe(7062);
    expect(analysis!.low.price).toBe(6978);
    expect(analysis!.rangePts).toBeCloseTo(84, 6);
    expect(analysis!.rangePositionPct).toBeGreaterThan(80);
    expect(analysis!.rangePositionPct).toBeLessThan(90);

    // Peak 7010 -> trough 6980 => drawdown 30 pts
    expect(analysis!.maxDrawdownPts).toBeCloseTo(30, 6);
    // Trough 6980 -> peak 7060 => rally 80 pts
    expect(analysis!.maxRallyPts).toBeCloseTo(80, 6);

    // Biggest impulse within <=3 steps: 6980 (idx 3) -> 7060 (idx 6) = +80 pts in 45m
    expect(analysis!.biggestImpulse).not.toBeNull();
    expect(analysis!.biggestImpulse!.direction).toBe("up");
    expect(analysis!.biggestImpulse!.deltaPts).toBeCloseTo(80, 6);
    expect(formatImpulseSpan(analysis!.biggestImpulse!)).toBe("45m");
  });

  it("overlays fresher live BBO mark onto candle series in buildSp500Series", () => {
    const base = Date.UTC(2026, 11, 11, 15, 0, 0);
    const rwa: RwaSnapshotResponse = {
      receivedAt: base + 1_000,
      stale: false,
      market: {
        symbol: "SP500",
        displayName: "S&P 500",
        feedCoin: "xyz:SP500",
        instrument: 2,
        markPx: 7020,
        prevDayPx: 7000,
        change24hPts: 20,
        change24hPct: 0.2857,
        fundingRate: 0,
        openInterest: 100,
        dayNtlVlm: 5_000_000,
        sourceAt: base,
        candles5m: [],
        candles15m: [
          {
            time: base - 900_000,
            closeTime: base,
            open: 7000,
            high: 7022,
            low: 6998,
            close: 7020,
            volume: 10,
            trades: 5,
          },
        ],
        candles1h: [],
      },
      pool: {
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
      },
      seedRaise: {
        state: "Open",
        openedAt: null,
        closesAt: null,
        launchedAt: null,
        publicRaisedRaw: "0",
        contributors: 0,
        history: [],
        activity: [],
      },
    };

    const mockLive = {
      instrument: 2,
      symbol: "SP500",
      points: [{ time: base + 60_000, priceUsd: 7031.5 }],
      trades: [],
      price: {
        priceUsd: 7031.5,
        sourceAt: base + 60_000,
        receivedAt: base + 60_000,
      },
      receivedAt: base + 60_000,
      stale: false,
    } as unknown as AssetMarketResponse;

    const series = buildSp500Series(rwa, mockLive, "24h", base + 60_000);

    expect(series).toHaveLength(2);
    expect(series[1].price).toBe(7031.5);

    rwa.market.candles15m[0].closeTime = base - 1;
    const sameTime = { ...mockLive, price: { ...mockLive.price!, sourceAt: base } };
    const aligned = buildSp500Series(rwa, sameTime, "24h", base);
    expect(aligned).toHaveLength(1);
    expect(aligned[0]).toMatchObject({ time: base, price: 7031.5, high: 7031.5, low: 6998 });
  });

  it("identifies NY regular trading hours vs pre-market/after-hours/weekend", () => {
    // Fri Dec 11, 2026 11:00 AM EST = 16:00 UTC -> OPEN
    const openClock = getNyMarketClock(Date.UTC(2026, 11, 11, 16, 0, 0));
    expect(openClock.isOpen).toBe(true);
    expect(openClock.state).toBe("open");

    // Fri Dec 11, 2026 08:00 AM EST = 13:00 UTC -> PRE-MARKET
    const preClock = getNyMarketClock(Date.UTC(2026, 11, 11, 13, 0, 0));
    expect(preClock.isOpen).toBe(false);
    expect(preClock.state).toBe("premarket");

    // Sat Dec 12, 2026 16:00 UTC -> WEEKEND
    const weekendClock = getNyMarketClock(Date.UTC(2026, 11, 12, 16, 0, 0));
    expect(weekendClock.isOpen).toBe(false);
    expect(weekendClock.state).toBe("weekend");
  });

  it("formats S&P 500 prices and signed deltas cleanly", () => {
    expect(formatSp500Price(7047.25)).toBe("$7,047.25");
    expect(formatSp500Price(null)).toBe("—");
    expect(formatSignedPts(42.34)).toBe("+42.34 pts");
    expect(formatSignedPts(-15.8)).toBe("−15.80 pts");
    expect(formatSignedPct(1.234)).toBe("+1.23%");
    expect(formatSignedPct(-0.456)).toBe("−0.46%");
  });
});

describe("NYSE reference windows", () => {
  it("aligns the opening bell across DST, holidays and early closes", () => {
    const clock = (date: string) => getNyMarketClock(Date.parse(date));
    expect(clock("2026-03-09T12:30:42Z").lastSessionOpenMs).toBe(Date.parse("2026-03-06T14:30:00Z"));
    expect(clock("2026-03-09T13:30:42Z").lastSessionOpenMs).toBe(Date.parse("2026-03-09T13:30:00Z"));
    expect(clock("2026-12-24T18:00:00Z").isOpen).toBe(false);
    expect(clock("2026-12-25T15:30:00Z").state).toBe("holiday");
    expect(clock("2026-12-28T12:00:00Z").lastSessionOpenMs).toBe(Date.parse("2026-12-24T14:30:00Z"));
  });

  it("does not substitute old candles for live quotes or a new session", () => {
    const now = Date.parse("2026-12-16T14:42:00Z");
    const open = Date.parse("2026-12-16T14:30:00Z");
    const candles5m = [-1,0,1].map(i => ({
      time: open + i*300000, closeTime: open + (i+1)*300000 - 1,
      open: 7000+i, high: 7010, low: 6900, close: 7001+i, volume: 1, trades: 1,
    }));
    const rwa = {
      receivedAt: now,
      market: { candles5m, candles15m: [], candles1h: [], markPx: 7003, sourceAt: now },
    };
    const session = buildSp500Series(rwa, null, "session", now);
    expect(session.map(p => p.price)).toEqual([7000,7001,7002,7003]);
    expect(analyzeSp500Moves(session, now)?.sessionOpenPrice).toBe(7000);
    expect(buildSp500Series(rwa,null,"live",now)).toEqual([]);
    expect(buildSp500Series(rwa,null,"session",now+86400000)).toEqual([]);
    expect(buildSp500Series(rwa,null,"24h",now)).toEqual([]);
  });

  it("does not report an impulse across a disconnected stream", () => {
    const now = Date.parse("2026-12-16T16:00:00Z");
    const points = [6900,6902,6950,6951].map((priceUsd, i) => ({
      time: now - (3-i)*5000, priceUsd, gapBefore: i === 2,
    }));
    const series = buildSp500Series(null,{instrument:2, price:null,points},"live",now);
    const impulse = analyzeSp500Moves(series, now)!.biggestImpulse!;
    expect(impulse.deltaPts).toBe(2);
    expect(formatImpulseSpan(impulse)).toBe("5s");
  });
});
