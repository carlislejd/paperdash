import { markets } from "./instruments.js";
import { isMarketId } from "../../../packages/shared/src/markets.js";
import type {
  LiquidationTotals,
  LiquidationsResponse,
} from "../../../packages/shared/src/types.js";
import type { Store } from "./store.js";
import type { LiquidationsStore } from "./liquidations-store.js";
import { snapshotPanelRevision, type PanelPublication } from "./panel-revisions.js";

type LiquidationsContext = Store & { liquidations: LiquidationsStore };
const key = (instrument?: number) => `liquidations:${instrument ?? "all"}`;
const zero = (): LiquidationTotals => ({
  count: 0,
  longCount: 0,
  shortCount: 0,
  notionalUsd: 0,
});
function empty(now: number): LiquidationsResponse {
  return {
    items: [],
    nextCursor: null,
    stats: { hour: zero(), day: zero() },
    windowTo: now,
    receivedAt: null,
    stale: true,
    coverage: {
      source: "retained-public-observations",
      partial: true,
      identityAmbiguous: true,
      projectionBackfillComplete: false,
      observedFrom: null,
      latestObservedAt: null,
    },
  };
}
export async function refreshLiquidations(
  store: LiquidationsContext,
  now = Date.now(),
): Promise<PanelPublication[]> {
  const publications: PanelPublication[] = [];
  const listings = (await markets(store)).map(({ instrument, symbol }) => ({ instrument, symbol }));
  for (const instrument of [undefined, ...listings.map(m => m.instrument)]) {
    const [stats, page] = await Promise.all([
      store.liquidations.stats(instrument, now),
      store.liquidations.page(instrument, undefined, now),
    ]);
    const response: LiquidationsResponse = {
      ...page,
      markets: listings,
      stats: { hour: stats.hour, day: stats.day },
      hourly: stats.hourly,
      windowTo: now,
      receivedAt: now,
      stale: false,
      coverage: stats.coverage,
    };
    if (instrument === undefined) {
      const { items: _items, nextCursor: _cursor, hourly: _hourly, ...summary } = response;
      response.panelRevision = snapshotPanelRevision(summary);
    }
    await store.put(key(instrument), response, now);
    if (instrument === undefined) {
      publications.push({
        key: "liquidation-stats",
        revision: response.panelRevision!,
        receivedAt: now,
        // A last observed trade is not a complete protocol publication clock.
        sourceAt: null,
        stale: response.stale,
        freshUntil: now + 15000,
      });
    }
  }
  return publications;
}
export async function readLiquidations(
  store: LiquidationsContext,
  instrument?: number,
  cursor?: string,
  now = Date.now(),
): Promise<LiquidationsResponse> {
  if (instrument !== undefined && !isMarketId(instrument))
    throw new Error("Unknown liquidation instrument");
  const [saved, heartbeat, overview] = await Promise.all([
    store.get<LiquidationsResponse>(key(instrument)),
    store.get<{ at: number; errors?: Record<string, string> }>(
      "collector-heartbeat",
    ),
    store.get<{ status: { stream: string } }>("overview"),
  ]);
  const base = saved?.value ?? empty(now);
  const page = cursor
    ? await store.liquidations.page(instrument, cursor, now)
    : null;
  const errors = heartbeat?.value.errors;
  const delayed =
    !heartbeat ||
    now - heartbeat.value.at > 30000 ||
    heartbeat.value.at > now + 30000 ||
    overview?.value.status.stream !== "connected" ||
    Boolean(errors?.stream || errors?.recent);
  const stale =
    !saved ||
    now - saved.receivedAt > 15000 ||
    saved.receivedAt > now + 30000 ||
    delayed ||
    Boolean(errors?.liquidations || errors?.["liquidations-backfill"]);
  return {
    ...base,
    ...(page ?? {}),
    stale,
    ...(stale
      ? {
          error: saved
            ? "Liquidation observations are delayed."
            : "Waiting for the first liquidation snapshot.",
        }
      : {}),
  };
}
