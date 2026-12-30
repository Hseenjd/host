-- HSEENJD / NABD: customer accounts, account-owned favorites and order history
-- Run once in Supabase SQL Editor after orders.sql and coupons.sql.
-- Passwords are handled by Supabase Auth; this file never stores passwords.

alter table public.orders
  add column if not exists customer_id uuid references auth.users(id) on delete set null;

create index if not exists orders_customer_id_created_at_idx
  on public.orders(customer_id, created_at desc);

create table if not exists public.customer_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null,
  created_at timestamptz not null default now(),
  primary key(user_id, product_id)
);

alter table public.customer_favorites enable row level security;

drop policy if exists customer_favorites_read_own on public.customer_favorites;
create policy customer_favorites_read_own on public.customer_favorites
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists customer_favorites_insert_own on public.customer_favorites;
create policy customer_favorites_insert_own on public.customer_favorites
  for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists customer_favorites_delete_own on public.customer_favorites;
create policy customer_favorites_delete_own on public.customer_favorites
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, delete on public.customer_favorites to authenticated;

-- Customers can read only their own orders and order items.
drop policy if exists orders_customer_read_own on public.orders;
create policy orders_customer_read_own on public.orders
  for select to authenticated using (customer_id = (select auth.uid()));

drop policy if exists order_items_customer_read_own on public.order_items;
create policy order_items_customer_read_own on public.order_items
  for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = order_items.order_id
      and o.customer_id = (select auth.uid())
  ));

grant select on public.orders, public.order_items to authenticated;

-- New checkout RPC associates orders with the signed-in customer when available.
-- Guest checkout remains supported and stores customer_id as NULL.
create or replace function public.create_store_order(
  p_customer_name text,
  p_phone text,
  p_address text,
  p_notes text,
  p_items jsonb,
  p_coupon_code text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id uuid;
  v_item jsonb;
  v_product_id text;
  v_quantity integer;
  v_product_name text;
  v_price numeric(12,2);
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_count integer := 0;
  v_coupon public.coupons%rowtype;
  v_code text := nullif(upper(trim(coalesce(p_coupon_code,''))), '');
begin
  if char_length(trim(coalesce(p_customer_name, ''))) not between 2 and 80 then raise exception 'يرجى إدخال الاسم بشكل صحيح'; end if;
  if char_length(trim(coalesce(p_phone, ''))) not between 7 and 20 then raise exception 'يرجى إدخال رقم هاتف صحيح'; end if;
  if char_length(trim(coalesce(p_address, ''))) not between 5 and 240 then raise exception 'يرجى إدخال العنوان بالتفصيل'; end if;
  if char_length(coalesce(p_notes, '')) > 500 then raise exception 'الملاحظات طويلة جداً'; end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'سلة المشتريات غير صحيحة';
  end if;

  -- First pass: calculate subtotal from authoritative database prices.
  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_count := v_count + 1;
    v_product_id := coalesce(v_item->>'id', '');
    begin v_quantity := (v_item->>'quantity')::integer;
    exception when others then raise exception 'كمية المنتج غير صحيحة'; end;
    if v_quantity < 1 or v_quantity > 20 then raise exception 'كمية المنتج يجب أن تكون بين 1 و20'; end if;
    select p.price into v_price from public.products p where p.id::text = v_product_id;
    if not found then raise exception 'أحد المنتجات لم يعد متوفراً'; end if;
    if v_price is null or v_price < 0 then raise exception 'سعر المنتج غير صالح'; end if;
    v_subtotal := v_subtotal + (v_price * v_quantity);
  end loop;
  if v_count = 0 then raise exception 'السلة فارغة'; end if;

  if v_code is not null then
    select * into v_coupon from public.coupons where code = v_code for update;
    if not found or not v_coupon.is_active then raise exception 'كود الخصم غير صالح أو غير مفعّل'; end if;
    if v_coupon.starts_at is not null and now() < v_coupon.starts_at then raise exception 'هذا الكوبون لم يبدأ بعد'; end if;
    if v_coupon.ends_at is not null and now() > v_coupon.ends_at then raise exception 'انتهت صلاحية هذا الكوبون'; end if;
    if v_coupon.max_uses is not null and v_coupon.used_count >= v_coupon.max_uses then raise exception 'وصل الكوبون إلى الحد الأقصى للاستخدام'; end if;
    if v_subtotal < v_coupon.min_order then raise exception 'قيمة السلة أقل من الحد الأدنى للكوبون'; end if;
    if v_coupon.discount_type = 'percent' then
      v_discount := round(v_subtotal * v_coupon.discount_value / 100, 2);
    else
      v_discount := least(v_subtotal, v_coupon.discount_value);
    end if;
  end if;

  v_total := greatest(0, v_subtotal - v_discount);
  insert into public.orders(customer_name,phone,address,notes,total,coupon_code,discount_amount,customer_id)
  values(trim(p_customer_name),trim(p_phone),trim(p_address),coalesce(p_notes,''),v_total,v_code,v_discount,auth.uid())
  returning id into v_order_id;

  -- Second pass: store immutable product/price snapshots against this order.
  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_product_id := coalesce(v_item->>'id', '');
    v_quantity := (v_item->>'quantity')::integer;
    select p.name,p.price into v_product_name,v_price
      from public.products p where p.id::text=v_product_id;
    insert into public.order_items(order_id,product_id,product_name,unit_price,quantity,line_total)
    values(v_order_id,v_product_id,v_product_name,v_price,v_quantity,v_price*v_quantity);
  end loop;

  if v_code is not null then
    update public.coupons set used_count=used_count+1 where id=v_coupon.id;
  end if;
  return v_order_id;
end;
$$;


revoke all on function public.create_store_order(text,text,text,text,jsonb,text) from public;
grant execute on function public.create_store_order(text,text,text,text,jsonb,text) to anon, authenticated;
