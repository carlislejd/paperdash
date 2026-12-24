import { marketParam } from "../../../../packages/shared/src/markets";
import type { LeaderboardResponse } from "../../../../packages/shared/src/types";

export type DashboardView =
  | "overview"
  | "sp500"
  | "wallets"
  | "assets"
  | "leaderboard"
  | "following"
  | "liquidations";

export function readDashboardRoute(search: string) {
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  const view: DashboardView =
    requested === "sp500" ||
    requested === "wallets" ||
    requested === "assets" ||
    requested === "leaderboard" ||
    requested === "liquidations" ||
    requested === "following"
      ? requested
      : "overview";
  const rank = params.get("metric");
  const metric: LeaderboardResponse["metric"] =
    view === "leaderboard" && (rank === "paper" || rank === "volume" || rank === "trades")
      ? rank : "pnl";
  const assetParam = params.get("asset");
  const asset = marketParam(assetParam) ? Number(assetParam) : 0;
  return { view, metric, asset };
}
