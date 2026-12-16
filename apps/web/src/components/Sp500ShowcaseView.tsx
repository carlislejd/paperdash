import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  RwaSnapshotResponse,
} from "../../../../packages/shared/src/types";
import { formatRawUsd, formatUsd, relativeTime, shortAddress } from "../lib/format";
import {
  analyzeSp500Moves,
  sp500Paths,
  buildSp500Series,
  formatImpulseSpan,
  formatNyTime,
  formatSignedPct,
  formatSignedPts,
  formatSp500Price,
  getNyMarketClock,
  type Sp500Window,
} from "../lib/sp500-moves";
import { useAnalytics } from "../lib/use-analytics";
import { useImageActions } from "../lib/use-image-actions";
import { MarketPanel, useLivePanel } from "./AssetLivePanel";
import "./sp500.css";

interface Props {
  connected: boolean;
  onSelectWallet: (address: string) => void;
}

const WINDOWS: readonly { id: Sp500Window; label: string; title: string }[] = [
  { id: "session", label: "Session", title: "NY Session (5m)" },
  { id: "24h", label: "24H", title: "24-Hour Tape (15m)" },
  { id: "5d", label: "5D", title: "5-Day Tape (1h)" },
  { id: "live", label: "Live", title: "Live · 15 min midpoint" },
];

function longShare(pool?: RwaSnapshotResponse["pool"]) {
  const total = pool?.totalOiRaw;
  if (!total || !pool?.longOiRaw || BigInt(total) <= 0n) return null;
  const size = BigInt(total);
  return Number((BigInt(pool.longOiRaw) * 1000n + size / 2n) / size) / 10;
}

function Exposure({ pool }: { pool?: RwaSnapshotResponse["pool"] }) {
  const share = longShare(pool);
  return <div className="sp500-exposure">
    <div>
      <span>Long <b>{formatRawUsd(pool?.longOiRaw, true)}</b>{share !== null && ` · ${share.toFixed(1)}%`}</span>
      <span>Short <b>{formatRawUsd(pool?.shortOiRaw, true)}</b>{share !== null && ` · ${(100 - share).toFixed(1)}%`}</span>
    </div>
    {share !== null && <div className="sp500-exposure-bar" aria-hidden="true"><i style={{width: share + "%"}} /></div>}
  </div>;
}

