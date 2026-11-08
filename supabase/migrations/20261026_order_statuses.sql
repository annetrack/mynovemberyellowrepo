-- Run once in the Supabase SQL Editor for the EXISTING checkout database.
-- Back up the database first. This normalizes historical statuses but preserves Paid and Rejected.
begin;
alter table public.orders drop constraint if exists orders_status_check;
update public.orders set status = 'received' where status not in ('received', 'paid', 'rejected') or status is null;
alter table public.orders alter column status set default 'received';
alter table public.orders add constraint orders_status_check check (status in ('received', 'paid', 'rejected'));
commit;
