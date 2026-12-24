import { expect, test } from "@playwright/test";
import { mockSources } from "./fixtures";

test("ANT deep link subscribes to the stable local market", async ({ page }) => {
  await mockSources(page);
  const topics: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/events") topics.push(url.searchParams.get("topics") ?? "");
  });
  await page.goto("/?view=assets&asset=3");
  await expect(page.getByRole("button", { name: /ANT Anthropic/ })).toHaveAttribute("aria-pressed", "true", { timeout: 3500 });
  await expect.poll(() => topics).toContain("overview,asset:3");
  await page.getByRole("button", { name: /SP500 S&P/ }).click();
  await expect(page).toHaveURL(/asset=2/);
});
