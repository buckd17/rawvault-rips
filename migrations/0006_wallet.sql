create table if not exists wallets (
  user_id text primary key,
  balance_cents integer not null default 0
);

create table if not exists wallet_entries (
  id text primary key,
  user_id text not null,
  amount_cents integer not null,
  kind text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists wallet_entries_user_idx on wallet_entries (user_id, created_at desc);

create table if not exists house_profit (
  id text primary key,
  amount_cents integer not null,
  kind text not null,
  ref_id text,
  status text not null default 'held',
  created_at timestamptz not null default now()
);
