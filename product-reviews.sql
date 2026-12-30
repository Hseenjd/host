-- Hseenjd / NABD: product reviews with moderation
-- Run once in Supabase SQL Editor. Does not change existing products or orders.

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  review_text text not null check (char_length(trim(review_text)) between 5 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  unique (user_id, product_id)
);

create index if not exists product_reviews_product_status_created_idx
  on public.product_reviews(product_id, status, created_at desc);

create index if not exists product_reviews_user_created_idx
  on public.product_reviews(user_id, created_at desc);

alter table public.product_reviews enable row level security;

drop policy if exists product_reviews_read_visible on public.product_reviews;
create policy product_reviews_read_visible
  on public.product_reviews for select to anon, authenticated
  using (status = 'approved' or user_id = (select auth.uid()) or public.is_admin());

drop policy if exists product_reviews_insert_own on public.product_reviews;
create policy product_reviews_insert_own
  on public.product_reviews for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'pending'
    and exists (
      select 1 from public.products p
      where p.id::text = product_reviews.product_id
    )
  );

drop policy if exists product_reviews_admin_update on public.product_reviews;
create policy product_reviews_admin_update
  on public.product_reviews for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists product_reviews_admin_delete on public.product_reviews;
create policy product_reviews_admin_delete
  on public.product_reviews for delete to authenticated
  using (public.is_admin());

grant select on public.product_reviews to anon, authenticated;
grant insert on public.product_reviews to authenticated;
grant update, delete on public.product_reviews to authenticated;

-- Users can submit one review per product. Admins moderate pending reviews.
