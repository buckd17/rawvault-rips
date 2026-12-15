alter table pack_orders add column if not exists transfer_error text not null default '';
alter table pack_orders add column if not exists balance_transfer text;
