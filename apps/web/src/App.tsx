import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Account,
  AccountsResponse,
  AssetMarketResponse,
  LeaderboardResponse,
  RwaSnapshotResponse,
  TradeEvent,
} from "../../../packages/shared/src/types";
import { fetchJson } from "./lib/api";
import { reportRankingsEvent } from "./lib/rankings-usage";
import {
  formatRawUsd,
  formatUsd,
  rawToNumber,
  relativeTime,
  shortAddress,
} from "./lib/format";
import { WalletDrawer, prefetchWallet } from "./components/WalletDrawer";
import { DataInfoDialog } from "./components/DataInfoDialog";
import { Avatar } from "./components/Avatar";
import { AssetsView } from "./components/AssetsView";
import { LeaderboardView } from "./components/LeaderboardView";
import { OverviewCharts } from "./components/OverviewCharts";
import { OpenPnlLeaders } from "./components/OpenPnlLeaders";
import {
  LiquidationSummary,
  LiquidationsView,
} from "./components/LiquidationsView";
import { PositionMetrics } from "./components/PositionMetrics";
import { Sp500OverviewBanner } from "./components/Sp500OverviewBanner";
import { Sp500ShowcaseView } from "./components/Sp500ShowcaseView";
import { readDashboardRoute, type DashboardView } from "./lib/navigation";
import { useAnalytics } from "./lib/use-analytics";
import { useOverview } from "./lib/use-overview";
import { useFollowing } from "./lib/use-following";
import { FOLLOWING_LIMIT } from "./lib/following-storage";
import { FollowingView } from "./components/FollowingView";
import { StakerYieldMetric } from "./components/StakerYield";

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
    northeast: <path d="M6 18 18 6M6 6h12v12" />,
    star: (
      <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.6l6.2-.9z" />
    ),
    circle: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6m0-10v1" />
      </>
    ),
    left: <path d="m14 6-6 6 6 6" />,
    right: <path d="m10 6 6 6-6 6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.arrow}
    </svg>
  );
}
function PaperMark({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
    >
      <g transform="translate(0 3.5)" fill="currentColor">
        <path d="M8 12 27 25 19 31Z" opacity=".55" />
        <path d="M2 22 18 28 23 36 14 31Z" opacity=".75" />
        <path d="m23 5 7 22-8 7-6-5Z" />
        <path d="m16 29 14-2 6-11h3l7 7-8-2-3 10-12 5Z" opacity=".85" />
        <path d="m16 29 14-2-7 9Z" opacity=".75" />
      </g>
    </svg>
  );
}

