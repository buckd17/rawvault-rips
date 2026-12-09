alter table pack_orders add column if not exists refund_cents integer;
alter table pack_orders add column if not exists house_cents integer;
alter table pack_orders add column if not exists refund_sent boolean not null default false;
alter table pack_orders add column if not exists house_paid boolean not null default false;

alter table pack_rips add column if not exists scan_id text;

create table if not exists house_desk (
  id text primary key,
  owner_id text not null,
  payout_note text not null,
  updated_at timestamptz not null default now()
);
