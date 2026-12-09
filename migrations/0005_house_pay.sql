create table if not exists house_payments (
  id text primary key,
  user_id text not null,
  kind text not null,
  ref_id text,
  amount_cents integer not null,
  status text not null default 'due',
  created_at timestamptz not null default now()
);

create index if not exists house_payments_user_idx on house_payments (user_id, created_at desc);
