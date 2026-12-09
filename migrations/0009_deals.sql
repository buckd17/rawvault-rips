create table if not exists card_locks (
  vault_card_id text primary key,
  user_id text not null,
  reason text not null,
  ref_id text not null,
  label text not null default '',
  created_at timestamptz not null default now()
);

alter table card_locks add column if not exists label text not null default '';

create table if not exists order_events (
  id text primary key,
  order_id text not null,
  kind text not null,
  from_status text,
  to_status text not null,
  actor_id text,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists order_events_order_idx on order_events (order_id, created_at);

create table if not exists webhook_events (
  id text primary key,
  provider text not null,
  created_at timestamptz not null default now()
);

create table if not exists ownership_events (
  id text primary key,
  vault_card_id text not null,
  from_user_id text,
  to_user_id text not null,
  order_id text,
  kind text not null,
  created_at timestamptz not null default now()
);

alter table pack_cards alter column scan_id drop not null;

alter table pack_orders add column if not exists choice text;
alter table pack_orders add column if not exists choice_deadline timestamptz;
alter table pack_orders add column if not exists ship_deadline timestamptz;
alter table pack_orders add column if not exists ship_name text not null default '';
alter table pack_orders add column if not exists ship_line1 text not null default '';
alter table pack_orders add column if not exists ship_line2 text not null default '';
alter table pack_orders add column if not exists ship_city text not null default '';
alter table pack_orders add column if not exists ship_region text not null default '';
alter table pack_orders add column if not exists ship_postal text not null default '';
alter table pack_orders add column if not exists ship_country text not null default '';
alter table pack_orders add column if not exists seller_cents integer;
alter table pack_orders add column if not exists platform_fee_cents integer;
alter table pack_orders add column if not exists stripe_refund text;

create table if not exists card_listings (
  id text primary key,
  seller_id text not null,
  vault_card_id text not null,
  price_cents integer not null,
  title text not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create unique index if not exists card_listings_live_idx on card_listings (vault_card_id) where status = 'open';
create index if not exists card_listings_open_idx on card_listings (status, created_at desc);

create table if not exists card_orders (
  id text primary key,
  listing_id text not null,
  vault_card_id text not null,
  buyer_id text not null,
  seller_id text not null,
  price_cents integer not null,
  status text not null default 'committed',
  ship_name text not null default '',
  ship_line1 text not null default '',
  ship_city text not null default '',
  ship_region text not null default '',
  ship_postal text not null default '',
  ship_country text not null default '',
  carrier text not null default '',
  tracking text not null default '',
  stripe_session text,
  stripe_payment text,
  stripe_charge text,
  stripe_transfer text,
  stripe_refund text,
  ship_deadline timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists card_orders_buyer_idx on card_orders (buyer_id, created_at desc);
create index if not exists card_orders_seller_idx on card_orders (seller_id, created_at desc);
