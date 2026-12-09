alter table wallets add column if not exists held_cents integer not null default 0;
alter table wallets add column if not exists pending_cents integer not null default 0;
alter table pack_orders add column if not exists wallet_cents integer not null default 0;
alter table vault_cards add column if not exists custody_user_id text;

create table if not exists wallet_ledger (
  id text primary key,
  user_id text not null,
  bucket text not null,
  amount_cents integer not null,
  kind text not null,
  ref_id text,
  note text not null default '',
  created_at timestamptz not null default now()
);

create unique index if not exists wallet_ledger_once on wallet_ledger (user_id, kind, ref_id);

create index if not exists wallet_ledger_user_idx on wallet_ledger (user_id, created_at desc);

create table if not exists wallet_holds (
  id text primary key,
  user_id text not null,
  amount_cents integer not null,
  available_at timestamptz not null,
  ref_id text unique
);

create table if not exists payout_requests (
  id text primary key,
  user_id text not null,
  amount_cents integer not null,
  stripe_payout text,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);
