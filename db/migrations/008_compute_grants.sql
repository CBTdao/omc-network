-- 008_compute_grants.sql
--
-- Compute Grant: a three-month open call (2027-01-02 → 2027-04-02, UTC+8) in
-- which studios, independent developers and research teams can apply for
-- US$100–$500 of compute credit, free of charge. Every application is shown
-- on the public wall at /compute-grant — that public listing is the point of
-- the campaign, so the row itself is the source of truth for the wall and no
-- separate "display" table exists to drift from it.
--
-- What is public: studio, use_case, amount_usd, status, created_at.
-- What is never public: contact (email / X handle), ip_hash, admin_note.
-- The list API selects only the public columns.
--
-- Status flow: pending → approved → granted
--                     ↘ rejected (hidden from the wall)
-- "granted" means the credit has been issued to the studio.

create table if not exists compute_grant_applications (
  id           bigserial primary key,
  studio       text        not null check (char_length(studio) between 2 and 80),
  use_case     text        not null check (char_length(use_case) between 8 and 400),
  amount_usd   integer     not null check (amount_usd between 100 and 500),
  contact      text        not null check (char_length(contact) between 3 and 120),
  link         text        check (link is null or char_length(link) <= 200),
  status       text        not null default 'pending'
                           check (status in ('pending', 'approved', 'granted', 'rejected')),
  ip_hash      text,
  admin_note   text,
  created_at   timestamptz not null default now(),
  decided_at   timestamptz
);

-- One live application per studio (case-insensitive). A rejected studio may
-- apply again later; pending / approved / granted ones may not duplicate.
create unique index if not exists compute_grant_studio_once
  on compute_grant_applications (lower(studio))
  where status <> 'rejected';

-- Wall order (newest first) and counts.
create index if not exists compute_grant_created_idx
  on compute_grant_applications (created_at desc, id desc);
create index if not exists compute_grant_status_idx
  on compute_grant_applications (status);

-- Per-IP submission rate limit (website/api/_lib/grant.js).
create index if not exists compute_grant_ip_idx
  on compute_grant_applications (ip_hash, created_at);
