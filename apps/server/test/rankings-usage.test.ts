import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { buildApi } from "../src/api.js";
import { config } from "../src/config.js";
import { createStore } from "../src/store.js";

it("records one conversion per tap even when deliveries are duplicated or reversed", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "rankings-usage-"));
  const store = await createStore({ dataDir });
  const app = await buildApi(store, undefined, undefined, { logger: false });
  const id = randomUUID();
  const send = (payload: object, origin = config.origins[0]) =>
    app.inject({ method: "POST", url: "/api/usage/paper-rankings", headers: { origin }, payload });
  try {
    expect((await send({ tapId: id, event: "tap" }, "https://other.invalid")).statusCode).toBe(403);
    expect((await send({ tapId: id, event: "arbitrary" })).statusCode).toBe(400);
    expect((await send({ tapId: id, event: "tap", address: "private" })).statusCode).toBe(400);
    for (const event of ["wallet-open", "tap", "wallet-open"]) {
      expect((await send({ tapId: id, event })).statusCode).toBe(204);
    }
    expect((await send({ tapId: randomUUID(), event: "tap" })).statusCode).toBe(204);
    const db = new DatabaseSync(join(dataDir, "paperdash.sqlite"), { readOnly: true });
    try {
      expect(db.prepare("SELECT COUNT(*) AS taps, SUM(opened_wallet) AS converted FROM rankings_taps").get())
        .toEqual({ taps: 2, converted: 1 });
    } finally {
      db.close();
    }
  } finally {
    await app.close();
    await store.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
