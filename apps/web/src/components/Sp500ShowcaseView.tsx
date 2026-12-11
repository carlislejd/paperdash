import { useCallback, useMemo, useState } from "react";
import type {
  AssetMarketResponse,
  RwaSnapshotResponse,
} from "../../../../packages/shared/src/types";
import { formatRawUsd, formatUsd, relativeTime, shortAddress } from "../lib/format";
import { renderSp500MoveCardPng } from "../lib/sp500-export";
import {
  analyzeSp500Moves,
  buildSp500Series,
  formatNyTime,
  formatSignedPct,
  formatSignedPts,
  formatSp500Price,
  getNyMarketClock,
  type Sp500Window,
} from "../lib/sp500-moves";
import { useAnalytics } from "../lib/use-analytics";
import { useImageActions } from "../lib/use-image-actions";
import { AssetLivePanel } from "./AssetLivePanel";
import "./sp500.css";

interface Props {
  connected: boolean;
  onSelectWallet: (address: string) => void;
}

const WINDOWS: readonly { id: Sp500Window; label: string; title: string }[] = [
  { id: "session", label: "Session", title: "NY Session (5m)" },
  { id: "24h", label: "24H", title: "24-Hour Tape (15m)" },
  { id: "5d", label: "5D", title: "5-Day Tape (1h)" },
  { id: "live", label: "Live", title: "Streaming BBO" },
];

