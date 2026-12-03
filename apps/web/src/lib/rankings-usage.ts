import { API_BASE } from "./api";
import { canonicalOrigin } from "./site-bootstrap";

/** One random ID belongs to one shortcut activation, across both deliveries. */
export function reportRankingsEvent(tapId: string, event: "tap" | "wallet-open") {
  if (import.meta.env.PROD && location.origin !== canonicalOrigin(import.meta.env.VITE_SITE_URL)?.origin) return;
  const deliver = () => fetch(`${API_BASE}/api/usage/paper-rankings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tapId, event }),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
  });
  // An ambiguous network failure can be retried with the same activation ID.
  void deliver().then(response => {
    if (response.status >= 500) return deliver();
  }, deliver).catch(() => {});
}
