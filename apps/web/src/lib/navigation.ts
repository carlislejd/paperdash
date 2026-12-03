import type { LeaderboardResponse } from "../../../../packages/shared/src/types";

export type DashboardView =
  | "overview"
  | "wallets"
  | "assets"
  | "leaderboard"
  | "following"
  | "liquidations";

export function readDashboardRoute(search: string) {
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  const view: DashboardView =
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
  return { view, metric, asset: params.get("asset") === "1" ? 1 : 0 };
}
