-- Run once in Supabase → SQL Editor.
-- Stores admin-editable settings, e.g. where new-order alerts are emailed.
-- RLS on with no policies: only the server (service-role key) can read/write it.

create table if not exists public.app_settings (
  key        text primary key,
  value      text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

insert into public.app_settings (key, value)
values ('owner_notify_email', '')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
