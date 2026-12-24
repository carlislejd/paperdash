import type { AssetMarketResponse, ProtocolSummary } from "../../../packages/shared/src/types.js";
import { referenceMarkets } from "../../../packages/shared/src/markets.js";
import { readAssets } from "./assets.js";
import { readOverview } from "./collector.js";
import { readPaperEconomics } from "./protocol-charts.js";
import type { Store } from "./store.js";

// Contract set 2: marginal PAPER for a dollar of eligible loss basis. The
// insolvency bonus applies only to credit refilling the deficit, not all losses.
export function mintState(summary: ProtocolSummary) {
  const p = summary.paper;
  const lp = p.trackedLp == null ? null : BigInt(p.trackedLp);
  const difference = (limit: string) => lp === null || limit == null ? null : (BigInt(limit) - lp).toString();
  const legacyRegime = lp === null || p.cliff == null ? null : lp < BigInt(p.cliff) ? "flat" : "tail";
  const decay = Number(p.decay), tail = Number(p.tailProgress), rate = Number(p.rate) / 1e18;
  const legacyPaperPerUsd = !legacyRegime || !Number.isFinite(rate) ? null : legacyRegime === "flat" ? rate :
    decay > 0 && tail >= 0 ? rate * (decay / (decay + tail)) ** 2 : null;
  const since = Number(summary.pools?.main.insolventSinceRaw) * 1000;
  const elapsed = summary.source.at - since;
  const u = Math.min(1, elapsed / 259200000);
  const refillMultiplier = lp === null ? null : lp >= 0n ? 1 :
    since > 0 && elapsed >= 0 ? 1 + 4 * u * (2 - u) : null;
  const supplyLinked = Number(p.rebateC36) > 0;
  const base = supplyLinked ? Number(BigInt(p.supply) * BigInt(p.rebateC36)) / 1e54 : null;
  const legacy = !summary.pools && p.rebateC36 == null;
  return {
    lp: { trackedRaw: p.trackedLp ?? null, capRaw: p.cap ?? null, cliffRaw: p.cliff ?? null,
      toCapRaw: difference(p.cap), toCliffRaw: difference(p.cliff), queueDebtRaw: summary.balances.queue,
      rwaQueueDebtRaw: summary.rwa?.totalQueuedRaw ?? null },
    mint: { model: supplyLinked ? "supply-linked" : legacy ? "legacy" : null,
      legacyRegime, legacyPaperPerUsd, basePaperPerUsd: base, refillMultiplier,
      effectivePaperPerUsd: legacy ? legacyPaperPerUsd : base !== null && refillMultiplier !== null ? base * refillMultiplier : null },
  };
}

export async function readRegime(store: Store) {
  const [overview, economics, index] = await Promise.all([readOverview(store), readPaperEconomics(store), readAssets(store)]);
  const { summary, status } = overview;
  const snapshots = await store.getMany<AssetMarketResponse>(index.assets.map(a => `market:${a.instrument}`));
  const now = Date.now();
  const delayed = (at?: number | null) => !at || Math.abs(now - at) > 30000;
  const assets = index.assets.map(({ instrument, symbol, oiSourceAt, openInterest }) => {
    const feed = referenceMarkets.find(m => m.instrument === instrument && m.symbol === symbol)?.feedCoin ?? null;
    const saved = snapshots[`market:${instrument}`];
    const quote = feed && saved?.value.symbol === symbol ? saved.value.price : null;
    const oiAt = oiSourceAt ?? index.sourceAt;
    return { instrument, symbol, ...openInterest, oiSourceAt: oiAt, oiStale: delayed(oiAt),
      feed, priceUsd: quote?.priceUsd ?? null, priceSourceAt: quote?.sourceAt ?? null,
      priceStale: !quote || delayed(quote.sourceAt) || delayed(quote.receivedAt) || delayed(saved?.receivedAt) };
  });
  const state = summary && summary.ok ? mintState(summary) : null;
  const staking = { participationBps: economics.stakeRatioBps, yield: economics.stakingYield ?? null,
    sourceAt: economics.sourceAt, onchainAt: economics.onchain?.sourceAt ?? null,
    stale: economics.stale || economics.onchain?.stale !== false };
  return { asOf: now, sourceAt: status.sourceAt, summaryStale: status.stale || !state,
    stale: !state || state.mint.effectivePaperPerUsd == null || status.stale || staking.stale ||
      index.stale || !assets.length || assets.some(a => a.oiStale || a.priceStale),
    lp: state?.lp ?? null, mint: state?.mint ?? null, staking, stream: status.stream,
    assetsStale: index.stale, historyGap: index.freshness?.historyGap ?? null, assets };
}