function TradeFeed({
  trades,
  onWallet,
  connected,
}: {
  trades: TradeEvent[];
  onWallet: (address: string) => void;
  connected: boolean;
}) {
  const [market, setMarket] = useState("All");
  const [paused, setPaused] = useState(false);
  const frozen = useRef<TradeEvent[]>([]);
  const [held, setHeld] = useState({
    pointer: false,
    focus: false,
    press: false,
  });
  const stopped = paused || held.pointer || held.focus || held.press;
  const hold = (kind: "pointer" | "focus" | "press") => {
    if (!stopped) frozen.current = trades;
    setHeld((value) => ({ ...value, [kind]: true }));
  };
  useEffect(() => {
    if (!held.press) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Keep a touched target frozen through click, including a release outside
    // the list; pointer cancellation must not leave the feed stuck.
    const release = () => {
      timer = setTimeout(
        () => setHeld((value) => ({ ...value, press: false })),
        0,
      );
    };
    const cancel = () => setHeld((value) => ({ ...value, press: false }));
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", cancel);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [held.press]);
  const visible = (stopped ? frozen.current : trades)
    .filter(
      (t) =>
        market === "All" ||
        t.instrument === (market === "BTC" ? 0 : market === "ETH" ? 1 : 2),
    )
    .slice(0, 10);
  return (
    <section className="activity-panel" id="activity">
      <div className="section-heading">
        <h2>Live trades</h2>
        <span className="feed-read-state">
          {!paused && stopped ? "Paused while reading" : ""}
        </span>
        <button
          className="text-button pause-button"
          onClick={() => {
            if (!stopped) frozen.current = trades;
            setPaused(!paused);
          }}
        >
          {paused ? "Resume" : "Pause"}
        </button>
      </div>
      <div className="feed-filters">
        {["All", "BTC", "ETH", "SP500"].map((m) => (
          <button
            key={m}
            onClick={() => setMarket(m)}
            aria-pressed={market === m}
          >
            {m === "All" ? "All markets" : m}
          </button>
        ))}
        <span
          className={`connection-dot ${connected ? "" : "waiting"}`}
          title={
            stopped
              ? "Feed paused while reading"
              : connected
                ? "Public stream connected"
                : "Public stream reconnecting"
          }
        />
      </div>
      <div className="trade-stage">
        {visible.length ? (
          <div
            className="trade-list"
            onPointerDownCapture={() => hold("press")}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") hold("pointer");
            }}
            onPointerLeave={() =>
              setHeld((value) => ({ ...value, pointer: false }))
            }
            onFocusCapture={() => hold("focus")}
            onBlurCapture={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget))
                setHeld((value) => ({ ...value, focus: false }));
            }}
          >
            {visible.map((trade, slot) => (
              <button
                // Slots replace their contents instead of moving nine existing
                // controls on every tick. Interaction freezes the selected targets.
                key={slot}
                data-trade-id={trade.id}
                className="trade-row"
                onClick={() => onWallet(trade.wallet)}
              >
                <Avatar address={trade.wallet} />
                <span className="trade-description">
                  <strong>{shortAddress(trade.wallet)}</strong>
                  <span>
                    {trade.kind === "liq"
                      ? "Liquidated"
                      : trade.kind === "close"
                        ? "Closed"
                        : "Opened"}{" "}
                    {trade.instrument === 0
                      ? "BTC"
                      : trade.instrument === 1
                        ? "ETH"
                        : trade.instrument === 2
                          ? "SP500"
                          : `Asset ${trade.instrument}`}{" "}
                    <span
                      className={
                        trade.side === "long" ? "positive" : "negative"
                      }
                    >
                      {trade.side}
                    </span>{" "}
                    · {trade.leverage}×
                  </span>
                </span>
                <span className="trade-amount">
                  {formatUsd(trade.notionalUsd, true)}
                  <small>{relativeTime(trade.ts)}</small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="activity-empty">
            <div className="empty-orbit">
              <PaperMark size={39} />
            </div>
            <h3>{paused ? "Feed paused" : "No recent trades"}</h3>
            <p>
              {paused
                ? "Resume to see new activity."
                : "Opens, closes, and liquidations appear here."}
            </p>
            <span className="waiting-label">
              <i />
              {connected ? "Stream connected" : "Connecting"}
            </span>
          </div>
        )}
      </div>
      <div className="panel-footnote">
        Public executions · recent activity <Icon name="circle" size={13} />
      </div>
    </section>
  );
}

