import { useMemo } from "react";
import type { RwaSnapshotResponse } from "../../../../packages/shared/src/types";
import { formatRawUsd } from "../lib/format";
import {
  analyzeSp500Moves,
  sp500Paths,
  buildSp500Series,
  formatSignedPct,
  formatSignedPts,
  formatSp500Price,
  getNyMarketClock,
} from "../lib/sp500-moves";
import { useAnalytics } from "../lib/use-analytics";
import "./sp500.css";

interface Props {
  onOpenShowcase: () => void;
}

export function Sp500OverviewBanner({ onOpenShowcase }: Props) {
  const rwaQuery = useAnalytics<RwaSnapshotResponse>("/api/rwa");
  const rwa = rwaQuery.data;
  const clock = useMemo(() => getNyMarketClock(), [rwa?.receivedAt]);
  const series = useMemo(() => buildSp500Series(rwa, null, "24h"), [rwa]);
  const analysis = useMemo(() => analyzeSp500Moves(series), [series]);

  const mark = rwa?.market.markPx ?? analysis?.latestPrice ?? null;
  const changePts = rwa?.market.change24hPts ?? analysis?.netPts ?? null;
  const changePct = rwa?.market.change24hPct ?? analysis?.netPct ?? null;
  const isUp = (changePts ?? 0) >= 0;

  const spark = useMemo(() => {
    if (!analysis || analysis.points.length < 2) return null;
    const w = 540;
    const h = 92;
    const padX = 8;
    const padY = 10;
    const pts = analysis.points;
    const minT = pts[0].time;
    const maxT = Math.max(pts[pts.length - 1].time, minT + 1);
    const minP = analysis.low.price;
    const maxP = analysis.high.price;
    const spanP = Math.max(maxP - minP, 1);
    const xOf = (t: number) => padX + ((t - minT) / (maxT - minT)) * (w - padX * 2);
    const yOf = (p: number) =>
      h - padY - ((p - minP) / spanP) * (h - padY * 2);

    const { line, area } = sp500Paths(pts, xOf, yOf, h);

    const impulseLine = analysis.biggestImpulse
      ? pts
          .slice(
            analysis.biggestImpulse.startIndex,
            analysis.biggestImpulse.endIndex + 1,
          )
          .map(
            (pt, i) =>
              `${i === 0 ? "M" : "L"}${xOf(pt.time).toFixed(1)},${yOf(pt.price).toFixed(1)}`,
          )
          .join(" ")
      : null;

    const highClose =
      pts.find((pt) => pt.time === analysis.high.time)?.price ??
      analysis.high.price;
    const lowClose =
      pts.find((pt) => pt.time === analysis.low.time)?.price ??
      analysis.low.price;

    return {
      w,
      h,
      line,
      area,
      impulseLine,
      openY:
        analysis.sessionOpenPrice !== null
          ? yOf(analysis.sessionOpenPrice)
          : null,
      highX: xOf(analysis.high.time),
      highY: yOf(analysis.high.price),
      highCloseY: yOf(highClose),
      lowX: xOf(analysis.low.time),
      lowY: yOf(analysis.low.price),
      lowCloseY: yOf(lowClose),
      lastX: xOf(pts[pts.length - 1].time),
      lastY: yOf(pts[pts.length - 1].price),
    };
  }, [analysis]);

  return (
    <section
      className="sp500-banner"
      aria-label="S&P 500 Daily Markets spotlight"
    >
      <div className="sp500-banner-left">
        <div className="sp500-banner-kicker-row">
          <span className="sp500-brass-pill">
            <span
              className={`sp500-pulse-dot${clock.isOpen ? " sp500-pulse-dot--open" : ""}`}
              aria-hidden="true"
            />
            Papertrade · Daily Markets
          </span>
          <span
            className={`sp500-session-pill${clock.isOpen ? " sp500-session-pill--open" : ""}`}
          >
            {clock.label} · {clock.nyTimeLabel}
          </span>
        </div>

        <div className="sp500-banner-headline">
          <h2 className="sp500-banner-title">S&amp;P 500</h2>
          <div className="sp500-banner-price-group">
            <span className="sp500-price-mono sp500-banner-price">
              {formatSp500Price(mark)}
            </span>
            {changePts !== null && (
              <span
                className={`sp500-delta-badge ${isUp ? "sp500-delta-badge--up" : "sp500-delta-badge--down"}`}
              >
                {formatSignedPts(changePts)} ({formatSignedPct(changePct)})
              </span>
            )}
          </div>
        </div>

        <div className="sp500-banner-metrics">
          <div className="sp500-mini-stat">
            <span>24H Range</span>
            <strong>
              {analysis ? `${analysis.rangePts.toFixed(1)} pts` : "—"}
            </strong>
          </div>
          <div className="sp500-mini-stat">
            <span>Largest move</span>
            <strong>
              {analysis?.biggestImpulse
                ? formatSignedPts(analysis.biggestImpulse.deltaPts)
                : "—"}
            </strong>
          </div>
          <div className="sp500-mini-stat">
            <span>Papertrade OI</span>
            <strong>{formatRawUsd(rwa?.pool.totalOiRaw, true)}{rwa?.pool.oiSourceAt && Date.now() - rwa.pool.oiSourceAt > 120000 ? " · delayed" : ""}</strong>
          </div>
        </div>
      </div>

      <div className="sp500-banner-right">
        <div className="sp500-spark-shell">
          {spark ? (
            <svg
              className="sp500-spark-svg"
              viewBox={`0 0 ${spark.w} ${spark.h}`}
              role="img"
              aria-label="S&P 500 24-hour move sparkline"
            >
              <defs>
                <linearGradient id="sp500SparkFill" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={isUp ? "#506746" : "#a25b4e"}
                    stopOpacity="0.24"
                  />
                  <stop
                    offset="100%"
                    stopColor={isUp ? "#506746" : "#a25b4e"}
                    stopOpacity="0"
                  />
                </linearGradient>
              </defs>
              {spark.openY !== null && (
                <line
                  x1="6"
                  x2={spark.w - 6}
                  y1={spark.openY}
                  y2={spark.openY}
                  stroke="rgba(154, 114, 48, 0.55)"
                  strokeDasharray="4 4"
                  strokeWidth="1.2"
                />
              )}
              <path d={spark.area} fill="url(#sp500SparkFill)" />
              <path
                d={spark.line}
                fill="none"
                stroke={isUp ? "#506746" : "#a25b4e"}
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              {spark.impulseLine && (
                <path
                  d={spark.impulseLine}
                  fill="none"
                  stroke="#9a7230"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
              )}
              <line
                x1={spark.highX}
                x2={spark.highX}
                y1={spark.highY}
                y2={spark.highCloseY}
                stroke="#506746"
                strokeWidth="1.2"
                strokeOpacity="0.55"
              />
              <circle cx={spark.highX} cy={spark.highY} r="3" fill="#506746" />
              <line
                x1={spark.lowX}
                x2={spark.lowX}
                y1={spark.lowY}
                y2={spark.lowCloseY}
                stroke="#a25b4e"
                strokeWidth="1.2"
                strokeOpacity="0.55"
              />
              <circle cx={spark.lowX} cy={spark.lowY} r="3" fill="#a25b4e" />
              <circle
                cx={spark.lastX}
                cy={spark.lastY}
                r="4"
                fill={isUp ? "#506746" : "#a25b4e"}
                stroke="#faf7ef"
                strokeWidth="1.5"
              />
            </svg>
          ) : (
            <div className="sp500-chart-empty" style={{ height: 92 }}>
              {rwaQuery.loading ? "Loading prices…" : "Price history unavailable"}
            </div>
          )}
        </div>

        <div className="sp500-banner-footer">
          <span className="sp500-banner-caption">
            {rwaQuery.error || rwa?.stale ? "Last available · " : ""}Hyperliquid xyz:SP500 · 24h
          </span>
          <button
            type="button"
            className="sp500-cta"
            onClick={onOpenShowcase}
          >
            View market →
          </button>
        </div>
      </div>
    </section>
  );
}
