alter table wallets add column if not exists frozen_cents integer not null default 0;

alter table card_orders add column if not exists wallet_cents integer not null default 0;
alter table card_orders add column if not exists shipper_id text not null default '';
alter table card_orders add column if not exists title text not null default '';

create table if not exists stripe_charges (
  id text primary key,
  charge_id text,
  payment_intent text,
  user_id text not null,
  kind text not null,
  ref_id text not null,
  amount_cents integer not null,
  created_at timestamptz not null default now()
);

create unique index if not exists stripe_charges_kind_ref on stripe_charges (kind, ref_id);
create index if not exists stripe_charges_charge_idx on stripe_charges (charge_id);
create index if not exists stripe_charges_pi_idx on stripe_charges (payment_intent);

create table if not exists wallet_freezes (
  id text primary key,
  user_id text not null,
  amount_cents integer not null,
  kind text not null,
  ref_id text not null,
  charge_id text not null,
  blocks_release boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists wallet_freezes_once on wallet_freezes (user_id, kind, ref_id);
