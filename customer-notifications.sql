-- NABD: secure customer order status notifications
-- Run once in Supabase SQL Editor after customer-accounts.sql and order-tracking.sql.
-- Notifications are private to the authenticated customer who owns the order.

create table if not exists public.customer_notifications (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (status in ('new','processing','completed','cancelled')),
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index if not exists customer_notifications_customer_created_idx
  on public.customer_notifications(customer_id, created_at desc);

alter table public.customer_notifications enable row level security;

drop policy if exists customer_notifications_read_own on public.customer_notifications;
create policy customer_notifications_read_own on public.customer_notifications
  for select to authenticated
  using (customer_id = (select auth.uid()));

drop policy if exists customer_notifications_mark_own_read on public.customer_notifications;
create policy customer_notifications_mark_own_read on public.customer_notifications
  for update to authenticated
  using (customer_id = (select auth.uid()))
  with check (customer_id = (select auth.uid()));

grant select on public.customer_notifications to authenticated;
grant update (read_at) on public.customer_notifications to authenticated;

create or replace function public.notify_customer_order_status()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_title text;
  v_body text;
begin
  if new.customer_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status is not distinct from new.status then
      return new;
    end if;
  end if;

  case new.status
    when 'new' then
      v_title := 'تم استلام طلبك';
      v_body := 'وصل طلبك إلى متجر نبض وتم تسجيله بنجاح. سنخبرك عند تحديث حالته.';
    when 'processing' then
      v_title := 'طلبك قيد المعالجة';
      v_body := 'بدأ فريق نبض بمعالجة طلبك وتجهيزه.';
    when 'completed' then
      v_title := 'طلبك مكتمل';
      v_body := 'تم إكمال طلبك. شكراً لاختيارك متجر نبض.';
    when 'cancelled' then
      v_title := 'تم إلغاء الطلب';
      v_body := 'تم تغيير حالة طلبك إلى ملغي. إذا تحتاج توضيحاً تواصل مع المتجر.';
    else
      return new;
  end case;

  insert into public.customer_notifications(customer_id, order_id, status, title, body)
  values (new.customer_id, new.id, new.status, v_title, v_body);

  return new;
end;
$$;

drop trigger if exists orders_notify_customer_insert on public.orders;
create trigger orders_notify_customer_insert
after insert on public.orders
for each row
execute function public.notify_customer_order_status();

drop trigger if exists orders_notify_customer_status_update on public.orders;
create trigger orders_notify_customer_status_update
after update of status on public.orders
for each row
execute function public.notify_customer_order_status();

revoke all on function public.notify_customer_order_status() from public;
