import type { PaperEconomicsResponse } from "../../../../packages/shared/src/types";
import { VERIFIED_TRADING_WINDOW } from "../../../../packages/shared/src/trading-launch";
import { allocationRateForDisplay } from "./allocation-rate";
import { DAY_MS, HOUR_MS, validChartTime, type ChartPoint, type ChartRange } from "./chart-data";
import { rawToNumber } from "./format";

export type RevenueWindow = "7d" | "30d" | "all";
export type RevenueChart = {
  points: ChartPoint[];
  range: ChartRange;
  bucketMs: number;
};

export function allocationTotal(raw: string | null | undefined) {
  return typeof raw === "string" && /^(0|[1-9]\d{0,77})$/.test(raw) ? raw : null;
}

export function revenueHistory(data: PaperEconomicsResponse | null, window: RevenueWindow) {
  const rate = allocationRateForDisplay(data);
  const total = rawToNumber(allocationTotal(data?.allocatedRewardsRaw));
  const source = data?.sourceAt;
  const to = validChartTime(source) ? source : Date.now();
  const launch = VERIFIED_TRADING_WINDOW.fromMs;
  const daily = data?.allocationCloses;
  const useDays = window !== "7d" && !!daily?.some(p => p.value !== null);
  const bucketMs = useDays ? DAY_MS : HOUR_MS;
  const cutoff = Math.max(launch, useDays
    ? window === "all" ? launch : to - 30 * DAY_MS
    : to - 7 * DAY_MS);
  const history: ChartPoint[] = useDays ? daily! : (data?.series?.allocated?.points ?? []).map(point => ({
    ...point,
    // A legacy partial hour has no reliable end time. Never annualize its start.
    time: point.observedToMs ?? (point.partial ? NaN : point.time + HOUR_MS - 1),
  }));
  const points: ChartPoint[] = [];
  let lastTotal = 0;
  if (validChartTime(source)) {
    for (const p of history) {
      if (!validChartTime(p.time) || p.time < cutoff || p.time <= launch || p.time >= to ||
          p.time <= (points.at(-1)?.time ?? 0)) continue;
      const value = p.value !== null && Number.isFinite(p.value) && p.value >= lastTotal &&
        (total === null || p.value <= total) ? p.value : null;
      if (value !== null) lastTotal = value;
      points.push({ ...p, value });
    }
    if (to > launch) {
      const gapBefore = history.some(p => p.time === to && p.gapBefore);
      points.push({ time: to, value: total, partial: true, gapBefore });
    }
  }
  const from = points.find(p => p.value !== null && p.time < to)?.time ?? Math.max(0, to - bucketMs);
  const range = { from, to, label: useDays
    ? window === "all" ? "Available daily history" : "30 days · daily closes"
    : "7 days · hourly observations" };
  const baseline = rawToNumber(rate?.baselineRewardsRaw);
  const annualized = rate && baseline !== null ? points.map(point => ({
    ...point,
    value: point.time === to ? rawToNumber(rate.usdPerYearRaw)
      : point.value === null || point.value < baseline ? null
      : (point.value - baseline) * (365 * DAY_MS) / (point.time - rate.fromMs),
  })) : [];
  return {
    cumulative: { points, range, bucketMs },
    annualized: { points: annualized, range, bucketMs },
  };
}

export const revenueDate = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
});

/** Split once for both SVG previews and the downloadable card. */
export function revenueLines({ points, range, bucketMs }: RevenueChart, width: number, height: number) {
  const known = points.flatMap(point => point.value === null ? [] : [point.value]);
  if (known.length < 2) return [];
  const min = Math.min(...known), max = Math.max(...known);
  const lines: { x: number; y: number }[][] = [];
  let previous: number | undefined;
  for (const point of points) {
    if (point.value === null) {
      previous = undefined;
      continue;
    }
    if (previous === undefined || point.gapBefore || point.time - previous > bucketMs * 1.5)
      lines.push([]);
    lines.at(-1)!.push({
      x: (point.time - range.from) / (range.to - range.from) * width,
      y: max === min ? height / 2 : (max - point.value) / (max - min) * height,
    });
    previous = point.time;
  }
  return lines;
}
