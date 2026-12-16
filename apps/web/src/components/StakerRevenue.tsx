import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PaperEconomicsResponse } from "../../../../packages/shared/src/types";
import { allocationRateForDisplay } from "../lib/allocation-rate";
import { chartShareUrl, validChartTime } from "../lib/chart-data";
import { formatRawUsd, formatUsd, relativeTime } from "../lib/format";
import { formatYieldHours, formatYieldTime } from "../lib/staker-yield";
import { allocationTotal, revenueDate, revenueHistory, revenueLines, type RevenueChart, type RevenueWindow } from "../lib/revenue-history";
import { useImageActions } from "../lib/use-image-actions";
import { ChartCard } from "./ChartCard";
import "./staker-revenue.css";

function RevenuePreview({ chart }: { chart: RevenueChart }) {
  const id = useId();
  const lines = revenueLines(chart, 210, 62);
  if (!lines.length) return <span className="revenue-empty">Awaiting history</span>;
  return <>
    <svg aria-hidden="true" viewBox="0 0 222 78" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity=".24" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      <g transform="translate(6 7)">
        {[0, 31, 62].map(y => <path key={y} d={`M0 ${y}h210`} stroke="currentColor" opacity=".12" strokeDasharray="3 3" />)}
        {lines.map((line, i) => {
          const path = "M" + line.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join("L");
          const last = line.at(-1)!;
          return <g key={i}>
            <path d={`${path} V70 H${line[0].x} Z`} fill={`url(#${id})`} />
            <path d={path} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" fill="none" />
            {(line.length === 1 || i === lines.length - 1) &&
              <circle cx={last.x} cy={last.y} r="4" fill="currentColor" />}
          </g>;
        })}
      </g>
    </svg>
    <span className="revenue-dates">
      <span>{revenueDate.format(chart.range.from)}<span className="revenue-opening"> · {formatUsd(chart.points.find(p => p.value !== null)?.value, true)}</span></span>
      <span>{revenueDate.format(chart.range.to)}</span>
    </span>
  </>;
}

function initialWindow(): RevenueWindow {
  const params = new URLSearchParams(window.location.search);
  const value = params.get("rewards") ?? params.get("range");
  return value === "7d" || value === "all" ? value : "30d";
}

