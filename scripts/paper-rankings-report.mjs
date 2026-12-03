import "dotenv/config";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { Client } from "pg";

// Use a read-only query against the same database as the API.
const since = new Date();
since.setUTCDate(since.getUTCDate() - 29);
const sinceUtc = since.toISOString().slice(0, 10);
const counts = "COUNT(*) AS taps, COUNT(CASE WHEN opened_wallet THEN 1 END) AS converted";
let row;
if (process.env.DATABASE_URL) {
  const db = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  await db.connect();
  try {
    const result = await db.query(
      `SELECT ${counts} FROM paperdash_rankings_taps WHERE tap_day >= $1`, [sinceUtc],
    );
    row = result.rows[0];
  } finally {
    await db.end();
  }
} else {
  const db = new DatabaseSync(join(process.env.DATA_DIR ?? ".data", "paperdash.sqlite"), { readOnly: true });
  try {
    row = db.prepare(`SELECT ${counts} FROM rankings_taps WHERE tap_day >= ?`).get(sinceUtc);
  } finally {
    db.close();
  }
}
const taps = Number(row.taps);
const tapsWithWalletOpen = Number(row.converted);
console.log(JSON.stringify({
  sinceUtc, taps, tapsWithWalletOpen,
  conversionPercent: taps ? Number((100 * tapsWithWalletOpen / taps).toFixed(1)) : null,
}, null, 2));
