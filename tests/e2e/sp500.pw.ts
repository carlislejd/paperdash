import { expect, test } from "@playwright/test";
import { mockSources, rwaResponse, marketResponse } from "./fixtures";

const at = Date.UTC(2026, 11, 16, 16, 45);

test("SP500 streams the correct instrument, shares one market read and keeps windows and exports consistent", async ({page}) => {
  await page.clock.setFixedTime(at);
  await mockSources(page);
  const topics: string[] = [];
  let reads = 0;
  page.on("request", req => {
    const url = new URL(req.url());
    if (url.pathname === "/api/events") topics.push(url.searchParams.get("topics") ?? "");
  });
  await page.route("**/api/assets/2/market**", route => {
    reads++;
    return route.fulfill({json:marketResponse(2,false,at)});
  });
  await page.route("**/api/rwa", route => {
    const data = rwaResponse();
    const offset = at-data.receivedAt;
    data.market.candles5m.forEach(c => { c.time += offset; c.closeTime += offset; });
    data.market.sourceAt = data.receivedAt = at;
    data.pool.oiSourceAt = at;
    return route.fulfill({json:data});
  });
  await page.goto("/?view=sp500");
  await expect(page.locator(".sp500-chart-svg")).toBeVisible();
  await expect(page.locator(".sp500-pool-kpis")).toContainText("$0");
  await expect(page.locator(".sp500-view")).not.toContainText("Pre-Launch");
  expect(topics).toContain("overview,asset:2");
  const chart = page.locator(".sp500-chart-svg");
  for (const label of ["Session", "5D", "Live"]) {
    await page.getByRole("button", {name:label, exact:true}).click();
    await expect(chart).toBeVisible();
    await chart.focus();
    await page.keyboard.press("Home");
    await expect(page.locator(".sp500-hover-hud")).toContainText("$");
    await page.keyboard.press("End");
    await expect(page.locator(".sp500-hover-hud")).toContainText(await page.locator(".sp500-hero-price").innerText());
  }
  const download = page.waitForEvent("download");
  await page.getByRole("button", {name:"Save PNG"}).click();
  expect((await download).suggestedFilename()).toContain("sp500-live");
  expect(reads).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("SP500 avoids a false live label and invented price when sources are delayed", async ({page}) => {
  await mockSources(page);
  await page.route("**/api/rwa", route => {
    const data = rwaResponse(true);
    data.market.candles1h = [];
    data.pool.totalOiRaw = null;
    return route.fulfill({json:data});
  });
  await page.goto("/?view=sp500&window=5d");
  await expect(page.locator(".sp500-masthead-copy")).toContainText("Last available");
  await expect(page.locator(".sp500-hero-price")).toHaveText("—");
  await expect(page.locator(".sp500-pool-kpis")).toContainText("—");
  await expect(page.getByRole("button", {name:"Save PNG"})).toBeDisabled();
});
