-- Gas top-up ledger (007). One row per rescued wallet, forever: the unique
-- address constraint IS the lifetime cap. ip_hash + day_key drives the
-- per-IP daily cap (5/day). amount_wei is the dust sent from the ops hot
-- wallet so a wallet holding the 0.01 BNB fee can actually afford the gas to
-- send the claim transaction.
create table if not exists airdrop_gas_drips (
  id bigserial primary key,
  address text not null unique,
  day_key date not null,
  ip_hash text not null default '',
  amount_wei text not null,
  tx_hash text,
  created_at timestamptz not null default now()
);
create index if not exists airdrop_gas_drips_ip_day_idx on airdrop_gas_drips (ip_hash, day_key);
