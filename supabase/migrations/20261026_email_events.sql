-- Run once in the same Supabase project used by this checkout app.
-- Additive and idempotent: preserves all existing orders and event rows.
create table if not exists public.email_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete set null,
  event_type text not null,
  recipient text not null,
  provider_message_id text,
  outcome text not null,
  created_at timestamptz not null default now()
);

create index if not exists email_events_order_id_idx on public.email_events(order_id);
create index if not exists email_events_event_type_created_at_idx on public.email_events(event_type, created_at desc);
alter table public.email_events enable row level security;
-- No public policies: the Vercel server API uses the service-role key, kept server-side.
