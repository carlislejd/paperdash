import { expect, test } from "@playwright/test";
import { mockSources } from "./fixtures";

test("Overview shortcut attributes only the first PAPER wallet to its tap", async ({ page, isMobile }) => {
  await mockSources(page);
  const events: { event: string; tapId: string }[] = [];
  await page.route("**/api/usage/paper-rankings", async route => {
    events.push(route.request().postDataJSON());
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  const shortcut = page.getByRole("button", { name: "PAPER rankings", exact: true });
  if (!isMobile) {
    await expect(shortcut).toBeHidden();
    return;
  }
  await shortcut.click();
  const panel = page.getByRole("region", { name: "Leaderboard", exact: true });
  const aoi = panel.getByRole("button", { name: /^Aoi / });
  await expect(panel.getByRole("button", { name: "PAPER", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/view=leaderboard.*metric=paper/);
  await expect.poll(() => events.length).toBe(1);
  expect(events[0]).toEqual({ event: "tap", tapId: expect.any(String) });
  await aoi.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect.poll(() => events.length).toBe(2);
  expect(events[1]).toEqual({ event: "wallet-open", tapId: events[0].tapId });
  const close = page.getByRole("button", { name: "Close wallet details" });
  await close.click();
  await aoi.click();
  await close.click();
  await page.reload();
  await expect(panel.getByRole("button", { name: "PAPER", exact: true })).toHaveAttribute("aria-pressed", "true");
  await aoi.click();
  await close.click();
  expect(events).toHaveLength(2);

  await page.getByRole("navigation").getByRole("button", { name: "Overview" }).click();
  await shortcut.click();
  await expect.poll(() => events.length).toBe(3);
  expect(events[2].tapId).not.toBe(events[0].tapId);
  await panel.getByRole("button", { name: "24h PnL" }).click();
  await panel.getByRole("button", { name: "PAPER", exact: true }).click();
  await aoi.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(events).toHaveLength(3);
});
