import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  chartFilename,
  chartColorValue,
  chartBucketCaption,
  chartGeometry,
  chartShareUrl,
  chartStackGeometry,
  cloneChartSegments,
  formatChartNumber,
  formatChartTime,
  nearestChartPoint,
  type ChartColor,
  type ChartKind,
  type ChartPoint,
  type ChartRange,
  type ChartSegment,
} from "../lib/chart-data";
import type { ChartExportSnapshot } from "../lib/chart-export";
import { useImageActions } from "../lib/use-image-actions";
import { formatAxisTick } from "../lib/chart-axis";
import { chartValueCaption, summarizeChart } from "../lib/chart-summary";
import "./chart-card.css";

export interface ChartCardProps {
  id: string;
  title: string;
  unit: string;
  kind: ChartKind;
  points: readonly ChartPoint[];
  /** Optional nonnegative component series for stacked bars; points remain the totals. */
  segments?: readonly ChartSegment[];
  range: ChartRange;
  sourceAt: number | null;
  /** Override when this clock represents a retained calculation, not a source observation. */
  timestampLabel?: string;
  coverage: string;
  stale?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  shareUrl?: string;
  color?: ChartColor;
  /** Override only the latest headline; hover and plotted values remain the observations. */
  valueLabel?: string;
  /** Explain the headline period independently of the full plotted range. */
  valueCaption?: string;
  valueTitle?: string;
  compact?: boolean;
  /** Alternative inline trigger for charts embedded in a summary metric. */
  preview?: React.ReactNode;
  bucketMs?: number;
  /** Sum only flows such as volume or daily allocations, never position snapshots. */
  aggregate?: "sum";
  totalLabel?: "Selected-period total" | "Recorded total";
  /** Align the inline plot with neighboring cards that have period totals. */
  reservePeriodSummary?: boolean;
}

function ExpandIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M3 3l6 6m12-6-6 6M3 21l6-6m12 6-6-6" />
    </svg>
  );
}