export function StakerRevenue({ data, stale, loading }: {
  data: PaperEconomicsResponse | null;
  stale: boolean;
  loading: boolean;
}) {
  const [period, setPeriod] = useState<RevenueWindow>(initialWindow);
  const charts = useMemo(() => revenueHistory(data, period), [data, period]);
  const [now, setNow] = useState(Date.now());
  const [methodOpen, setMethodOpen] = useState(false);
  const help = useRef<HTMLDivElement>(null);
  const methodId = useId();
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!methodOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !help.current?.contains(event.target))
        setMethodOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMethodOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [methodOpen]);

  const annualized = allocationRateForDisplay(data);
  const total = allocationTotal(data?.allocatedRewardsRaw);
  const sourceAt = validChartTime(data?.sourceAt) ? data.sourceAt : null;
  const delayed = stale || [sourceAt, data?.receivedAt].some(time =>
    !validChartTime(time) || now - time > 30_000 || time > now + 30_000,
  );

  const hasDaily = data?.allocationCloses?.some(p => p.value !== null);
  const link = (id: string) => {
    const url = new URL(chartShareUrl(window.location.href, id));
    url.searchParams.set("rewards", period);
    return url.toString();
  };
  const cardLink = () => {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set("rewards", period);
    url.hash = "staker-revenue";
    return url.toString();
  };
  useEffect(() => {
    if (window.location.hash === "#staker-revenue")
      document.getElementById("staker-revenue")?.scrollIntoView({ block: "center" });
  }, []);
  const actions = useImageActions({
    capture: () => ({
      filename: "paperclub-staking-rewards.png",
      title: "PAPER staking rewards",
      text: `${formatRawUsd(total, true)} allocated · ${formatRawUsd(annualized?.usdPerYearRaw, true)} annualized since trading launch`,
      url: cardLink(),
      render: async () => (await import("../lib/revenue-export")).renderRevenueCard(charts, delayed),
    }),
    getLink: cardLink,
    linkLabel: "staking rewards",
    imageLabel: "Staking rewards",
  });
  const canExport = [charts.cumulative, charts.annualized].every(chart =>
    chart.points.filter(p => p.value !== null).length >= 2);
  return (
    <section id="staker-revenue" className="staker-revenue" aria-label="Staker revenue">
      <div className="staker-revenue-heading">
        <h3>Staker revenue</h3>
        <div
          className="staker-revenue-help"
          ref={help}
          onPointerEnter={event => {
            if (event.pointerType === "mouse") setMethodOpen(true);
          }}
          onPointerLeave={() => {
            if (!help.current?.contains(document.activeElement)) setMethodOpen(false);
          }}
          onFocus={() => setMethodOpen(true)}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMethodOpen(false);
          }}
        >
          <button type="button" aria-label="How staker revenue is calculated"
            aria-describedby={methodOpen ? methodId : undefined}
            onClick={() => setMethodOpen(true)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
              <circle cx="8" cy="8" r="6.25" />
              <path d="M8 7v4M8 4.5v1" />
            </svg>
          </button>
          <div className="staker-revenue-method" id={methodId} role="tooltip" hidden={!methodOpen}>
            <p><strong>How it’s calculated</strong></p>
            <p>Total allocated is lifetime USDC allocated to stakers, including unclaimed rewards. It is not a total of claims or cash distributions.</p>
            {annualized ? (
              <>
                <p>Total allocated ÷ elapsed hours × 24 × 365</p>
                <p>{formatYieldHours(annualized.toMs - annualized.fromMs)} hours measured, including partial hours, since the announced trading start.</p>
                <p>
                  <time dateTime={new Date(annualized.fromMs).toISOString()}>{formatYieldTime(annualized.fromMs)}</time>
                  {" → "}
                  <time dateTime={new Date(annualized.toMs).toISOString()}>{formatYieldTime(annualized.toMs)}</time>
                </p>
                <p>Verified prelaunch allocation baseline: {formatRawUsd(annualized.baselineRewardsRaw)}. Average daily allocations: {formatRawUsd(annualized.usdPerDayRaw)} USDC.</p>
              </>
            ) : <p>Waiting for verified trading-window allocation totals.</p>}
            <p>Historical run rate across all stakers, not a forecast or a per-token yield. Uses the source observation time; partial hours count.</p>
          </div>
        </div>
        <span className={`staker-revenue-status${delayed ? " is-stale" : ""}`}>
          {sourceAt !== null ? <>{delayed ? "Last available" : "Updated"} · <time dateTime={new Date(sourceAt).toISOString()} title={formatYieldTime(sourceAt)}>{relativeTime(sourceAt)}</time></>
            : loading ? "Loading" : "Awaiting data"}
        </span>
      </div>
      <dl>
        {([
          ["Total allocated", "Rewards allocated", "staking-revenue", total, charts.cumulative, "USDC", "Lifetime", "green"],
          ["Annualized", "Annualized staking rewards", "staking-annualized", annualized?.usdPerYearRaw, charts.annualized, "USDC / year", "Since trading launch", "lavender"],
        ] as const).map(([label, title, id, value, chart, unit, caption, color]) => (
          <div key={id}>
            <dt>{label}</dt>
            <dd>
              <strong title={formatRawUsd(value)}>{formatRawUsd(value, true)}</strong>
              <small>{unit}{color === "green" && " · lifetime"}</small>
              <ChartCard
                {...chart} id={id} title={title} unit={unit} kind="line"
                color={color} sourceAt={sourceAt} stale={delayed} loading={loading}
                valueLabel={formatRawUsd(value, true)} valueTitle={formatRawUsd(value)}
                valueCaption={caption} shareUrl={link(id)}
                preview={<RevenuePreview chart={chart} />}
                coverage={color === "green"
                  ? "Lifetime USDC allocated to all stakers, including unclaimed rewards · approximate history"
                  : "Historical run rate since trading launch · approximate history · not a forecast or per-token yield"}
              />
            </dd>
          </div>
        ))}
      </dl>
      <div className="revenue-controls">
        <div role="group" aria-label="Staker revenue history">
          {(["7d", "30d", "all"] as const).map(key => (
            <button type="button" key={key} disabled={key !== "7d" && !hasDaily}
              aria-pressed={(hasDaily ? period : "7d") === key}
              onClick={() => { actions.reset(); setPeriod(key); }}>
              {key === "all" ? "All" : key.toUpperCase()}
            </button>
          ))}
        </div>
        <button type="button" disabled={!canExport || actions.busy} onClick={actions.download}>Save PNG</button>
        <button type="button" disabled={!canExport || actions.busy} onClick={actions.share}>{actions.readyFile ? "Share image" : "Share"}</button>
      </div>
      <p className="staker-revenue-note">USDC allocated to stakers{annualized && " · annualized since trading launch"}</p>
      {actions.message && <p aria-live="polite" className="staker-revenue-note">{actions.message}</p>}
      {actions.manualLink && <input aria-label="Staking rewards link" value={actions.manualLink} readOnly onFocus={e => e.target.select()} />}
    </section>
  );
}
