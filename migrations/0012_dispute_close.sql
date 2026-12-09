alter table house_profit add column if not exists prior_status text not null default '';

create table if not exists dispute_closures (
  dispute_id text primary key,
  outcome text not null,
  created_at timestamptz not null default now()
);
