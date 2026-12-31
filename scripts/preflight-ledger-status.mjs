#!/usr/bin/env node
/** READ-ONLY: airdrop ledger status breakdown. SELECT only. */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Client } = require("../db/node_modules/pg");
const fs = require("node:fs");
const os = require("node:os");

const url = fs.readFileSync(os.homedir() + "/.omc-keys/database-url.txt", "utf8").trim();
const client = new Client({ connectionString: url });

await client.connect();

async function q(label, sql) {
  const r = await client.query(sql);
  console.log(`--- ${label} ---`);
  console.table(r.rows);
  return r.rows;
}

await q("status breakdown", `
  select status,
         count(*)::int          as wallets,
         sum(total_entries)::int as entries,
         sum(total_amount)::int  as omc
    from airdrop_allocations
   group by status
   order by status`);

await q("accruing vs frozen delta", `
  select
    (select count(*)::int from airdrop_allocations where status='accruing') as accruing_rows,
    (select count(*)::int from airdrop_allocations where status='frozen')   as frozen_rows,
    (select coalesce(sum(total_entries),0)::int from airdrop_allocations where status='accruing') as accruing_entries,
    (select coalesce(sum(total_entries),0)::int from airdrop_allocations where status='frozen')   as frozen_entries`);

await q("airdrop_allocations columns", `
  select column_name, data_type
    from information_schema.columns
   where table_name = 'airdrop_allocations'
   order by ordinal_position`);

try {
  await q("airdrop_totals", `select * from airdrop_totals`);
} catch (e) {
  console.log("airdrop_totals: " + e.message);
}

await client.end();
