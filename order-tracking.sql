-- Hseenjd: public order tracking + admin status updates
-- Safe migration: adds one limited tracking RPC and an admin-only UPDATE policy.
-- It does not expose customer name, phone, address, or notes.

create or replace function public.track_store_order(p_order_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'id', o.id,
    'status', o.status,
    'created_at', o.created_at,
    'total', o.total,
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'product_name', oi.product_name,
          'quantity', oi.quantity
        ) order by oi.id
      )
      from public.order_items oi
      where oi.order_id = o.id
    ), '[]'::jsonb)
  )
  from public.orders o
  where o.id = p_order_id;
$$;

revoke all on function public.track_store_order(uuid) from public;
grant execute on function public.track_store_order(uuid) to anon, authenticated;

drop policy if exists orders_admin_update on public.orders;
create policy orders_admin_update on public.orders
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant update on public.orders to authenticated;
