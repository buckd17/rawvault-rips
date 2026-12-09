create table if not exists pack_profiles (
  user_id text primary key,
  maker_name text not null default '',
  ship_from text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists packs (
  id text primary key,
  maker_id text not null,
  maker_name text not null,
  title text not null,
  blurb text not null default '',
  price_cents integer not null,
  ship_from text not null,
  ship_note text not null default '',
  pay_note text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create index if not exists packs_maker_idx on packs (maker_id, created_at desc);
create index if not exists packs_open_idx on packs (status, created_at desc);

create table if not exists pack_cards (
  id text primary key,
  pack_id text not null,
  scan_id text not null,
  vault_card_id text not null,
  title text not null,
  player text not null default '',
  year text not null default '',
  set_name text not null default '',
  card_number text not null default '',
  parallel text not null default '',
  category text not null default '',
  sport text not null default '',
  tier text not null default 'base',
  value_cents integer not null default 0,
  windowed boolean not null default false,
  sort_order integer not null default 0
);

create index if not exists pack_cards_pack_idx on pack_cards (pack_id, sort_order);
create index if not exists pack_cards_vault_idx on pack_cards (vault_card_id);
create index if not exists pack_cards_scan_idx on pack_cards (scan_id);

create table if not exists pack_orders (
  id text primary key,
  pack_id text not null,
  buyer_id text not null,
  seller_id text not null,
  buyer_name text not null,
  seller_name text not null,
  price_cents integer not null,
  status text not null default 'committed',
  carrier text not null default '',
  tracking text not null default '',
  ship_update text not null default '',
  created_at timestamptz not null default now()
);

create unique index if not exists pack_orders_live_idx
  on pack_orders (pack_id)
  where status <> 'cancelled';

create index if not exists pack_orders_buyer_idx on pack_orders (buyer_id, created_at desc);
create index if not exists pack_orders_seller_idx on pack_orders (seller_id, created_at desc);

create table if not exists pack_messages (
  id text primary key,
  order_id text not null,
  sender_id text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists pack_messages_order_idx on pack_messages (order_id, created_at);

create table if not exists pack_rips (
  id text primary key,
  order_id text not null,
  vault_card_id text,
  title text not null,
  player text not null default '',
  year text not null default '',
  set_name text not null default '',
  card_number text not null default '',
  parallel text not null default '',
  tier text not null default 'base',
  value_cents integer not null default 0,
  sort_order integer not null default 0
);

create index if not exists pack_rips_order_idx on pack_rips (order_id, sort_order);
