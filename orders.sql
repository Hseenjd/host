-- Hseenjd Store database upgrade
-- Run once in Supabase SQL Editor before using the updated website.

-- 1) Product details
alter table public.products
  add column if not exists description text not null default '';

-- 2) Orders: one row per customer checkout
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (char_length(trim(customer_name)) between 2 and 80),
  phone text not null check (char_length(trim(phone)) between 7 and 20),
  address text not null check (char_length(trim(address)) between 5 and 240),
  notes text not null default '' check (char_length(notes) <= 500),
  total numeric(12,2) not null default 0 check (total >= 0),
  status text not null default 'new'
    check (status in ('new','processing','completed','cancelled')),
  created_at timestamptz not null default now()
);

-- 3) Order lines preserve the product name and price at purchase time.
-- product_id is stored as text so it works with either UUID or numeric product IDs.
create table if not exists public.order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id text not null,
  product_name text not null,
  unit_price numeric(12,2) not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 20),
  line_total numeric(12,2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists orders_status_idx on public.orders (status);
create index if not exists order_items_order_id_idx on public.order_items (order_id);

alter table public.orders enable row level security;
alter table public.order_items enable row level security;

drop policy if exists orders_admin_read on public.orders;
create policy orders_admin_read on public.orders
  for select to authenticated using (public.is_admin());

drop policy if exists order_items_admin_read on public.order_items;
create policy order_items_admin_read on public.order_items
  for select to authenticated using (public.is_admin());

grant usage on schema public to anon, authenticated;
grant select on public.orders, public.order_items to authenticated;

-- 4) Public checkout RPC. Customers can submit an order but cannot read orders.
-- Prices are looked up from products on the server, not trusted from the browser.
create or replace function public.create_store_order(
  p_customer_name text,
  p_phone text,
  p_address text,
  p_notes text,
  p_items jsonb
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
  v_total numeric(12,2) := 0;
  v_count integer := 0;
begin
  if char_length(trim(coalesce(p_customer_name, ''))) not between 2 and 80 then
    raise exception 'يرجى إدخال الاسم بشكل صحيح';
  end if;
  if char_length(trim(coalesce(p_phone, ''))) not between 7 and 20 then
    raise exception 'يرجى إدخال رقم هاتف صحيح';
  end if;
  if char_length(trim(coalesce(p_address, ''))) not between 5 and 240 then
    raise exception 'يرجى إدخال العنوان بالتفصيل';
  end if;
  if char_length(coalesce(p_notes, '')) > 500 then
    raise exception 'الملاحظات طويلة جداً';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'سلة المشتريات غير صحيحة';
  end if;
  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 30 then
    raise exception 'عدد المنتجات في السلة غير صحيح';
  end if;

  insert into public.orders (customer_name, phone, address, notes, total)
  values (trim(p_customer_name), trim(p_phone), trim(p_address), coalesce(p_notes, ''), 0)
  returning id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_count := v_count + 1;
    v_product_id := coalesce(v_item->>'id', '');
    begin
      v_quantity := (v_item->>'quantity')::integer;
    exception when others then
      raise exception 'كمية المنتج غير صحيحة';
    end;
    if v_quantity < 1 or v_quantity > 20 then
      raise exception 'كمية المنتج يجب أن تكون بين 1 و20';
    end if;

    select p.name, p.price
      into v_product_name, v_price
      from public.products p
      where p.id::text = v_product_id;

    if not found then
      raise exception 'أحد المنتجات لم يعد متوفراً';
    end if;
    if v_price is null or v_price < 0 then
      raise exception 'سعر المنتج غير صالح';
    end if;

    insert into public.order_items
      (order_id, product_id, product_name, unit_price, quantity, line_total)
    values
      (v_order_id, v_product_id, v_product_name, v_price, v_quantity, v_price * v_quantity);

    v_total := v_total + (v_price * v_quantity);
  end loop;

  if v_count = 0 then
    raise exception 'السلة فارغة';
  end if;

  update public.orders set total = v_total where id = v_order_id;
  return v_order_id;
end;
$$;

revoke all on function public.create_store_order(text, text, text, text, jsonb) from public;
grant execute on function public.create_store_order(text, text, text, text, jsonb) to anon, authenticated;

-- Note: the browser can create orders only through create_store_order.
-- Only authenticated admin accounts can read orders and order items.
