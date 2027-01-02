#!/usr/bin/env node
/**
 * Review Compute Grant applications.
 *
 *   DATABASE_URL=postgres://... node db/scripts/grant-review.mjs list
 *   DATABASE_URL=postgres://... node db/scripts/grant-review.mjs approve <id>
 *   DATABASE_URL=postgres://... node db/scripts/grant-review.mjs granted <id>
 *   DATABASE_URL=postgres://... node db/scripts/grant-review.mjs reject <id> [note]
 *
 * Status flow: pending → approved → granted, or pending → rejected.
 * Rejected rows disappear from the public wall; everything else stays listed.
 */
import pg from "pg";

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
const local = /localhost|127\.0\.0\.1/.test(url);
const client = new pg.Client({
  connectionString: url,
  ssl: local || process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false },
});
await client.connect();

const [, , cmd = "list", id, ...rest] = process.argv;

try {
  if (cmd === "list") {
    const { rows } = await client.query(
      `select id, studio, amount_usd, status, contact, use_case, to_char(created_at at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') as created
         from compute_grant_applications
        order by created_at desc, id desc
        limit 200`
    );
    for (const r of rows) {
      console.log(`#${r.id} [${r.status}] $${r.amount_usd} · ${r.studio} · ${r.created} · ${r.contact}`);
      console.log(`    ${r.use_case}`);
    }
    if (!rows.length) console.log("(no applications)");
  } else if (["approve", "granted", "reject"].includes(cmd)) {
    if (!/^\d+$/.test(String(id || ""))) throw new Error("usage: " + cmd + " <id>");
    const status = cmd === "approve" ? "approved" : cmd;
    const note = rest.length ? rest.join(" ") : null;
    const { rows } = await client.query(
      `update compute_grant_applications
          set status = $1, decided_at = now(), admin_note = coalesce($3, admin_note)
        where id = $2
        returning id, studio, status`,
      [status, id, note]
    );
    if (!rows.length) throw new Error("no application #" + id);
    console.log(`#${rows[0].id} ${rows[0].studio} → ${rows[0].status}`);
  } else {
    console.error("usage: grant-review.mjs [list | approve <id> | granted <id> | reject <id> [note]]");
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