export function Sp500ShowcaseView({ connected, onSelectWallet }: Props) {
  const rwaQuery = useAnalytics<RwaSnapshotResponse>("/api/rwa");
  const panel = useLivePanel(2);
  const { points, price } = panel.market;
  const rwa = rwaQuery.data;
  const loading = rwaQuery.loading;
  const [windowKey, setWindowKey] = useState<Sp500Window>(() => {
    const key = new URLSearchParams(window.location.search).get("window");
    return WINDOWS.find(w => w.id === key)?.id ?? "24h";
  });
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const clock = useMemo(() => getNyMarketClock(), [rwa?.receivedAt, price?.sourceAt]);
  const series = useMemo(
    () => buildSp500Series(rwa, { instrument: 2, price, points }, windowKey),
    [rwa, price, points, windowKey],
  );
  const analysis = useMemo(() => analyzeSp500Moves(series), [series]);
  const currentMark = series.at(-1)?.price ?? null;
  const activeWindowMeta = WINDOWS.find(w => w.id === windowKey)!;
  const isUp = (analysis?.netPts ?? 0) >= 0;
  const displayPts = analysis?.netPts ?? null;
  const displayPct = analysis?.netPct ?? null;
  const lastTime = series.at(-1)?.time;
  const delayed = windowKey === "live" ? panel.market.stale : Boolean(rwa?.stale || rwaQuery.error);
  const partial = series.some((p, i) => i > 0 && p.gapBefore) ||
    (windowKey === "session" && series[0]?.time !== clock.lastSessionOpenMs) ||
    (windowKey === "24h" && (series[0]?.openTime ?? Infinity) > Date.now() - 86400000 + 900000) ||
    (windowKey === "5d" && (series[0]?.openTime ?? Infinity) > Date.now() - 432000000 + 3600000);
  const raisedDisplay = rwa?.seedRaise.publicRaisedRaw != null
    ? formatRawUsd(rwa.seedRaise.publicRaisedRaw, true) : null;
  const shareUrl = () => {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set("view", "sp500");
    url.searchParams.set("window", windowKey);
    return url.toString();
  };
  const exportActions = useImageActions({
    capture: () => {
      if (!analysis) {
        throw new Error("Waiting for S&P 500 tape data before exporting.");
      }
      const frozen = {
        analysis,
        window: windowKey,
        windowLabel: activeWindowMeta.title,
        sessionLabel: delayed ? "Last available" : partial ? "Partial history" : "Hyperliquid reference",
        openInterest: rwa?.pool.oiSourceAt ? formatRawUsd(rwa.pool.totalOiRaw, true) : null,
        longSharePct: longShare(rwa?.pool),
        oiTime: rwa?.pool.oiSourceAt ?? null,
        now: lastTime!,
      };
      return {
        filename: `paperclub-sp500-${windowKey}-${new Date(frozen.now).toISOString().slice(0, 10)}.png`,
        title: `S&P 500 ${formatSp500Price(analysis.latestPrice)} (${formatSignedPct(analysis.netPct)})`,
        text: `S&P 500 ${activeWindowMeta.label}: ${formatSp500Price(analysis.latestPrice)} (${formatSignedPts(analysis.netPts)} / ${formatSignedPct(analysis.netPct)}) on papertrade.club`,
        url: shareUrl(),
        render: async () => (await import("../lib/sp500-export")).renderSp500MoveCardPng(frozen),
      };
    },
    getLink: shareUrl,
    linkLabel: "S&P 500 chart",
    imageLabel: "SP500 Move Card",
  });

  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 960, height: 360 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    if (stage.current) observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  // Size the viewBox to the actual plot so labels stay legible on phones.
  const chart = useMemo(() => {
    if (!analysis || analysis.points.length < 2) return null;
    const { width, height } = size;
    const left = width < 460 ? 10 : 18;
    const right = width - (width < 460 ? 66 : 86);
    const top = 28;
    const bottom = height - 34;
    const plotW = right - left;
    const plotH = bottom - top;

    const pts = analysis.points;
    const minT = pts[0].time;
    const maxT = Math.max(pts[pts.length - 1].time, minT + 1);
    const padP = Math.max((analysis.high.price - analysis.low.price) * 0.14, 3);
    const yMin = analysis.low.price - padP;
    const yMax = analysis.high.price + padP;
    const ySpan = Math.max(yMax - yMin, 1);

    const xOf = (t: number) => left + ((t - minT) / (maxT - minT)) * plotW;
    const yOf = (p: number) => bottom - ((p - yMin) / ySpan) * plotH;

    const coords = pts.map((pt) => ({
      ...pt,
      x: xOf(pt.time),
      y: yOf(pt.price),
    }));

    const { line: linePath, area: areaPath } = sp500Paths(pts, xOf, yOf, bottom);

    const impulsePath = analysis.biggestImpulse
      ? coords
          .slice(
            analysis.biggestImpulse.startIndex,
            analysis.biggestImpulse.endIndex + 1,
          )
          .map(
            (c, i) =>
              `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`,
          )
          .join(" ")
      : null;

    const yTicks = [0, 1, 2, 3, 4].map((i) => {
      const value = yMin + (ySpan * i) / 4;
      return { value, y: yOf(value) };
    });

    const xTickCount = Math.min(width < 460 ? 2 : width < 820 ? 3 : 5, coords.length);
    const xTicks = Array.from({ length: xTickCount }, (_, i) => {
      const idx = Math.min(
        coords.length - 1,
        Math.round((i / (xTickCount - 1)) * (coords.length - 1)),
      );
      return {
        x: coords[idx].x,
        label: formatNyTime(coords[idx].time, windowKey === "5d"),
      };
    });

    return {
      width,
      height,
      left,
      right,
      top,
      bottom,
      coords,
      linePath,
      areaPath,
      impulsePath,
      yTicks,
      xTicks,
      openY:
        analysis.sessionOpenPrice !== null
          ? yOf(analysis.sessionOpenPrice)
          : null,
      openX:
        analysis.sessionOpenTime !== null ? xOf(analysis.sessionOpenTime) : null,
      highCoord: {
        x: xOf(analysis.high.time),
        y: yOf(analysis.high.price),
        closeY: yOf(
          analysis.points.find((pt) => pt.time === analysis.high.time)?.price ??
            analysis.high.price,
        ),
      },
      lowCoord: {
        x: xOf(analysis.low.time),
        y: yOf(analysis.low.price),
        closeY: yOf(
          analysis.points.find((pt) => pt.time === analysis.low.time)?.price ??
            analysis.low.price,
        ),
      },
      impulseMid: analysis.biggestImpulse
        ? (() => {
            const slice = coords.slice(
              analysis.biggestImpulse.startIndex,
              analysis.biggestImpulse.endIndex + 1,
            );
            const mid = slice[Math.floor(slice.length / 2)] ?? slice[0];
            return mid ? { x: mid.x, y: mid.y } : null;
          })()
        : null,
    };
  }, [analysis, windowKey, size]);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<SVGSVGElement>) => {
      if (!chart) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const svgX = ((event.clientX - rect.left) / rect.width) * chart.width;
      let nearest = 0;
      let best = Infinity;
      for (let i = 0; i < chart.coords.length; i++) {
        const d = Math.abs(chart.coords[i].x - svgX);
        if (d < best) {
          best = d;
          nearest = i;
        }
      }
      setHoverIdx(nearest);
    },
    [chart],
  );

  // Seed raise trajectory mini-chart
  const raiseSpark = useMemo(() => {
    const hist = rwa?.seedRaise.history ?? [];
    if (hist.length < 2) return null;
    const w = 520;
    const h = 88;
    const padX = 6;
    const padY = 8;
    const minT = hist[0].time;
    const maxT = Math.max(hist[hist.length - 1].time, minT + 1);
    const maxV = Math.max(...hist.map((p) => p.raisedUsd), 1);
    const xOf = (t: number) => padX + ((t - minT) / (maxT - minT)) * (w - padX * 2);
    const yOf = (v: number) => h - padY - (v / maxV) * (h - padY * 2);
    const line = hist
      .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.time).toFixed(1)},${yOf(p.raisedUsd).toFixed(1)}`)
      .join(" ");
    const area = `${line} L${xOf(hist[hist.length - 1].time).toFixed(1)},${h} L${xOf(hist[0].time).toFixed(1)},${h} Z`;
    return { w, h, line, area, maxV };
  }, [rwa?.seedRaise.history]);

  const hovered =
    chart && hoverIdx !== null && chart.coords[hoverIdx]
      ? chart.coords[hoverIdx]
      : null;

  const hoverDeltaPts =
    hovered && analysis ? hovered.price - analysis.openPrice : null;
  const hoverDeltaPct =
    hoverDeltaPts !== null && analysis && analysis.openPrice > 0
      ? (hoverDeltaPts / analysis.openPrice) * 100
      : null;

  const closesCountdown = useMemo(() => {
    const closesAt = rwa?.seedRaise.closesAt;
    if (!closesAt || rwa?.seedRaise.launchedAt) return null;
    const targetMs = closesAt < 1e12 ? closesAt * 1000 : closesAt;
    const diff = targetMs - Date.now();
    if (diff <= 0) return "Raise closed";
    const hours = Math.floor(diff / 3_600_000);
    const mins = Math.floor((diff % 3_600_000) / 60_000);
    return hours >= 24
      ? `${Math.floor(hours / 24)}d ${hours % 24}h left`
      : `${hours}h ${mins}m left`;
  }, [rwa?.seedRaise.closesAt, rwa?.seedRaise.launchedAt, clock.nyTimeLabel]);

  return (
    <div className="sp500-view">
      {/* ── Editorial Broadsheet Masthead ───────────────────────────────── */}
      <header className="sp500-masthead">
        <div className="sp500-masthead-copy">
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

          <h1 className="sp500-masthead-title">S&amp;P 500</h1>
          <p className="sp500-masthead-sub">
            Hyperliquid <strong>xyz:SP500</strong> reference prices · Papertrade positions and executions below
          </p>
          <span className="sp500-banner-caption">
            {delayed ? "Last available · " : ""}
            {lastTime ? formatNyTime(lastTime, true) : loading ? "Loading prices…" : "No prices in this window"}
            {lastTime && partial ? " · Partial history" : ""}
          </span>
          {rwaQuery.error && <button className="text-button" onClick={rwaQuery.refresh}>Retry market data</button>}
        </div>

        <div className="sp500-masthead-quote">
          <div className="sp500-hero-price">{formatSp500Price(currentMark)}</div>
          <div className="sp500-hero-delta-row">
            {displayPts !== null && (
              <span
                className={`sp500-delta-badge ${isUp ? "sp500-delta-badge--up" : "sp500-delta-badge--down"}`}
              >
                {formatSignedPts(displayPts)} ({formatSignedPct(displayPct)})
              </span>
            )}
            <span className="sp500-banner-caption">
              {activeWindowMeta.title}
            </span>
          </div>

          <div className="sp500-export-row">
            <button
              type="button"
              className="sp500-action-btn sp500-action-btn--primary"
              disabled={!analysis || exportActions.busy}
              onClick={() => void exportActions.download()}
            >
              {exportActions.busy ? "Rendering…" : "Save PNG"}
            </button>
            <button
              type="button"
              className="sp500-action-btn"
              disabled={!analysis || exportActions.busy}
              onClick={() => void exportActions.share()}
            >
              Share
            </button>
            <button
              type="button"
              className="sp500-action-btn"
              onClick={() => void exportActions.copyLink()}
            >
              Copy Link
            </button>
          </div>
          {exportActions.manualLink && <input aria-label="S&P 500 chart link" readOnly value={exportActions.manualLink} onFocus={e => e.target.select()} />}
          {exportActions.message && (
            <span className="sp500-export-status">{exportActions.message}</span>
          )}
        </div>
      </header>

      {/* ── Main Interactive Moves Stage ────────────────────────────────── */}
      <section className="sp500-stage-card" aria-label="S&P 500 move chart">
        <div className="sp500-stage-toolbar">
          <div
            className="sp500-window-tabs"
            role="group"
            aria-label="Chart timeframe"
          >
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                className="sp500-window-tab"
                aria-pressed={windowKey === w.id}
                onClick={() => {
                  exportActions.reset();
                  setWindowKey(w.id);
                  setHoverIdx(null);
                }}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="sp500-stage-controls">
            <button
              type="button"
              className="sp500-toggle-pill"
              aria-pressed={showAnnotations}
              onClick={() => setShowAnnotations((v) => !v)}
            >
              {showAnnotations ? "Hide labels" : "Show labels"}
            </button>
            <span className="sp500-banner-caption">{clock.detail}</span>
          </div>
        </div>

        <div className="sp500-hover-hud" aria-live="polite">
          {hovered ? (
            <>
              <span>
                <strong>{formatSp500Price(hovered.price)}</strong>{" "}
                {hoverDeltaPts !== null && (
                  <span
                    style={{
                      color: hoverDeltaPts >= 0 ? "#506746" : "#a25b4e",
                    }}
                  >
                    {formatSignedPts(hoverDeltaPts)} (
                    {formatSignedPct(hoverDeltaPct)})
                  </span>
                )}
              </span>
              <span className="sp500-hover-hud-meta">
                {formatNyTime(hovered.time, true)}
                {hovered.high && hovered.low
                  ? ` · Bar ${formatSp500Price(hovered.low)}–${formatSp500Price(hovered.high)}`
                  : ""}
              </span>
            </>
          ) : analysis?.biggestImpulse ? (
            <>
              <span>
                Largest move{" "}
                <strong style={{ color: "#7b581e" }}>
                  {formatSignedPts(analysis.biggestImpulse.deltaPts)} (
                  {formatSignedPct(analysis.biggestImpulse.deltaPct)})
                </strong>{" "}
                in {formatImpulseSpan(analysis.biggestImpulse)}
              </span>
              <span className="sp500-hover-hud-meta">
                {formatNyTime(analysis.biggestImpulse.startTime)} →{" "}
                {formatNyTime(analysis.biggestImpulse.endTime)}
              </span>
            </>
          ) : (
            <span className="sp500-hover-hud-meta">
              {loading
                ? "Loading live xyz:SP500 tape…"
                : "Hover across the chart to inspect any price level"}
            </span>
          )}
        </div>

        <div className="sp500-chart-wrap" ref={stage}>
          {chart ? (
            <svg
              className="sp500-chart-svg"
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              tabIndex={0}
              preserveAspectRatio="none"
              onPointerDown={handlePointerMove}
              onPointerMove={handlePointerMove}
              onBlur={() => setHoverIdx(null)}
              onKeyDown={event => {
                if (!["Home", "End", "ArrowLeft", "ArrowRight", "Escape"].includes(event.key)) return;
                event.preventDefault();
                const last = chart.coords.length - 1;
                const i = hoverIdx ?? last;
                setHoverIdx(event.key === "Escape" ? null : event.key === "Home" ? 0 : event.key === "End" ? last
                  : Math.max(0, Math.min(last, i + (event.key === "ArrowLeft" ? -1 : 1))));
              }}
              onPointerLeave={e => { if (e.pointerType !== "touch") setHoverIdx(null); }}
              role="img"
              aria-label={`S&P 500 ${activeWindowMeta.title} chart`}
            >
              <defs>
                <linearGradient id="sp500StageFill" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor={isUp ? "#506746" : "#a25b4e"}
                    stopOpacity="0.22"
                  />
                  <stop
                    offset="100%"
                    stopColor={isUp ? "#506746" : "#a25b4e"}
                    stopOpacity="0"
                  />
                </linearGradient>
              </defs>

              {/* Horizontal gridlines + Y labels */}
              {chart.yTicks.map((tick, idx) => (
                <g key={idx}>
                  <line
                    x1={chart.left}
                    x2={chart.right}
                    y1={tick.y}
                    y2={tick.y}
                    stroke="rgba(37, 41, 34, 0.08)"
                    strokeWidth="1"
                  />
                  <text
                    x={chart.right + 10}
                    y={tick.y + 4}
                    fill="#6d7168"
                    fontSize="11.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {tick.value.toLocaleString("en-US", {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}
                  </text>
                </g>
              ))}

              {/* X time labels */}
              {chart.xTicks.map((tick, idx) => (
                <text
                  key={idx}
                  x={tick.x}
                  y={chart.height - 12}
                  textAnchor={
                    idx === 0
                      ? "start"
                      : idx === chart.xTicks.length - 1
                        ? "end"
                        : "middle"
                  }
                  fill="#6d7168"
                  fontSize="11"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tick.label}
                </text>
              ))}

              {/* NY Session Open reference */}
              {showAnnotations && chart.openY !== null && chart.width >= 520 && (
                <g>
                  <line
                    x1={chart.left}
                    x2={chart.right}
                    y1={chart.openY}
                    y2={chart.openY}
                    stroke="rgba(154, 114, 48, 0.65)"
                    strokeDasharray="5 5"
                    strokeWidth="1.4"
                  />
                  {chart.openX !== null && (
                    <line
                      x1={chart.openX}
                      x2={chart.openX}
                      y1={chart.top}
                      y2={chart.bottom}
                      stroke="rgba(154, 114, 48, 0.28)"
                      strokeDasharray="3 4"
                      strokeWidth="1.2"
                    />
                  )}
                  <rect
                    x={chart.left + 4}
                    y={Math.max(chart.top + 2, chart.openY - 21)}
                    width="138"
                    height="18"
                    rx="4"
                    fill="#faf7ef"
                    fillOpacity="0.92"
                  />
                  <text
                    x={chart.left + 9}
                    y={Math.max(chart.top + 14, chart.openY - 8)}
                    fill="#7b581e"
                    fontSize="11"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    NY OPEN {formatSp500Price(analysis?.sessionOpenPrice)}
                  </text>
                </g>
              )}

              {/* Area fill + Price Curve */}
              <path d={chart.areaPath} fill="url(#sp500StageFill)" />
              <path
                d={chart.linePath}
                fill="none"
                stroke={isUp ? "#506746" : "#a25b4e"}
                vectorEffect="non-scaling-stroke"
                strokeWidth="2.6"
                strokeLinejoin="round"
              />

              {/* Highlighted Largest move Ribbon */}
              {showAnnotations && chart.impulsePath && (
                <g>
                  <path
                    d={chart.impulsePath}
                    fill="none"
                    stroke="#9a7230"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {chart.width >= 600 && analysis?.biggestImpulse && chart.impulseMid && (
                    <>
                      <rect
                        x={Math.min(
                          chart.right - 146,
                          Math.max(chart.left + 6, chart.impulseMid.x - 70),
                        )}
                        y={Math.max(chart.top + 6, chart.impulseMid.y - 30)}
                        width="142"
                        height="20"
                        rx="6"
                        fill="#7b581e"
                        fillOpacity="0.94"
                      />
                      <text
                        x={
                          Math.min(
                            chart.right - 146,
                            Math.max(chart.left + 6, chart.impulseMid.x - 70),
                          ) + 71
                        }
                        y={Math.max(chart.top + 6, chart.impulseMid.y - 30) + 13.5}
                        textAnchor="middle"
                        fill="#faf7ef"
                        fontSize="10.2"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatSignedPts(analysis.biggestImpulse.deltaPts)} ·{" "}
                        {formatImpulseSpan(analysis.biggestImpulse)}
                      </text>
                    </>
                  )}
                </g>
              )}

              {/* High & Low Pins */}
              {showAnnotations && analysis && (
                <>
                  <g>
                    <line
                      x1={chart.highCoord.x}
                      x2={chart.highCoord.x}
                      y1={chart.highCoord.y}
                      y2={chart.highCoord.closeY}
                      stroke="#506746"
                      strokeWidth="1.6"
                      strokeOpacity="0.65"
                    />
                    <circle
                      cx={chart.highCoord.x}
                      cy={chart.highCoord.y}
                      r="5"
                      fill="#faf7ef"
                      stroke="#506746"
                      strokeWidth="2.4"
                    />
                    <rect
                      x={Math.min(
                        chart.right - 122,
                        Math.max(chart.left + 4, chart.highCoord.x - 60),
                      )}
                      y={Math.max(4, chart.highCoord.y - 28)}
                      width="118"
                      height="20"
                      rx="6"
                      fill="#506746"
                    />
                    <text
                      x={
                        Math.min(
                          chart.right - 122,
                          Math.max(chart.left + 4, chart.highCoord.x - 60),
                        ) + 59
                      }
                      y={Math.max(4, chart.highCoord.y - 28) + 14}
                      textAnchor="middle"
                      fill="#faf7ef"
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      HI {formatSp500Price(analysis.high.price)}
                    </text>
                  </g>

                  <g>
                    <line
                      x1={chart.lowCoord.x}
                      x2={chart.lowCoord.x}
                      y1={chart.lowCoord.y}
                      y2={chart.lowCoord.closeY}
                      stroke="#a25b4e"
                      strokeWidth="1.6"
                      strokeOpacity="0.65"
                    />
                    <circle
                      cx={chart.lowCoord.x}
                      cy={chart.lowCoord.y}
                      r="5"
                      fill="#faf7ef"
                      stroke="#a25b4e"
                      strokeWidth="2.4"
                    />
                    <rect
                      x={Math.min(
                        chart.right - 122,
                        Math.max(chart.left + 4, chart.lowCoord.x - 60),
                      )}
                      y={Math.min(chart.bottom - 22, chart.lowCoord.y + 10)}
                      width="118"
                      height="20"
                      rx="6"
                      fill="#a25b4e"
                    />
                    <text
                      x={
                        Math.min(
                          chart.right - 122,
                          Math.max(chart.left + 4, chart.lowCoord.x - 60),
                        ) + 59
                      }
                      y={Math.min(chart.bottom - 22, chart.lowCoord.y + 10) + 14}
                      textAnchor="middle"
                      fill="#faf7ef"
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      LO {formatSp500Price(analysis.low.price)}
                    </text>
                  </g>
                </>
              )}

              {/* Live terminal dot */}
              {(() => {
                const last = chart.coords[chart.coords.length - 1];
                return (
                  <circle
                    cx={last.x}
                    cy={last.y}
                    r="5.5"
                    fill={isUp ? "#506746" : "#a25b4e"}
                    stroke="#faf7ef"
                    strokeWidth="2"
                  />
                );
              })()}

              {/* Interactive Crosshair */}
              {hovered && (
                <g pointerEvents="none">
                  <line
                    x1={hovered.x}
                    x2={hovered.x}
                    y1={chart.top}
                    y2={chart.bottom}
                    stroke="rgba(37, 41, 34, 0.35)"
                    strokeDasharray="3 3"
                    strokeWidth="1.2"
                  />
                  <line
                    x1={chart.left}
                    x2={chart.right}
                    y1={hovered.y}
                    y2={hovered.y}
                    stroke="rgba(37, 41, 34, 0.22)"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                  <circle
                    cx={hovered.x}
                    cy={hovered.y}
                    r="6"
                    fill="#252922"
                    stroke="#faf7ef"
                    strokeWidth="2.2"
                  />
                </g>
              )}
            </svg>
          ) : (
            <div className="sp500-chart-empty">
              {loading
                ? "Fetching live xyz:SP500 candles…"
                : "Awaiting live S&P 500 price observations"}
            </div>
          )}
        </div>
      </section>

      {/* ── 4-Card Move Telemetry Tape ──────────────────────────────────── */}
      <section
        className="sp500-tape-grid"
        aria-label="S&P 500 move statistics"
      >
        <div className="sp500-tape-card">
          <span className="sp500-tape-label">Window Range</span>
          <strong className="sp500-tape-value">
            {analysis ? `${analysis.rangePts.toFixed(1)} pts` : "—"}
          </strong>
          {analysis && (
            <>
              <div
                className="sp500-range-bar"
                title={`Current price sits at ${analysis.rangePositionPct.toFixed(0)}% of window range`}
              >
                <div
                  className="sp500-range-fill"
                  style={{ width: `${analysis.rangePositionPct}%` }}
                />
                <div
                  className="sp500-range-pin"
                  style={{ left: `${analysis.rangePositionPct}%` }}
                />
              </div>
              <span className="sp500-tape-sub">
                {formatSp500Price(analysis.low.price)} –{" "}
                {formatSp500Price(analysis.high.price)} (
                {analysis.rangePct.toFixed(2)}%)
              </span>
            </>
          )}
        </div>

        <div className="sp500-tape-card sp500-tape-card--impulse">
          <span className="sp500-tape-label">Largest move</span>
          <strong
            className="sp500-tape-value"
            style={{
              color:
                analysis?.biggestImpulse?.direction === "up"
                  ? "#506746"
                  : analysis?.biggestImpulse?.direction === "down"
                    ? "#a25b4e"
                    : undefined,
            }}
          >
            {analysis?.biggestImpulse
              ? formatSignedPts(analysis.biggestImpulse.deltaPts)
              : "—"}
          </strong>
          <span className="sp500-tape-sub">
            {analysis?.biggestImpulse
              ? `${formatSignedPct(analysis.biggestImpulse.deltaPct)} in ${formatImpulseSpan(analysis.biggestImpulse)} · ${formatNyTime(analysis.biggestImpulse.endTime)}`
              : "Up to three observations"}
          </span>
        </div>

        <div className="sp500-tape-card">
          <span className="sp500-tape-label">Max Drawdown / Rally</span>
          <strong className="sp500-tape-value">
            {analysis
              ? `−${analysis.maxDrawdownPts.toFixed(1)} / +${analysis.maxRallyPts.toFixed(1)}`
              : "—"}
          </strong>
          <span className="sp500-tape-sub">
            {analysis
              ? `DD −${analysis.maxDrawdownPct.toFixed(2)}% · Rally +${analysis.maxRallyPct.toFixed(2)}%`
              : "Peak-to-trough swings"}
          </span>
        </div>

        <div className="sp500-tape-card">
          <span className="sp500-tape-label">Hyperliquid volume</span>
          <strong className="sp500-tape-value">
            {formatUsd(rwa?.market.dayNtlVlm, true)}
          </strong>
          <span className="sp500-tape-sub">
            24h Notional · OI{" "}
            {rwa?.market.openInterest != null && rwa.market.markPx
              ? formatUsd(rwa.market.openInterest * rwa.market.markPx, true)
              : "—"}
          </span>
        </div>
      </section>

      {/* ── Lower Broadsheet: Live Execution Stream + RWA Pool/Seed Raise ── */}
      <section className="sp500-lower-grid">
        <div className="sp500-live-panel">
        <MarketPanel
          panel={panel}
          instrument={2}
          connected={connected}
          onWallet={onSelectWallet}
        />
        </div>

        <aside
          className="sp500-pool-card"
          aria-label="Papertrade RWA Pool and Seed Raise"
        >
          <div className="sp500-pool-header">
            <div>
              <h2 className="sp500-pool-title">Papertrade positions</h2>
              <span className="sp500-banner-caption">
                RWA pool · {rwa?.pool.oiSourceAt
                  ? `${Date.now() - rwa.pool.oiSourceAt > 120_000 ? "Last available · " : ""}${relativeTime(rwa.pool.oiSourceAt)}`
                  : "Awaiting exposure"}
              </span>
            </div>
            <span className="sp500-brass-pill">
              {rwa?.seedRaise.state ?? (loading ? "Loading" : "Unavailable")}
              {closesCountdown ? ` · ${closesCountdown}` : ""}
            </span>
          </div>

          <div className="sp500-pool-kpis">
            <div className="sp500-pool-kpi">
              <span>Open interest</span>
              <strong>{formatRawUsd(rwa?.pool.totalOiRaw, true)}</strong>
            </div>
            <div className="sp500-pool-kpi">
              <span>Open positions</span>
              <strong>{rwa?.pool.openPositionCount?.toLocaleString("en-US") ?? "—"}</strong>
            </div>
          </div>
          <Exposure pool={rwa?.pool} />
          <div className="sp500-rules-list">
            <div className="sp500-rule"><span>Available bankroll</span><strong>{formatRawUsd(rwa?.pool.bankrollAvailableRaw, true)}</strong></div>
            <div className="sp500-rule"><span>Queued payouts</span><strong>{formatRawUsd(rwa?.pool.totalQueuedRaw, true)}</strong></div>
            <div className="sp500-rule"><span>Public contributions</span><strong>{raisedDisplay ?? "—"}</strong></div>
            <div className="sp500-rule"><span>Public capital accepted</span><strong>{formatRawUsd(rwa?.seedRaise.publicAcceptedRaw, true)}</strong></div>
          </div>
          {rwa?.summaryAt && <span className="sp500-banner-caption">Pool summary · {Date.now() - rwa.summaryAt > 120_000 && "Last available · "}{relativeTime(rwa.summaryAt)}</span>}

          {raiseSpark && (
            <div className="sp500-raise-chart">
              <div className="sp500-raise-chart-head">
                <span>Public seed raise · {rwa?.seedRaise.contributors?.toLocaleString("en-US") ?? "—"} contributors</span>
                <span className="sp500-price-mono">
                  {formatUsd(raiseSpark.maxV, true)} peak
                </span>
              </div>
              <svg
                viewBox={`0 0 ${raiseSpark.w} ${raiseSpark.h}`}
                style={{ width: "100%", height: 84, display: "block" }}
                role="img"
                aria-label="RWA seed raise trajectory"
              >
                <defs>
                  <linearGradient id="rwaRaiseFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#9a7230" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#9a7230" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d={raiseSpark.area} fill="url(#rwaRaiseFill)" />
                <path
                  d={raiseSpark.line}
                  fill="none"
                  stroke="#9a7230"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}

          {rwa && rwa.seedRaise.activity.length > 0 && (
            <div>
              <div className="sp500-raise-chart-head" style={{ marginBottom: 8 }}>
                <span>Seed contributions & withdrawals</span>
                <span>{rwa.seedRaise.activityAt ? relativeTime(rwa.seedRaise.activityAt) : "Wallet activity"}</span>
              </div>
              <div className="sp500-contrib-list">
                {rwa.seedRaise.activity.slice(0, 6).map((item, idx) => (
                  <div
                    className="sp500-contrib-row"
                    key={`${item.account}-${item.time}-${idx}`}
                  >
                    <button
                      type="button"
                      className="sp500-contrib-addr"
                      onClick={() => onSelectWallet(item.account)}
                    >
                      {shortAddress(item.account)}
                    </button>
                    <span
                      className="sp500-contrib-amt"
                      style={{
                        color:
                          item.kind === "withdraw" ? "#a25b4e" : undefined,
                      }}
                    >
                      {item.kind === "withdraw" ? "-" : "+"}
                      {formatRawUsd(item.amountRaw, false)}
                    </span>
                    <span className="sp500-contrib-time">
                      {relativeTime(item.time)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </section>
    </div>
  );
}
