-- Hseenjd Store: coupon codes and secure checkout discounts
-- Run once in Supabase SQL Editor after orders.sql and order-tracking.sql.

create table if not exists public.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(trim(code)) and char_length(code) between 3 and 32),
  discount_type text not null check (discount_type in ('percent','fixed')),
  discount_value numeric(12,2) not null check (discount_value > 0),
  min_order numeric(12,2) not null default 0 check (min_order >= 0),
  max_uses integer check (max_uses is null or max_uses > 0),
  used_count integer not null default 0 check (used_count >= 0),
  is_active boolean not null default true,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  check (starts_at is null or ends_at is null or ends_at > starts_at),
  check (discount_type <> 'percent' or discount_value <= 100)
);

alter table public.orders add column if not exists coupon_code text;
alter table public.orders add column if not exists discount_amount numeric(12,2) not null default 0 check (discount_amount >= 0);

alter table public.coupons enable row level security;
drop policy if exists coupons_admin_all on public.coupons;
create policy coupons_admin_all on public.coupons
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
grant select, insert, update, delete on public.coupons to authenticated;

-- New six-argument checkout overload. Existing five-argument checkout remains compatible.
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
  insert into public.orders(customer_name,phone,address,notes,total,coupon_code,discount_amount)
  values(trim(p_customer_name),trim(p_phone),trim(p_address),coalesce(p_notes,''),v_total,v_code,v_discount)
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

-- Replace tracking response with coupon/discount details, while keeping customer contact details private.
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
    'coupon_code', o.coupon_code,
    'discount_amount', o.discount_amount,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('product_name',oi.product_name,'quantity',oi.quantity) order by oi.id)
      from public.order_items oi where oi.order_id=o.id
    ), '[]'::jsonb)
  )
  from public.orders o where o.id=p_order_id;
$$;
revoke all on function public.track_store_order(uuid) from public;
grant execute on function public.track_store_order(uuid) to anon, authenticated;
