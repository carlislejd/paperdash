import { afterEach, expect, it, vi } from "vitest";
import { reportRankingsEvent } from "../apps/web/src/lib/rankings-usage";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("sends production events on the canonical origin when the site URL has a trailing slash", () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("VITE_SITE_URL", "https://papertrade.club/");
  vi.stubGlobal("location", new URL("https://papertrade.club/"));
  const send = vi.fn().mockResolvedValue({ status: 204 });
  vi.stubGlobal("fetch", send);
  reportRankingsEvent("8efd9236-53d1-44dc-8f5c-197baac04ebe", "tap");
  expect(send).toHaveBeenCalledTimes(1);
  vi.stubGlobal("location", new URL("https://preview.example.com/"));
  reportRankingsEvent("8efd9236-53d1-44dc-8f5c-197baac04ebe", "wallet-open");
  expect(send).toHaveBeenCalledTimes(1);
});
