-- Run once in the Supabase SQL Editor for the existing checkout project.
-- Existing pending_payment/under_review/cancelled records become Received.
alter table public.orders drop constraint if exists orders_status_check;
update public.orders set status = 'received' where status in ('pending_payment', 'under_review', 'cancelled');
alter table public.orders alter column status set default 'received';
alter table public.orders add constraint orders_status_check check (status in ('received', 'paid', 'rejected'));
