import { it, expect } from "vitest";
import { readOverview } from "../src/collector.js";
import { mintState } from "../src/agent-regime.js";
import { buildApi } from "../src/api.js";
import { createStore } from "../src/store.js";
import { summarySchema } from "../src/schemas.js";
import { readFileSync } from "node:fs";

it("publishes discovery and GET-only, honest regime data without making upstream requests", async () => {
  const store = await createStore({ memory: true, databaseUrl: "" });
  const now = Date.now();
  const pool = { cashRaw: "400", bankrollAvailableRaw: "300", totalQueuedRaw: "80", queuePendingCount: 1,
    sideBucketRaw: "0", trackedLpRaw: "-4", insolventSinceRaw: String(Math.floor(now/1000)-259200), openPositionCount: 2 };
  const summary = summarySchema.parse({
    source: { block: "110", at: now }, balances: { tvl: "500", margin: "60" },
    paper: { supply: "1000000000000000000000000000", staked: "4", cap: "500", cliff: "200", rebateC36: "1000000000000000000000000000", rate: "100000000000000000000", decay: "100", tailProgress: "100" },
    fees: { pending: "0", lifetime: "900" }, activity: { open: 3, volume: "500" }, pools: { main: pool, rwa: pool },
  });
  expect(mintState({ ...summary, paper: { ...summary.paper, trackedLp: "200" } }).mint)
    .toMatchObject({ legacyRegime: "tail", legacyPaperPerUsd: 25, effectivePaperPerUsd: 1 });
  await store.put("overview", { summary, status: { sourceAt: now, receivedAt: now, stale: false, stream: "connected" } }, now);
  await store.put("rwa-oi", [{ instrument: 3, symbol: "ANT", longRaw: "7", shortRaw: "9", sourceAt: now, receivedAt: now }], now);
  const app = await buildApi(store, undefined, undefined, { logger: false });
  const path = "/api/agent/regime";
  try {
    const res = await app.inject(path);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ stale: true, lp: { trackedRaw: "-4", toCapRaw: "504", queueDebtRaw: "80" },
      mint: { model: "supply-linked", legacyRegime: "flat", refillMultiplier: 5, effectivePaperPerUsd: 5 },
      staking: { participationBps: null, stale: true },
      assets: [{ instrument: 3, symbol: "ANT", totalRaw: "16", feed: "xyz:ANT", priceUsd: null, priceStale: true }],
    });
    expect((await app.inject({ method: "POST", url: path })).statusCode).toBe(404);
    const api = JSON.parse(readFileSync("apps/web/public/openapi.json", "utf8"));
    expect(Object.keys(api.paths[path])).toEqual(["get"]);
    expect(readFileSync("apps/web/public/llms.txt", "utf8")).toContain(path);
  } finally { await app.close(); await store.close(); }
});

it("keeps summary expiry, stream heartbeat and historical coverage distinct", async () => {
  const store = await createStore({ memory: true, databaseUrl: "" });
  const now = Date.now();
  try {
    const snapshot = { status: { receivedAt: now - 60000, sourceAt: now - 60000, stream: "connected", stale: false, message: "trade-ingestion-gap: coverage incomplete" } };
    await store.put("overview", snapshot, now - 60000);
    expect((await readOverview(store)).status).toMatchObject({ stale: true, stream: "disconnected" });
    await store.put("overview", snapshot, now);
    expect((await readOverview(store)).status).toMatchObject({ stale: true, stream: "connected", message: snapshot.status.message });
  } finally { await store.close(); }
});
