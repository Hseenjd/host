-- NABD / Hseenjd: real inventory with atomic checkout protection
-- Run once in Supabase SQL Editor. NULL stock_quantity means legacy/untracked stock.
alter table public.products add column if not exists stock_quantity integer
  check (stock_quantity is null or stock_quantity >= 0);
comment on column public.products.stock_quantity is
  'NULL = inventory not tracked; 0 = out of stock; positive integer = available units';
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
  v_stock integer;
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
    select p.price,p.stock_quantity into v_price,v_stock from public.products p where p.id::text = v_product_id for update;
    if not found then raise exception 'أحد المنتجات لم يعد متوفراً'; end if;
    if v_price is null or v_price < 0 then raise exception 'سعر المنتج غير صالح'; end if;
    if v_stock is not null then
      if v_stock < v_quantity then raise exception 'الكمية المطلوبة من المنتج غير متوفرة في المخزون'; end if;
      update public.products set stock_quantity = stock_quantity - v_quantity where id::text = v_product_id;
    end if;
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

-- Remove the legacy five-argument checkout RPC so it cannot bypass inventory checks.
drop function if exists public.create_store_order(text,text,text,text,jsonb);
