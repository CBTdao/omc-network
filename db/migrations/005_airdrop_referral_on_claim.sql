-- 005_airdrop_referral_on_claim.sql
--
-- Two rule fixes agreed on 2026-12-20, both effective before the claim window
-- opens (2027-01-01, nothing has been claimed yet):
--
-- 1. REFERRAL BONUS IS SETTLED ON THE INVITEE'S CLAIM, NOT ON REGISTRATION.
--    Until now a referral row (source = 'referral', 20 OMC) was inserted into
--    airdrop_entries the moment an invitee signed their first entry. Signing
--    is free, so a wallet could stack five ghost sign-ups next to its own five
--    daily entries and reach the 10-entry cap (200 OMC) without any invitee
--    ever paying the 0.01 BNB claim fee. The OMB reward token already required
--    airdrop.claimed(invitee) > 0; the entry bonus did not.
--
--    From this migration on, an invite is recorded in airdrop_referral_pending
--    when the invitee registers its first entry, and it becomes a referral row
--    only when settle_airdrop_referral(invitee) is called after the invitee
--    has claimed on chain (the keeper db/scripts/settle-referrals.mjs).
--
--    Existing referral rows in the ledger were all granted before any claim
--    could happen (the claim contract is not even deployed yet), so they are
--    moved back to pending rather than grandfathered: nobody paid a claim fee
--    for any of them. A wallet that keeps its referral bonus will get it when
--    the invited address actually claims.
--
-- 2. THE 1,000,000-SLOT POOL IS A CLAIM-TIME GATE, NOT A REGISTRATION-TIME GATE.
--    Pool exhaustion used to be checked in the API against count(*) of the
--    registration ledger. Registration is a free signature, while the 0.01 BNB
--    per-entry fee is only charged in the on-chain claim() call — so the
--    scarce slots could be occupied for free and real users would find
--    POOL_EXHAUSTED at registration, never reaching the Merkle root. From now
--    on OMCAirdrop itself enforces the cap (MAX_ENTRIES_TOTAL = 1,000,000,
--    counted by totalEntriesClaimed): the ledger may hold more than 1,000,000
--    entries, and the first 1,000,000 entries actually claimed on chain are
--    the ones paid. That is what "first come, first served" always meant in
--    the claim contract, and it is now what the ledger does too.
--
--    Supporting changes: an index for the per-IP registration rate limit in
--    store.js, and settle_airdrop_referral() below.
--
-- Idempotent: every create is IF NOT EXISTS / CREATE OR REPLACE, and the
-- conversion only touches rows that are still pending.

create table if not exists airdrop_referral_pending (
  invitee     text primary key check (invitee ~ '^0x[0-9a-f]{40}$'),
  inviter     text        not null check (inviter ~ '^0x[0-9a-f]{40}$'),
  created_at  timestamptz not null default now(),
  settled_at  timestamptz,
  claim_tx    text,
  constraint airdrop_pending_distinct check (invitee <> inviter),
  constraint airdrop_pending_settled_shape check (claim_tx is null or settled_at is not null)
);

create index if not exists airdrop_pending_inviter_idx on airdrop_referral_pending (inviter);
create index if not exists airdrop_pending_open_idx
  on airdrop_referral_pending (created_at)
  where settled_at is null;

-- Per-IP registration rate limit (website/api/_lib/store.js) reads this.
create index if not exists airdrop_entries_ip_idx
  on airdrop_entries (ip_hash, created_at)
  where source = 'wallet';

-- ---------------------------------------------------------------------------
-- Move every existing registration-time referral credit to pending.
-- ---------------------------------------------------------------------------

insert into airdrop_referral_pending (invitee, inviter, created_at)
select e.referrer, e.address, e.created_at
  from airdrop_entries e
 where e.source = 'referral'
   and e.referrer is not null
   and e.referrer <> e.address
on conflict (invitee) do nothing;

-- Delete only rows that are still open in pending: a settled referral
-- (settled_at is set) keeps its row in airdrop_entries if this file is ever
-- re-applied (for example after schema_migrations is rebuilt from scratch).
delete from airdrop_entries e
 using airdrop_referral_pending p
 where e.source = 'referral'
   and e.address = p.inviter
   and e.referrer = p.invitee
   and p.settled_at is null;

