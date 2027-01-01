-- 2027-01-01: daily cap raised from 1 entry to 2 entries per wallet/day.
--
-- The 1/day rule was enforced by a unique index; a 2/day cap cannot be
-- expressed as a unique constraint, so the unique index is dropped and the
-- per-address advisory lock plus the DAILY_CAP check inside the same
-- transaction in api/_lib/store.js becomes the guard (the 0.01 BNB claim fee
-- stays the economic boundary).
drop index if exists airdrop_one_entry_per_day;
create index if not exists airdrop_address_day_idx
  on airdrop_entries (address, day_key);
