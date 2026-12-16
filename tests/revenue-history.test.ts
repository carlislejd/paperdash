import { describe, expect, it } from "vitest";
import { VERIFIED_TRADING_WINDOW } from "../packages/shared/src/trading-launch";
import { DAY_MS, HOUR_MS } from "../apps/web/src/lib/chart-data";
import { revenueHistory, revenueLines } from "../apps/web/src/lib/revenue-history";
import { paperEconomicsResponse } from "./e2e/fixtures";

const start = VERIFIED_TRADING_WINDOW.fromMs;
describe("staker revenue plots", () => {
  it("annualizes each observation from launch and anchors both latest coordinates to the published values", () => {
    const data = paperEconomicsResponse(start + 40 * DAY_MS);
    data.allocationCloses = [
      {time: start, value: 0}, {time: start + DAY_MS / 2, value: 10},
      {time: start + 20 * DAY_MS, value: 1000},
      {time: data.sourceAt!, value: 8888},
    ];
    const all = revenueHistory(data, "all");
    expect(all.cumulative.points.map(p => p.value)).toEqual([10, 1000, 16271]);
    const rates = [7300, 18250, 16271 * 365 / 40];
    expect(all.annualized.points.map(p => p.value)).toEqual(rates);
    expect(revenueHistory(data, "30d").annualized.points.map(p => p.value)).toEqual(rates.slice(1));
  });
  it("leaves gaps for missing, negative and reset counters and rejects unverifiable rates", () => {
    const data = paperEconomicsResponse(start + 10 * DAY_MS);
    data.allocationCloses = [0, null, 10, 5, 20, 21].map((value, i) => ({time: start + (i+1)*DAY_MS, value}));
    data.annualized.toMs = start;
    const plots = revenueHistory(data, "all");
    expect(plots.annualized.points).toEqual([]);
    expect(plots.cumulative.points.map(p => p.value)).toEqual([0,null,10,null,20,21,16271]);
    expect(revenueLines(plots.cumulative, 100, 100).map(l => l.length)).toEqual([1,1,2,1]);
  });
  it("preserves an explicit break at the current quote and ignores an invalid total", () => {
    const data = paperEconomicsResponse(start + DAY_MS);
    data.series.allocated.points = [
      {time: start + 22 * HOUR_MS, value: 2},
      {time: start + 23 * HOUR_MS, value: 3, gapBefore: true, observedToMs: data.sourceAt!},
    ];
    const chart = revenueHistory(data, "7d").cumulative;
    expect(revenueLines(chart, 100, 100).map(l => l.length)).toEqual([1, 1]);
    data.allocatedRewardsRaw = "-1";
    expect(revenueHistory(data, "7d").cumulative.points.at(-1)?.value).toBeNull();
  });
  it("uses the observed endpoint of a partial hour and never extrapolates a missing one", () => {
    const data = paperEconomicsResponse(start + DAY_MS);
    data.series.allocated.points = [
      {time: start, value: 2, partial: true, observedToMs: start + HOUR_MS / 2},
      {time: start + HOUR_MS, value: 3, partial: true},
    ];
    const plots = revenueHistory(data,"7d");
    expect(plots.annualized.points.map(p => p.value)).toEqual([2*48*365,16271*365]);
  });
});