-- Recompute the inviters whose bonus went back to pending. Frozen rows are
-- left alone by refresh_airdrop_allocation, and no row is frozen before the
-- claim window opens.
do $$
declare
  r record;
begin
  for r in select distinct inviter from airdrop_referral_pending loop
    perform refresh_airdrop_allocation(r.inviter);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Settle one pending referral after the invitee's on-chain claim.
--
-- Returns one of:
--   'settled'                a referral entry was added for the inviter
--   'already_settled'        nothing to do
--   'unknown'                no pending row for this invitee
--   'inviter_not_registered' the inviter has no entry of their own (yet)
--   'inviter_cap_reached'    the inviter already holds the 5-referral cap
--
-- The inviter's credit row is bumped even when it is frozen: a settled
-- referral is a new commitment created after the invitee paid the claim fee,
-- and the claim contract is built for this — each root rotation replaces the
-- leaf (wallet, frozenEntries) with the larger count, while claimed[wallet]
-- keeps what was already paid, so only the difference can be claimed next.
-- Base entries and unsettled referrals never move a frozen row.
-- ---------------------------------------------------------------------------

create or replace function settle_airdrop_referral(p_invitee text, p_claim_tx text default null)
returns text
language plpgsql
as $$
declare
  v_inviter  text;
  v_settled  timestamptz;
  v_base     integer := 0;
  v_bonus    integer := 0;
  v_rate     numeric(30,0) := 20;
  v_inserted integer := 0;
begin
  if p_invitee !~ '^0x[0-9a-f]{40}$' then
    raise exception 'address must be lower-case 0x-prefixed hex (got %)', p_invitee
      using errcode = '22023';
  end if;

  select inviter, settled_at
    into v_inviter, v_settled
    from airdrop_referral_pending
   where invitee = p_invitee
     for update;

  if not found then
    return 'unknown';
  end if;
  if v_settled is not null then
    return 'already_settled';
  end if;

  /* Mirrors contracts/params.json airdrop.{referralEntries,perEntry}. */
  select coalesce(count(*) filter (where source = 'wallet'), 0),
         coalesce(count(*) filter (where source = 'referral'), 0),
         coalesce(max(amount), 20)
    into v_base, v_bonus, v_rate
    from airdrop_entries
   where address = v_inviter;

  if v_base = 0 then
    return 'inviter_not_registered';
  end if;
  if v_bonus >= 5 then
    return 'inviter_cap_reached';
  end if;

  insert into airdrop_entries
    (address, day_key, amount, source, referrer, message, signature, ip_hash)
  values
    (v_inviter, (now() + interval '8 hours')::date, v_rate, 'referral', p_invitee,
     'referral bonus settled after invitee on-chain claim',
     coalesce(p_claim_tx, 'claimed-on-chain'), null)
  on conflict do nothing;
  get diagnostics v_inserted = row_count;

  update airdrop_referral_pending
     set settled_at = now(),
         claim_tx   = p_claim_tx
   where invitee = p_invitee;

  /* The partial unique index (address, referrer) already held this pair
     (a pre-005 row that was not converted): the bonus is already counted in
     v_bonus, so do not add it a second time. */
  if v_inserted = 0 then
    return 'already_settled';
  end if;

  insert into airdrop_allocations as a (
    address, base_entries, referral_entries, total_entries,
    per_entry, base_amount, bonus_amount, total_amount, rules_version
  ) values (
    v_inviter, v_base, v_bonus + 1, v_base + v_bonus + 1,
    v_rate, v_base * v_rate, (v_bonus + 1) * v_rate, (v_base + v_bonus + 1) * v_rate, 4
  )
  on conflict (address) do update set
    base_entries     = excluded.base_entries,
    referral_entries = excluded.referral_entries,
    total_entries    = excluded.total_entries,
    per_entry        = excluded.per_entry,
    base_amount      = excluded.base_amount,
    bonus_amount     = excluded.bonus_amount,
    total_amount     = excluded.total_amount,
    rules_version    = excluded.rules_version,
    computed_at      = now();

  return 'settled';
end;
$$;