function App() {
  const [section, setSection] = useState<DashboardView>(
    () => readDashboardRoute(location.search).view,
  );
  const [asset, setAsset] = useState(
    () => readDashboardRoute(location.search).asset,
  );
  const [ranking, setRanking] = useState(() => readDashboardRoute(location.search).metric);
  const shortcutTap = useRef<string | null>(null);
  const topics =
    section === "assets"
      ? `overview,asset:${asset}`
      : section === "liquidations"
        ? "overview,liquidations"
        : section === "overview"
          ? "overview,trades"
          : "overview";
  const { data, error, transport } = useOverview(topics);
  const [accountsState, setAccountsState] = useState<{
    key: string;
    data: AccountsResponse;
  } | null>(null);
  const [accountsError, setAccountsError] = useState("");
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState("currentBalance");
  const [page, setPage] = useState(0);
  const walletPageSize = 25;
  const accountsKey = JSON.stringify([
    debouncedQuery,
    sort,
    page,
    walletPageSize,
  ]);
  const accounts =
    accountsState?.key === accountsKey ? accountsState.data : null;
  const [retry, setRetry] = useState(0);
  const { following, toggle: toggleFollowing } = useFollowing();
  const [wallet, setWallet] = useState<string | null>(() => {
    const a = new URLSearchParams(location.search).get("wallet");
    return a && /^0x[a-fA-F0-9]{40}$/.test(a) ? a : null;
  });
  const [info, setInfo] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const search = useRef<HTMLInputElement>(null);
  const cancelPrefetch = useRef<(() => void) | undefined>(undefined);
  const summary = data?.summary;
  const tvl = rawToNumber(summary?.balances.tvl);
  const paperSupply = rawToNumber(summary?.paper.supply);
  const sourceOld =
    !data?.status.sourceAt ||
    clock - data.status.sourceAt > 60000 ||
    data.status.stale;
  const streamLive = transport && data?.status.stream === "connected";
  const rwaQuery = useAnalytics<RwaSnapshotResponse>("/api/rwa");
  const sp500LiveMarket = useAnalytics<AssetMarketResponse>(
    "/api/assets/2/market?window=15m",
    { liveAsset: 2 },
  );

  useEffect(() => {
    if (query.trim() === debouncedQuery) return;
    const timeout = setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(timeout);
  }, [query, debouncedQuery]);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 10000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (section !== "wallets") return;
    const controller = new AbortController();
    let pending = false;
    const params = new URLSearchParams({
      q: debouncedQuery,
      sort,
      page: String(page),
      pageSize: String(walletPageSize),
    });
    const refresh = async (foreground = false) => {
      if (pending || document.hidden || section !== "wallets") return;
      pending = true;
      if (foreground) {
        setLoadingAccounts(true);
        setAccountsError("");
      }
      try {
        const response = await fetchJson<AccountsResponse>(
          `/api/accounts?${params}`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted)
          setAccountsState({ key: accountsKey, data: response });
        setAccountsError("");
      } catch (e) {
        if (!controller.signal.aborted) setAccountsError((e as Error).message);
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoadingAccounts(false);
      }
    };
    void refresh(true);
    const timer = setInterval(() => void refresh(), 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [debouncedQuery, sort, page, retry, section, walletPageSize, accountsKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        search.current?.focus();
      }
      if (e.key === "Escape") setInfo(false);
    };
    const pop = () => {
      const route = readDashboardRoute(location.search);
      shortcutTap.current = null;
      setRanking(route.metric);
      setSection(route.view);
      setAsset(route.asset);
      const a = new URLSearchParams(location.search).get("wallet");
      setWallet(a && /^0x[a-fA-F0-9]{40}$/.test(a) ? a : null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", pop);
    };
  }, []);
  const openWallet = useCallback((address: string) => {
    setWallet(address);
    const url = new URL(location.href);
    url.searchParams.set("wallet", address);
    history.pushState(null, "", url);
  }, []);
  const closeWallet = useCallback(() => {
    setWallet(null);
    const url = new URL(location.href);
    url.searchParams.delete("wallet");
    history.replaceState(null, "", url);
  }, []);
  const navigate = (
    next: DashboardView, nextAsset = asset,
    metric: LeaderboardResponse["metric"] = next === "leaderboard" && section === next ? ranking : "pnl",
  ) => {
    shortcutTap.current = null;
    setRanking(metric);
    if (next !== section) setPage(0);
    setSection(next);
    setAsset(nextAsset);
    const url = new URL(location.href);
    if (next === "overview") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    if (next === "leaderboard" && metric !== "pnl") url.searchParams.set("metric", metric);
    else url.searchParams.delete("metric");
    if (next === "assets") url.searchParams.set("asset", String(nextAsset));
    else url.searchParams.delete("asset");
    if (url.href !== location.href) history.pushState(null, "", url);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const openPaperRankings = () => {
    navigate("leaderboard", asset, "paper");
    const id = globalThis.crypto?.randomUUID?.();
    if (id) {
      shortcutTap.current = id;
      reportRankingsEvent(id, "tap");
    }
  };
  const changeRanking = (metric: LeaderboardResponse["metric"]) => {
    if (metric === ranking) return;
    shortcutTap.current = null;
    setRanking(metric);
    const url = new URL(location.href);
    if (metric === "pnl") url.searchParams.delete("metric");
    else url.searchParams.set("metric", metric);
    history.replaceState(null, "", url);
  };
  const openRankedWallet = (address: string) => {
    openWallet(address);
    if (shortcutTap.current && ranking === "paper") {
      reportRankingsEvent(shortcutTap.current, "wallet-open");
      shortcutTap.current = null;
    }
  };
  const toggleFollow = (account: Account) =>
    toggleFollowing(account.address, account.leaderboardName);
  const displayAccounts = (accounts?.accounts ?? []).slice(0, walletPageSize);
  const selectedName =
    accounts?.accounts.find(
      (account) => account.address.toLowerCase() === wallet?.toLowerCase(),
    )?.leaderboardName ||
    following.find((identity) => identity.address === wallet?.toLowerCase())
      ?.nameHint;

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="site-header">
        <div className="header-inner">
          <button
            className="wordmark"
            aria-label="paperclub overview"
            onClick={() => navigate("overview")}
          >
            <PaperMark />
            <span>
              paperclub<span className="wordmark-dot">.</span>
            </span>
          </button>
          <nav aria-label="Main navigation">
            {(
              [
                "overview",
                "sp500",
                "wallets",
                "assets",
                "leaderboard",
                "liquidations",
                "following",
              ] as const
            ).map((item) => (
              <button
                key={item}
                className={section === item ? "active" : ""}
                aria-current={section === item ? "page" : undefined}
                onClick={() => navigate(item)}
              >
                {item === "sp500" ? (
                  <>
                    <span className="sp500-nav-dot" aria-hidden="true" />
                    SP500
                  </>
                ) : (
                  item[0].toUpperCase() + item.slice(1)
                )}
                {item === "following" && following.length > 0 && (
                  <span className="nav-count">{following.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="header-search">
            <Icon name="search" size={16} />
            <input
              ref={search}
              aria-label="Search wallets"
              placeholder="Find a wallet or name"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (section !== "wallets" && section !== "following")
                  navigate("wallets");
              }}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  /^0x[a-fA-F0-9]{40}$/.test(query.trim())
                )
                  openWallet(query.trim());
              }}
            />
            <kbd>⌘ K</kbd>
          </div>
          <button
            className="header-about"
            onClick={() => setInfo(true)}
            aria-label="About this data"
          >
            <Icon name="circle" />
          </button>
        </div>
      </header>
      <main
        id="main"
        className={`page-shell ${section === "overview" ? "overview-page" : ""}`}
      >
        <h1 className="sr-only">Papertrade analytics</h1>
        {section === "overview" && (
          <button className="paper-rankings-shortcut" onClick={openPaperRankings}>
            PAPER rankings <Icon name="arrow" size={16} />
          </button>
        )}
        {(section === "overview" || section === "wallets") && (
          <section className="overview-board" aria-label="Protocol overview">
            <div className="metrics-row">
              <div className="metric">
                <span className="metric-label">
                  TVL{" "}
                  <button
                    aria-label="View data status"
                    onClick={() => setInfo(true)}
                  >
                    <Icon name="circle" size={13} />
                  </button>
                </span>
                <strong className={!summary ? "skeleton-text" : ""}>
                  {formatUsd(tvl, true)}
                </strong>
                <span className="metric-note">USDC · protocol-reported</span>
              </div>
              <StakerYieldMetric />
              <div className="metric">
                <span className="metric-label">Trading volume</span>
                <strong>{formatRawUsd(summary?.activity.volume, true)}</strong>
                <span className="metric-note">Lifetime notional</span>
              </div>
              <div className="metric">
                <span className="metric-label">Open positions</span>
                <strong>
                  {summary?.activity.open.toLocaleString("en-US") ?? "—"}
                </strong>
                <span className="metric-note">Across BTC, ETH &amp; SP500</span>
              </div>
              <div className="metric">
                <span className="metric-label">PAPER supply</span>
                <strong
                  title={
                    paperSupply === null
                      ? undefined
                      : `${paperSupply.toLocaleString("en-US", { maximumFractionDigits: 2 })} PAPER`
                  }
                >
                  {paperSupply?.toLocaleString("en-US", {
                    notation: "compact",
                    maximumFractionDigits: 2,
                  }) ?? "—"}
                </strong>
                <span className="metric-note">PAPER · total supply</span>
              </div>
            </div>
            <div className="board-status">
              {section === "overview" && (
                <LiquidationSummary onOpen={() => navigate("liquidations")} />
              )}
              <span className={`freshness ${sourceOld ? "stale" : ""}`}>
                <i />
                {!data
                  ? "Connecting"
                  : sourceOld
                    ? "Last known snapshot"
                    : "Updating"}
                <span className="freshness-time">
                  {" "}
                  · {relativeTime(data?.status.sourceAt)}
                </span>
              </span>
            </div>
            {error && (
              <p className="inline-notice" role="status">
                {data ? "Showing the last available snapshot. " : ""}
                {error}
              </p>
            )}
          </section>
        )}

        {section === "overview" && (
          <div className="sp500-banner-wrap">
            <Sp500OverviewBanner
              rwa={rwaQuery.data}
              liveMarket={sp500LiveMarket.data}
              onOpenShowcase={() => navigate("sp500")}
            />
          </div>
        )}
        {section === "overview" && <OverviewCharts />}
        {section === "overview" && <PositionMetrics />}
        {section === "overview" && (
          <div className="overview-activity-grid">
            <OpenPnlLeaders
              onWallet={openWallet}
              onBrowse={() => navigate("wallets")}
            />
            <TradeFeed
              trades={data?.trades ?? []}
              onWallet={openWallet}
              connected={Boolean(streamLive)}
            />
          </div>
        )}

        {section === "sp500" && (
          <Sp500ShowcaseView
            rwa={rwaQuery.data}
            liveMarket={sp500LiveMarket.data}
            loading={rwaQuery.loading}
            connected={transport}
            onSelectWallet={openWallet}
          />
        )}

        {section === "assets" && (
          <AssetsView
            instrument={asset}
            connected={transport}
            onSelect={(instrument) => navigate("assets", instrument)}
            onWallet={openWallet}
          />
        )}
        {section === "leaderboard" && (
          <LeaderboardView metric={ranking} setMetric={changeRanking} onWallet={openRankedWallet} />
        )}
        {section === "liquidations" && (
          <LiquidationsView
            onWallet={openWallet}
            connected={Boolean(streamLive)}
          />
        )}

        {section === "following" && (
          <FollowingView
            following={following}
            query={debouncedQuery}
            onUnfollow={(address) => toggleFollowing(address)}
            onWallet={openWallet}
            onBrowse={() => navigate("wallets")}
            onClearSearch={() => setQuery("")}
          />
        )}
        {section === "wallets" && (
          <section className="community-section" id="wallets">
            <div className="community-heading">
              <div>
                <h2>
                  Wallets
                  <span className="heading-count">
                    {accounts?.summary.uniqueAccounts?.toLocaleString() ?? "—"}
                  </span>
                </h2>
              </div>
              <div className="community-controls">
                <label htmlFor="sort-wallets">Sort by</label>
                <select
                  id="sort-wallets"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="currentBalance">Balance</option>
                  <option value="lastActiveTs">Recent activity</option>
                  <option value="totalVolume">Volume</option>
                  <option value="realizedPnl">Realized PnL</option>
                </select>
              </div>
            </div>
            {query && (
              <div className="search-summary">
                <span>
                  Results for <strong>{query}</strong>
                </span>
                <button className="text-button" onClick={() => setQuery("")}>
                  Clear <Icon name="close" size={13} />
                </button>
              </div>
            )}
            {accountsError && accounts && (
              <p className="inline-notice" role="status">
                Showing the saved directory. {accountsError}
              </p>
            )}
            {accountsError && !accounts ? (
              <div className="table-empty">
                <h3>Unable to load wallets</h3>
                <p>{accountsError}</p>
                <button
                  className="outline-button"
                  onClick={() => setRetry((x) => x + 1)}
                >
                  Try again
                </button>
              </div>
            ) : (
              <>
                <div
                  className={`table-scroll ${loadingAccounts ? "table-loading" : ""}`}
                  aria-busy={loadingAccounts}
                >
                  <table className="wallet-table">
                    <thead>
                      <tr>
                        <th className="rank-cell">NO.</th>
                        <th>WALLET</th>
                        <th className="numeric">BALANCE</th>
                        <th className="numeric">REALIZED PNL</th>
                        <th
                          className="numeric trade-count-cell"
                          title="Observed opens, closes and liquidations over 24 hours. Available collected activity; not lifetime completed trades."
                        >
                          TRADES · 24H
                        </th>
                        <th className="numeric volume-cell">VOLUME</th>
                        <th className="last-seen">LAST ACTIVE</th>
                        <th>
                          <span className="sr-only">Follow wallet</span>
                        </th>
                        <th>
                          <span className="sr-only">Open wallet</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {loadingAccounts && !accounts
                        ? Array.from({ length: walletPageSize }, (_, i) => (
                            <tr key={i} className="skeleton-row">
                              <td className="rank-cell">
                                {String(i + 1).padStart(2, "0")}
                              </td>
                              <td>
                                <span className="skeleton-line" />
                              </td>
                              {[
                                "numeric",
                                "numeric",
                                "numeric trade-count-cell",
                                "numeric volume-cell",
                                "last-seen",
                                "",
                                "",
                              ].map((className, column) => (
                                <td key={column} className={className}>
                                  {column < 5 && (
                                    <span className="skeleton-line short" />
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))
                        : displayAccounts.map((account, i) => {
                            const pnl = rawToNumber(account.realizedPnl) ?? 0;
                            const countAvailable =
                              Number.isSafeInteger(account.tradeCount24h) &&
                              account.tradeCount24h! >= 0;
                            const countAt = account.tradeCount24hAt;
                            const countDated =
                              typeof countAt === "number" &&
                              Number.isSafeInteger(countAt) &&
                              countAt > 0 &&
                              countAt <= 8.64e15;
                            const countDelayed =
                              account.tradeCount24hStale ||
                              (countDated && clock - countAt > 60000);
                            const saved = following.some(
                              (a) =>
                                a.address.toLowerCase() ===
                                account.address.toLowerCase(),
                            );
                            return (
                              <tr key={account.address}>
                                <td className="rank-cell">
                                  {String(
                                    page * walletPageSize + i + 1,
                                  ).padStart(2, "0")}
                                </td>
                                <td>
                                  <button
                                    className="wallet-identity"
                                    onMouseEnter={() => {
                                      cancelPrefetch.current?.();
                                      cancelPrefetch.current = prefetchWallet(
                                        account.address,
                                      );
                                    }}
                                    onMouseLeave={() =>
                                      cancelPrefetch.current?.()
                                    }
                                    onFocus={() => {
                                      cancelPrefetch.current?.();
                                      cancelPrefetch.current = prefetchWallet(
                                        account.address,
                                      );
                                    }}
                                    onBlur={() => cancelPrefetch.current?.()}
                                    onClick={() => openWallet(account.address)}
                                  >
                                    <Avatar address={account.address} />
                                    <span>
                                      <strong>
                                        {account.leaderboardName ||
                                          shortAddress(account.address)}
                                      </strong>
                                      <span>
                                        {account.leaderboardName
                                          ? shortAddress(account.address)
                                          : "Papertrade wallet"}
                                      </span>
                                    </span>
                                  </button>
                                </td>
                                <td className="numeric table-balance">
                                  {formatRawUsd(account.currentBalance)}
                                </td>
                                <td
                                  className={`numeric ${pnl > 0 ? "positive" : pnl < 0 ? "negative" : "muted"}`}
                                >
                                  {pnl > 0 ? "+" : ""}
                                  {formatRawUsd(account.realizedPnl)}
                                </td>
                                <td
                                  className={`numeric trade-count-cell ${countDelayed ? "muted" : ""}`}
                                  title={`${countDelayed ? "Last available · " : ""}Observed opens, closes and liquidations over 24 hours${countDated ? ` ending ${new Date(countAt).toLocaleString()}` : ""}. Collection may be partial.`}
                                >
                                  {countAvailable
                                    ? account.tradeCount24h!.toLocaleString(
                                        "en-US",
                                      )
                                    : "—"}
                                  {countAvailable && countDelayed && (
                                    <span aria-label="Last available trade count">
                                      {" "}
                                      *
                                    </span>
                                  )}
                                </td>
                                <td className="numeric volume-cell">
                                  {formatRawUsd(account.totalVolume, true)}
                                </td>
                                <td className="last-seen muted">
                                  {relativeTime(account.lastActiveTs)}
                                </td>
                                <td>
                                  <button
                                    className={`star-button ${saved ? "saved" : ""}`}
                                    aria-label={`${saved ? "Unfollow" : "Follow"} ${account.leaderboardName || shortAddress(account.address)}`}
                                    aria-pressed={saved}
                                    disabled={
                                      !saved &&
                                      following.length >= FOLLOWING_LIMIT
                                    }
                                    title={
                                      !saved &&
                                      following.length >= FOLLOWING_LIMIT
                                        ? "Following limit reached (100 wallets). Unfollow one to add another."
                                        : undefined
                                    }
                                    onClick={() => toggleFollow(account)}
                                  >
                                    <Icon name="star" size={17} />
                                  </button>
                                </td>
                                <td>
                                  <button
                                    className="row-arrow"
                                    onClick={() => openWallet(account.address)}
                                    aria-label={`Explore ${shortAddress(account.address)}`}
                                  >
                                    <Icon name="northeast" size={17} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                    </tbody>
                  </table>
                </div>
                {!loadingAccounts && !displayAccounts.length && (
                  <div className="table-empty">
                    <PaperMark size={30} />
                    <h3>No wallets found</h3>
                    <p>Try a full wallet address or a different public name.</p>
                  </div>
                )}
              </>
            )}
            <div className="table-footer">
              <span>
                {`${accounts?.count?.toLocaleString() ?? "—"} public accounts${accounts?.stale ? " · cached directory" : ""}`}
                <span className="wallet-trade-note">
                  24h trades · observed opens, closes &amp; liquidations
                  {displayAccounts.some(
                    (account) =>
                      account.tradeCount24hStale ||
                      (account.tradeCount24hAt &&
                        clock - account.tradeCount24hAt > 60000),
                  ) && " · * Last available"}
                </span>
              </span>
              <div className="pagination">
                <button
                  aria-label="Previous page"
                  disabled={page === 0 || loadingAccounts}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <Icon name="left" size={15} />
                </button>
                <span>
                  {page + 1}{" "}
                  <span className="muted">
                    / {accounts?.pageInfo.totalPages ?? "—"}
                  </span>
                </span>
                <button
                  aria-label="Next page"
                  disabled={
                    !accounts ||
                    page + 1 >= accounts.pageInfo.totalPages ||
                    loadingAccounts
                  }
                  onClick={() => setPage((p) => p + 1)}
                >
                  <Icon name="right" size={15} />
                </button>
              </div>
            </div>
          </section>
        )}

        <footer className="site-footer">
          <span className="footer-brand">paperclub.</span>
          <span>Independent Papertrade analytics</span>
          <div>
            <button onClick={() => setInfo(true)}>Data & sources</button>
            <a
              href="https://exchange.papertrade.xyz/trade/btc"
              target="_blank"
              rel="noreferrer"
            >
              Open Papertrade <Icon name="northeast" size={12} />
            </a>
          </div>
        </footer>
      </main>
      <WalletDrawer
        address={wallet}
        onClose={closeWallet}
        displayName={selectedName}
      />
      <DataInfoDialog
        open={info}
        onClose={() => setInfo(false)}
        status={data?.status ?? null}
      />
    </>
  );
}
export default App;
