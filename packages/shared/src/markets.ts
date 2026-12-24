// Stable Paperdash keys, NOT the rotating Papertrade position instrumentId.
// Only verified reference feeds may supply prices. New tickers start unpriced.
export const referenceMarkets = [
  { instrument: 0, symbol: "BTC", feedCoin: "BTC", name: "Bitcoin", mark: "₿", priceScale: 10 },
  { instrument: 1, symbol: "ETH", feedCoin: "ETH", name: "Ethereum", mark: "Ξ", priceScale: 100 },
  { instrument: 2, symbol: "SP500", feedCoin: "xyz:SP500", name: "S&P 500 · Daily", mark: "500", priceScale: 1000 },
  { instrument: 3, symbol: "ANT", feedCoin: "xyz:ANT", name: "Anthropic · Daily", mark: "ANT", priceScale: 10000 },
];
export const referenceIds = referenceMarkets.map(m => m.instrument);
export const marketLabel = (id: number, symbol?: string) =>
  referenceMarkets.find(m => m.instrument === id)?.symbol ?? symbol ?? `Asset ${id}`;
export const isMarketId = (id: number) => referenceIds.includes(id) ||
  (Number.isInteger(id) && id >= 0x40000000 && id <= 0x7fffffff);
export const marketParam = (value: string | null) =>
  value !== null && /^(0|[1-9]\d{0,9})$/.test(value) && isMarketId(Number(value));