function ChartPlot({
  points,
  segments,
  range,
  kind,
  title,
  unit,
  bucketMs,
  expanded = false,
  compact = false,
  color,
}: Pick<
  ChartCardProps,
  | "points"
  | "segments"
  | "range"
  | "kind"
  | "title"
  | "unit"
  | "bucketMs"
  | "color"
> & { expanded?: boolean; compact?: boolean }) {
  const [selectedTime, setSelectedTime] = useState<number | null>(null);
  const patternId = useId().replace(/:/g, "");
  const descriptionId = useId();
  const width = compact ? 180 : 700,
    height = compact ? 56 : expanded ? 280 : 150;
  const left = compact ? 3 : 0,
    right = compact ? 3 : 8;
  const plotWidth = width - left - right;
  const geometry = useMemo(
    () =>
      chartGeometry(
        points,
        range,
        kind,
        plotWidth,
        height - 12,
        bucketMs,
        unit === "positions" || unit === "liquidations" || unit === "wallets",
      ),
    [points, range.from, range.to, kind, plotWidth, height, bucketMs, unit],
  );
  const stack = useMemo(
    () =>
      kind === "bar" && segments?.length
        ? chartStackGeometry(geometry, segments)
        : null,
    [geometry, segments, kind],
  );
  const selected =
    selectedTime === null
      ? null
      : geometry.points[nearestChartPoint(geometry.points, selectedTime) ?? 0];
  const available = geometry.points.some((point) => point.value !== null);
  function selectAt(clientX: number, target: SVGSVGElement) {
    const bounds = target.getBoundingClientRect();
    const proportion = Math.max(
      0,
      Math.min(
        1,
        (((clientX - bounds.left) / bounds.width) * width - left) / plotWidth,
      ),
    );
    const index = nearestChartPoint(
      geometry.points,
      geometry.from + proportion * (geometry.to - geometry.from),
    );
    setSelectedTime(index === null ? null : geometry.points[index].time);
  }
  const accent = chartColorValue(color);
  return (
    <div className={`pc-chart-plot${compact ? " pc-chart-plot--spark" : ""}`}>
      {!compact && (
        <div className="pc-chart-y-axis" aria-hidden="true">
          {geometry.ticks.map((tick, index) => (
            <span
              key={index}
              style={{ top: `${((tick.y + 6) / (height + 5)) * 100}%` }}
            >
              {formatAxisTick(
                tick.value,
                geometry.ticks.map((item) => item.value),
              )}
            </span>
          ))}
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height + (compact ? 0 : 5)}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${title}: ${available ? `${geometry.points.filter((point) => point.value !== null).length} available observations in ${unit}` : "no observations in this range"}`}
        aria-describedby={compact ? undefined : descriptionId}
        tabIndex={compact || !available ? undefined : 0}
        onPointerMove={
          compact
            ? undefined
            : (event) => {
                if (event.pointerType !== "touch" || event.buttons)
                  selectAt(event.clientX, event.currentTarget);
              }
        }
        onPointerDown={
          compact
            ? undefined
            : (event) => selectAt(event.clientX, event.currentTarget)
        }
        onPointerLeave={
          compact
            ? undefined
            : (event) => {
                if (event.pointerType !== "touch") setSelectedTime(null);
              }
        }
        onBlur={() => setSelectedTime(null)}
        onKeyDown={
          compact
            ? undefined
            : (event) => {
                const keys = [
                  "ArrowLeft",
                  "ArrowRight",
                  "Home",
                  "End",
                  "Escape",
                ];
                if (!keys.includes(event.key)) return;
                if (event.key === "Escape") {
                  setSelectedTime(null);
                  return;
                }
                event.preventDefault();
                const current =
                  selectedTime === null
                    ? geometry.points.length - 1
                    : (nearestChartPoint(geometry.points, selectedTime) ?? 0);
                const next =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? geometry.points.length - 1
                      : Math.max(
                          0,
                          Math.min(
                            geometry.points.length - 1,
                            current + (event.key === "ArrowLeft" ? -1 : 1),
                          ),
                        );
                setSelectedTime(geometry.points[next]?.time ?? null);
              }
        }
      >
        <defs>
          <clipPath id={`${patternId}-clip`}>
            <rect width={plotWidth} height={height - 12} />
          </clipPath>
          {stack &&
            (["lavender", "green"] as const).map((shade) => (
              <pattern
                key={shade}
                id={`${patternId}-${shade}`}
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(35)"
              >
                <rect
                  width="6"
                  height="6"
                  fill={chartColorValue(shade)}
                  opacity=".23"
                />
                <line
                  x1="0"
                  x2="0"
                  y1="0"
                  y2="6"
                  stroke={chartColorValue(shade)}
                  strokeWidth="2"
                  opacity=".65"
                />
              </pattern>
            ))}
          <pattern
            id={patternId}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(35)"
          >
            <rect width="6" height="6" fill={accent} opacity=".23" />
            <line
              x1="0"
              x2="0"
              y1="0"
              y2="6"
              stroke={accent}
              strokeWidth="2"
              opacity=".65"
            />
          </pattern>
        </defs>
        <g transform={`translate(${left},6)`}>
          {!compact &&
            geometry.ticks.map((tick, index) => (
              <line
                key={index}
                x1="0"
                x2={plotWidth}
                y1={tick.y}
                y2={tick.y}
                stroke="var(--line)"
                strokeWidth=".7"
              />
            ))}
          {kind === "bar" ? (
            <g clipPath={`url(#${patternId}-clip)`}>
              {stack
                ? stack.bars.map((bar, index) => (
                    <rect
                      key={index}
                      data-series={bar.segmentId}
                      data-partial={bar.partial}
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      fill={
                        bar.partial
                          ? `url(#${patternId}-${bar.color})`
                          : chartColorValue(bar.color)
                      }
                      opacity={bar.partial ? 1 : 0.8}
                    />
                  ))
                : geometry.bars.map((bar, index) => (
                    <rect
                      key={index}
                      data-partial={bar.partial}
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      fill={bar.partial ? `url(#${patternId})` : accent}
                      opacity={bar.partial ? 1 : 0.8}
                    />
                  ))}
            </g>
          ) : (
            <>
              <path
                d={geometry.path}
                fill="none"
                stroke={accent}
                strokeWidth={compact ? "1.5" : "2.2"}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
              {geometry.markers.map((point, index) => (
                <circle
                  key={index}
                  cx={point.x}
                  cy={point.y}
                  r={compact ? 2.5 : 3}
                  fill={accent}
                />
              ))}
            </>
          )}
          {!compact && selected && (
            <g>
              <line
                x1={geometry.x(selected.time)}
                x2={geometry.x(selected.time)}
                y1="0"
                y2={height - 12}
                stroke={accent}
                strokeDasharray="3 4"
                opacity=".55"
              />
              {selected.value !== null && (
                <circle
                  cx={geometry.x(selected.time)}
                  cy={geometry.y(selected.value)}
                  r="4"
                  fill={accent}
                  stroke="var(--paper)"
                  strokeWidth="2"
                />
              )}
            </g>
          )}
        </g>
      </svg>
      {!compact && (
        <>
          {!available && (
            <span className="pc-chart-empty">
              No observations in this range
            </span>
          )}
          <div className="pc-chart-axis">
            <span>
              {formatChartTime(
                geometry.from,
                range.to - range.from >= 86_400_000,
              )}
            </span>
            <span>
              {formatChartTime(
                geometry.to,
                range.to - range.from >= 86_400_000,
              )}
            </span>
          </div>
          {stack && (
            <div className="pc-chart-legend" aria-label="Series legend">
              {stack.segments.map((segment) => (
                <span key={segment.id}>
                  <i
                    aria-hidden="true"
                    style={{ background: chartColorValue(segment.color) }}
                  />
                  {segment.label}
                </span>
              ))}
            </div>
          )}
          <div
            className="pc-chart-inspect"
            aria-live="polite"
            aria-atomic="true"
          >
            {selected ? (
              <>
                <strong>
                  {stack ? "Total: " : ""}
                  {formatChartNumber(selected.value, false)} {unit}
                </strong>
                <span>
                  {formatChartTime(selected.time)}
                  {kind === "bar" ? " · bucket start" : ""}
                  {selected.partial ||
                  stack?.segments.some(
                    (segment) =>
                      segment.points.find(
                        (point) => point.time === selected.time,
                      )?.partial,
                  )
                    ? " · partial"
                    : ""}
                </span>
                {stack && (
                  <div className="pc-chart-segment-values">
                    {stack.segments.map((segment) => (
                      <span key={segment.id}>
                        {segment.label}:{" "}
                        {formatChartNumber(
                          segment.points.find(
                            (point) => point.time === selected.time,
                          )?.value,
                          false,
                        )}{" "}
                        {unit}
                      </span>
                    ))}
                    {stack.incompleteTimes.includes(selected.time) && (
                      <span>Breakdown unavailable</span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <span>
                {kind === "bar"
                  ? chartBucketCaption(bucketMs)
                  : "Gaps indicate unavailable observations"}
              </span>
            )}
          </div>
          <span id={descriptionId} className="pc-chart-sr-only">
            Use left and right arrow keys to inspect observations. Missing
            values are not zero. Times are UTC.
          </span>
        </>
      )}
    </div>
  );
}

export function ChartCard(props: ChartCardProps) {
  const {
    id,
    title,
    unit,
    points,
    range,
    sourceAt,
    coverage,
    loading = false,
    error,
    onRetry,
    compact = false,
  } = props;
  const stale = Boolean(props.stale || error);
  const [open, setOpen] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("chart") === id,
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId(),
    coverageId = useId();
  const prepared = useMemo(
    () => chartGeometry(points, range, props.kind, 700, 150, props.bucketMs),
    [points, range.from, range.to, props.kind, props.bucketMs],
  );
  const last = prepared.points.at(-1);
  const now = Date.now();
  const summaryBucket = Math.floor(now / (props.bucketMs || 3_600_000));
  const summary = useMemo(
    () =>
      summarizeChart(points, range, props.kind, {
        bucketMs: props.bucketMs,
        aggregate: props.aggregate,
        totalLabel: props.totalLabel,
        now,
      }),
    [
      points,
      range.from,
      range.to,
      props.kind,
      props.bucketMs,
      props.aggregate,
      props.totalLabel,
      summaryBucket,
    ],
  );
  const valueCaption =
    props.valueCaption ??
    chartValueCaption(
      props.kind,
      props.aggregate,
      last?.time,
      props.bucketMs,
      now,
    );
  const periodSummary = summary.total && (
    <div className="pc-chart-period-total">
      <span>{summary.total.label}</span>
      <strong
        title={`${formatChartNumber(summary.total.value, false)} ${unit}`}
      >
        {formatChartNumber(summary.total.value)} <small>{unit}</small>
      </strong>
    </div>
  );
  const link = () => props.shareUrl ?? chartShareUrl(window.location.href, id);
  const exportCoverage = `${coverage}${prepared.truncated ? " · Latest 2,048 observations" : ""}`;

  useEffect(() => {
    const changed = () =>
      setOpen(new URLSearchParams(window.location.search).get("chart") === id);
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, [id]);
  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (!element) return;
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : opener.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected)
        previousFocus.focus({ preventScroll: true });
    };
  }, [open]);
  function close() {
    setOpen(false);
    reset();
    const url = new URL(window.location.href);
    if (url.searchParams.get("chart") === id) {
      url.searchParams.delete("chart");
      window.history.replaceState(window.history.state, "", url);
    }
  }
  function snapshot(): ChartExportSnapshot {
    return {
      title,
      unit,
      kind: props.kind,
      points: prepared.points.map((point) => ({ ...point })),
      segments: cloneChartSegments(props.segments),
      range: { ...range },
      sourceAt,
      timestampLabel: props.timestampLabel,
      coverage: exportCoverage,
      stale,
      color: props.color ?? "lavender",
      bucketMs: props.bucketMs,
      valueLabel: props.valueLabel,
      valueCaption,
      summary,
    };
  }
  async function png(frozen = snapshot()) {
    const { renderChartPng } = await import("../lib/chart-export");
    return renderChartPng(frozen);
  }
  const {
    busy,
    message,
    manualLink,
    readyFile,
    copyLink,
    download,
    share,
    reset,
  } = useImageActions({
    getLink: link,
    linkLabel: "chart",
    imageLabel: "Chart",
    capture: () => {
      const frozen = snapshot();
      return {
        filename: chartFilename(id),
        title: `${frozen.title} · paperclub`,
        text: `${frozen.range.label} · ${frozen.coverage}`,
        url: link(),
        render: () => png(frozen),
      };
    },
  });
  const status =
    !points.length && loading
      ? "Loading"
      : stale
        ? "Last available"
        : `${props.timestampLabel ? `${props.timestampLabel}: ` : ""}${formatChartTime(sourceAt)}`;
  return (
    <section
      className={`pc-chart-card${compact ? " pc-chart-card--compact" : ""}`}
      aria-label={`${title} chart card`}
      title={compact ? exportCoverage : undefined}
    >
      {props.preview ? (
        <button
          type="button"
          ref={opener}
          aria-label={`Expand ${title} chart`}
          onClick={() => { reset(); setOpen(true); }}
        >
          {props.preview}
          <ExpandIcon />
        </button>
      ) : (
      <>
      <div className="pc-chart-body">
        <div className="pc-chart-heading">
          <h3>{title}</h3>
          <button
            ref={opener}
            type="button"
            className="pc-chart-expand"
            aria-label={`Expand ${title} chart`}
            onClick={() => {
              reset();
              setOpen(true);
            }}
          >
            <ExpandIcon />
          </button>
        </div>
        <div className="pc-chart-headline">
          <strong
            title={
              props.valueTitle ??
              `${formatChartNumber(last?.value, false)} ${unit}`
            }
          >
            {props.valueLabel ?? formatChartNumber(last?.value)}
          </strong>
          <span>{unit}</span>
          <span>· {valueCaption}</span>
          {compact && <ChartPlot {...props} compact />}
        </div>
        {periodSummary ?? (props.reservePeriodSummary && !compact && (
          <div className="pc-chart-period-total" aria-hidden="true">
            <strong>&nbsp;</strong>
          </div>
        ))}
        {!compact && <ChartPlot {...props} />}
      </div>
      <div className="pc-chart-footer">
        <div className="pc-chart-meta">
          <span>
            {range.label} · {status}
          </span>
          {!compact && <span title={exportCoverage}>{exportCoverage}</span>}
          <span className="pc-chart-bucket-coverage">{summary.coverage}</span>
        </div>
        {error && onRetry && (
          <button type="button" className="pc-chart-retry" onClick={onRetry}>
            Retry {title.toLowerCase()}
          </button>
        )}
      </div>
      </>
      )}
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            className="pc-chart-dialog"
            aria-labelledby={titleId}
            aria-describedby={coverageId}
            onCancel={(event) => {
              event.preventDefault();
              close();
            }}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                const rect = event.currentTarget.getBoundingClientRect();
                if (
                  event.clientX < rect.left ||
                  event.clientX > rect.right ||
                  event.clientY < rect.top ||
                  event.clientY > rect.bottom
                )
                  close();
              }
            }}
          >
            <div className="pc-chart-dialog-header">
              <span className="pc-chart-brand">paperclub.</span>
              <button
                ref={closeButton}
                type="button"
                className="pc-chart-close"
                aria-label={`Close ${title} chart`}
                onClick={close}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  aria-hidden="true"
                >
                  <path d="m6 6 12 12M6 18 18 6" />
                </svg>
              </button>
            </div>
            <div className="pc-chart-dialog-title">
              <h2 id={titleId}>{title}</h2>
              <span>{range.label}</span>
            </div>
            <div className="pc-chart-headline">
              <strong
                title={
                  props.valueTitle ??
                  `${formatChartNumber(last?.value, false)} ${unit}`
                }
              >
                {props.valueLabel ?? formatChartNumber(last?.value)}
              </strong>
              <span>{unit}</span>
              <span>· {valueCaption}</span>
              <small>{status}</small>
            </div>
            {periodSummary}
            <ChartPlot {...props} expanded compact={false} />
            <p id={coverageId} className="pc-chart-coverage">
              {exportCoverage}
            </p>
            <p className="pc-chart-bucket-coverage">{summary.coverage}</p>
            <p className="pc-chart-stamp">
              {props.timestampLabel ?? "Data timestamp"}:{" "}
              {formatChartTime(sourceAt)}
              {stale ? " · Last available" : ""}
            </p>
            {error && onRetry && (
              <button
                type="button"
                className="pc-chart-retry"
                onClick={onRetry}
              >
                Retry {title.toLowerCase()}
              </button>
            )}
            <div className="pc-chart-actions">
              <button type="button" disabled={busy} onClick={download}>
                {busy ? "Preparing image…" : "Download PNG"}
              </button>
              <button type="button" disabled={busy} onClick={share}>
                {readyFile ? "Share image" : "Share"}
              </button>
              <button type="button" disabled={busy} onClick={copyLink}>
                Copy chart link
              </button>
            </div>
            <p className="pc-chart-action-status" role="status">
              {message}
            </p>
            {manualLink && (
              <label className="pc-chart-link">
                Chart link
                <input
                  readOnly
                  value={manualLink}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            )}
          </dialog>,
          document.body,
        )}
    </section>
  );
}

export default ChartCard;
