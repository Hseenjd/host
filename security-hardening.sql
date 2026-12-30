-- Hseenjd / NABD security hardening
-- Run ONCE in Supabase SQL Editor after the store feature migrations.
-- This tightens direct table privileges. Existing RLS policies remain the row-level
-- boundary; this script does not replace policy review, MFA, backups, or monitoring.
begin;

-- Make sure row-level security is active on every customer/admin data table.
alter table public.products enable row level security;
alter table public.admin_users enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.announcements enable row level security;
alter table public.coupons enable row level security;
alter table public.customer_favorites enable row level security;
alter table public.product_reviews enable row level security;
alter table public.customer_notifications enable row level security;

-- Remove inherited/broad direct access first.
revoke all on table public.admin_users from public, anon, authenticated;
revoke all on table public.orders from public, anon;
revoke all on table public.order_items from public, anon;
revoke all on table public.coupons from public, anon;
revoke all on table public.customer_favorites from public, anon;
revoke all on table public.customer_notifications from public, anon;
revoke all on table public.products from public, anon, authenticated;
revoke all on table public.announcements from public, anon, authenticated;
revoke all on table public.product_reviews from public, anon, authenticated;

-- Public storefront: read-only catalogue, published announcements and approved reviews.
grant select on table public.products to anon, authenticated;
grant select on table public.announcements to anon, authenticated;
grant select on table public.product_reviews to anon, authenticated;

-- Admin operations are still constrained by the existing is_admin() RLS policies.
grant insert, update, delete on table public.products to authenticated;
grant insert, update, delete on table public.announcements to authenticated;
grant select, insert, update, delete on table public.coupons to authenticated;
grant insert, update, delete on table public.product_reviews to authenticated;

-- Orders can only be created through the validated checkout RPC by anonymous users.
-- Signed-in customers/admins can read only rows allowed by their RLS policies.
grant select, update on table public.orders to authenticated;
grant select on table public.order_items to authenticated;

-- Customers can manage only their own favourites (enforced by RLS).
grant select, insert, delete on table public.customer_favorites to authenticated;

-- Customers can read their own notifications and update only the read timestamp.
grant select on table public.customer_notifications to authenticated;
grant update (read_at) on table public.customer_notifications to authenticated;

-- Announcement identity sequence is needed for admin inserts.
grant usage, select on sequence public.announcements_id_seq to authenticated;

-- Ensure checkout and tracking RPCs are not executable via PUBLIC by default.
revoke all on function public.create_store_order(text,text,text,text,jsonb,text) from public;
grant execute on function public.create_store_order(text,text,text,text,jsonb,text) to anon, authenticated;
revoke all on function public.track_store_order(uuid) from public;
grant execute on function public.track_store_order(uuid) to anon, authenticated;

commit;

-- IMPORTANT:
-- 1) Never put Supabase service_role/secret keys in index.html or admin.html.
-- 2) Keep the admin account protected with a unique password and MFA in Supabase Auth.
-- 3) Review the output of security-audit.sql after running this migration.
-- 4) This migration assumes all listed feature tables and the two RPC functions exist.
