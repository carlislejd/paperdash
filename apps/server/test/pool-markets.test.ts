import { expect, it } from "vitest";
import { normalizeTrade, summarySchema } from "../src/schemas.js";
import { decodeMarketQuote } from "../src/market-feed.js";
import { HYPEREVM_DEPLOYMENT } from "../src/hyperevm.js";

const trade = (instrument: string, instrumentId: number) => normalizeTrade({
  instrument, instrumentId, ts: 1800000000000, wallet: `0x${"1".repeat(40)}`,
  kind: "open", notionalUsd: 1, leverage: 2, entry: 30, side: "long", pnlUsd: null,
}, "public-stream");
it("keeps stable symbols through daily ID reuse and isolates unmapped feeds", () => {
  expect(trade("ANT", 12).instrument).toBe(3);
  expect(trade("SP500", 12).instrument).toBe(2);
  const other = trade("new1", 13);
  expect(other.instrument).toBeGreaterThan(3);
  expect(other.instrument).toBe(trade("NEW1", 99).instrument);
  expect(other).toMatchObject({ symbol: "NEW1" });
  expect(() => trade("bad/path", 1)).toThrow();
  const bbo = { time: 900, bbo: [{ px: "100" }, { px: "102" }] };
  expect(decodeMarketQuote({ ...bbo, coin: "xyz:ANT" }, 900)).toMatchObject({ instrument: 3, priceUsd: 101 });
  expect(decodeMarketQuote({ ...bbo, coin: "xyz:NEW1" }, 900)).toBeNull();
});
const pool = { cashRaw: "4", bankrollAvailableRaw: "3", totalQueuedRaw: "8",
  queuePendingCount: 1, sideBucketRaw: "1", trackedLpRaw: "-4",
  insolventSinceRaw: "100", openPositionCount: 2 };
const summary = {
  ok: true, source: { block: "100", at: 1800000000000 }, balances: { tvl: "50", margin: "6" },
  paper: { supply: "5", staked: "4", reserve: "20" }, fees: { pending: "0", lifetime: "900" },
  activity: { open: 3, volume: "500" }, pools: { main: pool, rwa: { ...pool, trackedLpRaw: "9" } },
};
it("keeps main cash, side bucket and tracked LP distinct from staking reserve and RWA", () => {
  const value = summarySchema.parse(summary);
  expect(value).toMatchObject({ balances: { lp: "4", queue: "8", reserve: "1" },
    paper: { trackedLp: "-4", reserve: "20" }, rwa: summary.pools.rwa, pools: summary.pools });
  expect(summarySchema.safeParse({ ...summary, pools: { rwa: pool } }).success).toBe(false);
  expect(summarySchema.safeParse({ ...summary, pools: { main: { ...pool, totalQueuedRaw: "-1" } } }).success).toBe(false);
  const legacy = { ...summary, pools: undefined, balances: { ...summary.balances, lp: "4", reserve: "1", queue: "0" } };
  expect(summarySchema.parse(legacy).balances).toEqual(legacy.balances);
});

it("pins the independently verified staking implementation and runtime", () => {
  expect(HYPEREVM_DEPLOYMENT).toMatchObject({
    stakingImplementation: "0xff6be317a7dc7ac8f6016b2ee9031f6109db339d",
    stakingCodeSha256: "b362fc57ff569dc2fea47183d1241567a2e308116496aeb39d51ec3d5e4ae304",
  });
});
