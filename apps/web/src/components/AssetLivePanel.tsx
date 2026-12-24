import { marketLabel } from "../../../../packages/shared/src/markets";
import { useState } from "react";
import type {
  MarketActivity,
  MarketSegment,
  MarketWindow,
} from "../../../../packages/shared/src/types";
import { useAssetMarket } from "../lib/use-asset-market";
import { AssetTradeGraph } from "./AssetTradeGraph";
import { AnalyticsNotice } from "./AnalyticsShared";

interface PanelProps {
  instrument: number;
  connected: boolean;
  onWallet: (address: string) => void;
}

export function AssetLivePanel(props: PanelProps) {
  const panel = useLivePanel(props.instrument);
  return <MarketPanel {...props} panel={panel} />;
}

export function useLivePanel(instrument: number) {
  const [window, setWindow] = useState<MarketWindow>("15m");
  const [segment, setSegment] = useState<MarketSegment>("all");
  const [activity, setActivity] = useState<MarketActivity>("all");
  const [minPnlUsd, setMinPnlUsd] = useState(1_000);
  const market = useAssetMarket(instrument, window, segment, minPnlUsd, activity);
  return { market, window, setWindow, segment, setSegment, activity, setActivity, minPnlUsd, setMinPnlUsd };
}

export function MarketPanel({ instrument, connected, onWallet, panel }: PanelProps & {
  panel: ReturnType<typeof useLivePanel>;
}) {
  const { market, window, setWindow, segment, setSegment, activity, setActivity, minPnlUsd, setMinPnlUsd } = panel;
  return (
    <>
      <AnalyticsNotice error={market.error} hasData={Boolean(market.data)} />
      <AssetTradeGraph
        instrument={instrument}
        symbol={marketLabel(instrument, market.data?.symbol)}
        points={market.points}
        trades={market.trades}
        chartSample={market.chartSample}
        window={window}
        onWindowChange={setWindow}
        segment={segment}
        onSegmentChange={setSegment}
        activity={activity}
        onActivityChange={setActivity}
        minPnlUsd={minPnlUsd}
        onMinPnlChange={setMinPnlUsd}
        segmentCoverage={market.segmentCoverage}
        segmentUnavailable={market.segmentUnavailable}
        price={market.price}
        receivedAt={market.data?.receivedAt ?? null}
        stale={market.stale}
        freshness={market.freshness}
        connected={connected}
        tradesCapped={market.data?.coverage.tradesCapped ?? false}
        onWallet={onWallet}
      />
      {market.error && (
        <button
          type="button"
          className="text-button"
          disabled={market.loading}
          onClick={market.refresh}
        >
          Retry live chart
        </button>
      )}
    </>
  );
}
