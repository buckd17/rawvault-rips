create table if not exists vault_profiles (
  user_id text primary key,
  plan text not null default 'free',
  billing text not null default 'none',
  scans_today integer not null default 0,
  scans_day date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists scans (
  id text primary key,
  user_id text not null,
  created_at timestamptz not null default now(),
  front_image text,
  back_image text,
  identified boolean not null default false,
  category text,
  sport text,
  player text,
  set_name text,
  year text,
  card_number text,
  parallel text,
  variant text,
  rookie boolean not null default false,
  confidence double precision,
  subgrades jsonb,
  psa_estimate integer,
  raw_score double precision,
  psa10_prob double precision,
  psa9_prob double precision,
  psa8_prob double precision,
  defect_notes jsonb,
  summary text,
  market jsonb,
  market_source text,
  in_vault boolean not null default false
);

create index if not exists scans_user_created_idx on scans (user_id, created_at desc);

create table if not exists vault_cards (
  id text primary key,
  user_id text not null,
  scan_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null,
  player text,
  set_name text,
  year text,
  card_number text,
  parallel text,
  category text,
  sport text,
  image text,
  condition text not null default 'raw',
  qty integer not null default 1,
  purchase_cents integer,
  manual_cents integer,
  raw_cents integer not null default 0,
  active_cents integer not null default 0,
  market jsonb,
  market_source text,
  notes text,
  alert_above_cents integer,
  alert_below_cents integer,
  psa_estimate integer,
  psa10_prob double precision,
  psa9_prob double precision,
  psa8_prob double precision,
  summary text
);

create index if not exists vault_cards_user_idx on vault_cards (user_id, created_at desc);
create index if not exists vault_cards_scan_idx on vault_cards (user_id, scan_id);
