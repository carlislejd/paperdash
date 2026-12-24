import { createHash } from "node:crypto";
import { referenceMarkets } from "../../../packages/shared/src/markets.js";
import type { AssetOiSample } from "../../../packages/shared/src/types.js";
import type { Store } from "./store.js";

export interface NamedOi extends AssetOiSample { symbol: string }
export const RWA_HEADS = "rwa-oi";
export const maxMarkets = 32;

// Separate int4 namespace for future listings; never index a quote by a daily ID.
export function instrumentFor(symbol: string) {
  if (!/^(?=.*[A-Z])[A-Z0-9][A-Z0-9._-]{0,31}$/.test(symbol) || symbol === "UNKNOWN")
    throw new Error("Unknown trade instrument");
  const known = referenceMarkets.find(m => m.symbol === symbol);
  if (known) return known.instrument;
  const key = createHash("sha256").update(symbol).digest().readUInt32BE();
  return (key & 0x3fffffff) | 0x40000000;
}

export async function markets(store: Store) {
  const rows = (await store.get<NamedOi[]>(RWA_HEADS))?.value ?? [];
  return [...referenceMarkets, ...rows.filter(r => r.instrument >= 0x40000000)
    .map(({ instrument, symbol }) => ({ instrument, symbol }))];
}
