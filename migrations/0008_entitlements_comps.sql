alter table vault_profiles add column if not exists stripe_customer_id text;
alter table vault_profiles add column if not exists stripe_subscription_id text;

create table if not exists entitlements (
  user_id text not null,
  source text not null,
  active boolean not null default false,
  external_id text,
  updated_at timestamptz not null default now(),
  primary key (user_id, source)
);

create table if not exists whop_grants (
  email text primary key,
  whop_user_id text,
  membership_id text,
  active boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists comp_cache (
  identity_key text primary key,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table scans add column if not exists identity jsonb;
alter table scans add column if not exists slab boolean not null default false;

alter table vault_cards add column if not exists identity jsonb;
alter table vault_cards add column if not exists slab boolean not null default false;
