create table if not exists stripe_accounts (
  user_id text primary key,
  account_id text not null unique,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  details_submitted boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table pack_orders add column if not exists stripe_session text;
alter table pack_orders add column if not exists stripe_payment text;
alter table pack_orders add column if not exists stripe_charge text;
alter table pack_orders add column if not exists stripe_transfer text;