export function Sp500ShowcaseView({ connected, onSelectWallet }: Props) {
  const rwaQuery = useAnalytics<RwaSnapshotResponse>("/api/rwa");
  const sp500LiveMarket = useAnalytics<AssetMarketResponse>(
    "/api/assets/2/market?window=15m",
    { liveAsset: 2 },
  );
  const rwa = rwaQuery.data;
  const liveMarket = sp500LiveMarket.data;
  const loading = rwaQuery.loading;
  const [windowKey, setWindowKey] = useState<Sp500Window>("24h");
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const clock = useMemo(() => getNyMarketClock(), [rwa?.receivedAt, liveMarket?.receivedAt]);
  const series = useMemo(
    () => buildSp500Series(rwa, liveMarket, windowKey),
    [rwa, liveMarket, windowKey],
  );
  const analysis = useMemo(() => analyzeSp500Moves(series), [series]);

  const currentMark =
    liveMarket?.price?.priceUsd ??
    rwa?.market.markPx ??
    analysis?.latestPrice ??
    null;

  const activeWindowMeta =
    WINDOWS.find((w) => w.id === windowKey) ?? WINDOWS[1];

  const isUp = (analysis?.netPts ?? rwa?.market.change24hPts ?? 0) >= 0;
  const displayPts = analysis?.netPts ?? rwa?.market.change24hPts ?? null;
  const displayPct = analysis?.netPct ?? rwa?.market.change24hPct ?? null;

  const raisedDisplay =
    rwa && rwa.seedRaise.publicRaisedRaw !== "0"
      ? formatRawUsd(rwa.seedRaise.publicRaisedRaw, true)
      : null;

  const exportActions = useImageActions({
    capture: () => {
      if (!analysis) {
        throw new Error("Waiting for S&P 500 tape data before exporting.");
      }
      const frozen = {
        analysis,
        window: windowKey,
        windowLabel: activeWindowMeta.title,
        sessionLabel: clock.label,
        seedRaiseUsd: raisedDisplay,
        contributors: rwa?.seedRaise.contributors ?? 0,
        now: Date.now(),
      };
      return {
        filename: `paperclub-sp500-${windowKey}-${new Date(frozen.now).toISOString().slice(0, 10)}.png`,
        title: `S&P 500 ${formatSp500Price(analysis.latestPrice)} (${formatSignedPct(analysis.netPct)})`,
        text: `S&P 500 ${activeWindowMeta.label}: ${formatSp500Price(analysis.latestPrice)} (${formatSignedPts(analysis.netPts)} / ${formatSignedPct(analysis.netPct)}) on papertrade.club`,
        url: typeof window !== "undefined" ? window.location.href : "https://papertrade.club/?view=sp500",
        render: () => renderSp500MoveCardPng(frozen),
      };
    },
    getLink: () =>
      typeof window !== "undefined"
        ? window.location.href
        : "https://papertrade.club/?view=sp500",
    linkLabel: "SP500 view link",
    imageLabel: "SP500 Move Card",
  });

  // Main interactive SVG chart geometry
  const chart = useMemo(() => {
    if (!analysis || analysis.points.length < 2) return null;
    const width = 960;
    const height = 360;
    const left = 18;
    const right = 874;
    const top = 34;
    const bottom = 318;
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

    const linePath = coords
      .map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(" ");
    const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${bottom} L${coords[0].x.toFixed(1)},${bottom} Z`;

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

    const xTickCount = 5;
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
  }, [analysis, windowKey]);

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
    if (!closesAt) return null;
    const targetMs = closesAt < 1e12 ? closesAt * 1000 : closesAt;
    const diff = targetMs - Date.now();
    if (diff <= 0) return "Raise closed";
    const hours = Math.floor(diff / 3_600_000);
    const mins = Math.floor((diff % 3_600_000) / 60_000);
    return hours >= 24
      ? `${Math.floor(hours / 24)}d ${hours % 24}h left`
      : `${hours}h ${mins}m left`;
  }, [rwa?.seedRaise.closesAt]);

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
              Daily Markets · RWA Isolated Pool
            </span>
            <span
              className={`sp500-session-pill${clock.isOpen ? " sp500-session-pill--open" : ""}`}
            >
              {clock.label} · {clock.nyTimeLabel}
            </span>
          </div>

          <h1 className="sp500-masthead-title">S&amp;P 500 Moves</h1>
          <p className="sp500-masthead-sub">
            High-leverage daily equity index sessions on Papertrade. Every swing,
            impulsive burst, and session open pinned live on{" "}
            <strong>xyz:SP500</strong> — export a clean broadsheet card with one
            click.
          </p>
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
              {exportActions.busy ? "Rendering…" : "Save Move Card PNG"}
            </button>
            <button
              type="button"
              className="sp500-action-btn"
              disabled={!analysis || exportActions.busy}
              onClick={() => void exportActions.share()}
            >
              Share Card
            </button>
            <button
              type="button"
              className="sp500-action-btn"
              onClick={() => void exportActions.copyLink()}
            >
              Copy Link
            </button>
          </div>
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
              {showAnnotations ? "✦ Big Moves Annotated" : "○ Clean Curve"}
            </button>
            <span className="sp500-banner-caption">{clock.detail}</span>
          </div>
        </div>

        <div className="sp500-hover-hud">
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
                Sharpest burst:{" "}
                <strong style={{ color: "#7b581e" }}>
                  {formatSignedPts(analysis.biggestImpulse.deltaPts)} (
                  {formatSignedPct(analysis.biggestImpulse.deltaPct)})
                </strong>{" "}
                in {analysis.biggestImpulse.spanMinutes}m
              </span>
              <span className="sp500-hover-hud-meta">
                {formatNyTime(analysis.biggestImpulse.startTime)} →{" "}
                {formatNyTime(analysis.biggestImpulse.endTime)} · Hover chart to
                scrub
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

        <div className="sp500-chart-wrap">
          {chart ? (
            <svg
              className="sp500-chart-svg"
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              onPointerMove={handlePointerMove}
              onPointerLeave={() => setHoverIdx(null)}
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
              {showAnnotations && chart.openY !== null && (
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
                strokeWidth="2.6"
                strokeLinejoin="round"
              />

              {/* Highlighted Biggest Impulse Ribbon */}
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
                  {analysis?.biggestImpulse && chart.impulseMid && (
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
                        {analysis.biggestImpulse.spanMinutes}m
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
          <span className="sp500-tape-label">Biggest Impulse</span>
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
              ? `${formatSignedPct(analysis.biggestImpulse.deltaPct)} in ${analysis.biggestImpulse.spanMinutes}m · ${formatNyTime(analysis.biggestImpulse.endTime)}`
              : "Scanning sharpest burst"}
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
          <span className="sp500-tape-label">xyz:SP500 Reference Tape</span>
          <strong className="sp500-tape-value">
            {formatUsd(rwa?.market.dayNtlVlm, true)}
          </strong>
          <span className="sp500-tape-sub">
            24h Notional · OI{" "}
            {rwa?.market.openInterest && rwa.market.markPx
              ? formatUsd(rwa.market.openInterest * rwa.market.markPx, true)
              : "—"}
          </span>
        </div>
      </section>

      {/* ── Lower Broadsheet: Live Execution Stream + RWA Pool/Seed Raise ── */}
      <section className="sp500-lower-grid">
        <AssetLivePanel
          instrument={2}
          connected={connected}
          onWallet={onSelectWallet}
        />

        <aside
          className="sp500-pool-card"
          aria-label="Papertrade RWA Pool and Seed Raise"
        >
          <div className="sp500-pool-header">
            <div>
              <h2 className="sp500-pool-title">RWA Isolated Pool</h2>
              <span className="sp500-banner-caption">
                Separate house bankroll backing Daily Markets
              </span>
            </div>
            <span className="sp500-brass-pill">
              {rwa?.seedRaise.state ?? "Loading"}
              {closesCountdown ? ` · ${closesCountdown}` : ""}
            </span>
          </div>

          <div className="sp500-pool-kpis">
            <div className="sp500-pool-kpi">
              <span>Seed Raised</span>
              <strong>
                {rwa
                  ? formatRawUsd(rwa.seedRaise.publicRaisedRaw, true)
                  : "—"}
              </strong>
            </div>
            <div className="sp500-pool-kpi">
              <span>LP Contributors</span>
              <strong>
                {rwa ? rwa.seedRaise.contributors.toLocaleString("en-US") : "—"}
              </strong>
            </div>
            <div className="sp500-pool-kpi">
              <span>RWA Open Positions</span>
              <strong>{rwa ? rwa.pool.openPositionCount : "—"}</strong>
            </div>
            <div className="sp500-pool-kpi">
              <span>SP500 Papertrade OI</span>
              <strong>
                {rwa && rwa.pool.totalOiRaw !== "0"
                  ? formatRawUsd(rwa.pool.totalOiRaw, true)
                  : "Pre-Launch"}
              </strong>
            </div>
          </div>

          {raiseSpark && (
            <div className="sp500-raise-chart">
              <div className="sp500-raise-chart-head">
                <span>Seed Raise Curve</span>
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

          <div className="sp500-rules-list">
            <div className="sp500-rule">
              <span>Session Window</span>
              <strong>09:30–16:00 ET (NY)</strong>
            </div>
            <div className="sp500-rule">
              <span>Settlement</span>
              <strong>Randomized &lt;5m Close</strong>
            </div>
            <div className="sp500-rule">
              <span>LP Risk Isolation</span>
              <strong>Separate RWA Bankroll</strong>
            </div>
            <div className="sp500-rule">
              <span>Per-Session Cap</span>
              <strong>1.2× LP Balance</strong>
            </div>
          </div>

          {rwa && rwa.seedRaise.activity.length > 0 && (
            <div>
              <div className="sp500-raise-chart-head" style={{ marginBottom: 8 }}>
                <span>Recent RWA Pool Deposits</span>
                <span>Click wallet to inspect</span>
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
