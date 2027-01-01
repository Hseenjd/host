-- HSEENJD / NABD — SINGLE-RUN SECURITY PREFLIGHT
-- READ ONLY. Safe to run in Supabase SQL Editor.
-- This script changes NO tables, policies, grants, users, MFA factors, or data.
-- Its output is required before preparing a production hardening migration.
--
-- Why this is a preflight: the repository does not contain the live definition
-- of public.is_admin(), the complete products/admin_users schema, or all live
-- Storage policies. Applying broad REVOKE/GRANT statements without those facts
-- can lock out the store or leave an admin authorization bypass.

-- 1. Required application tables and their live RLS status.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r','p')
order by c.relname;

-- 2. Full live column definitions for the core tables.
select table_name, ordinal_position, column_name, data_type,
       is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'products','admin_users','orders','order_items','coupons',
    'announcements','customer_favorites','product_reviews',
    'customer_notifications'
  )
order by table_name, ordinal_position;

-- 3. All live RLS policies, including any policies not present in GitHub.
select schemaname, tablename, policyname, permissive, roles, cmd,
       qual as using_expression, with_check
from pg_policies
where schemaname in ('public','storage')
order by schemaname, tablename, policyname;

-- 4. Explicit table privileges for app roles.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public','storage')
  and grantee in ('PUBLIC','anon','authenticated')
order by table_schema, table_name, grantee, privilege_type;

-- 5. Live definitions and execution grants for security-sensitive functions.
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, p.proconfig as function_settings,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'is_admin','create_store_order','track_store_order',
    'notify_customer_order_status'
  )
order by p.proname, arguments;

select routine_schema, routine_name, specific_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in (
    'is_admin','create_store_order','track_store_order',
    'notify_customer_order_status'
  )
order by routine_name, grantee, privilege_type;

-- 6. Storage buckets and restrictions.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- 7. Admin MFA factor counts only; never exposes secrets or TOTP codes.
select factor_type, status, count(*) as total
from auth.mfa_factors
group by factor_type, status
order by factor_type, status;

-- 8. Check admin policies that do not explicitly require AAL2.
select schemaname, tablename, policyname, cmd,
       qual as using_expression, with_check
from pg_policies
where schemaname = 'public'
  and (
    coalesce(qual,'') ilike '%is_admin%'
    or coalesce(with_check,'') ilike '%is_admin%'
  )
  and coalesce(qual,'') not ilike '%aal2%'
  and coalesce(with_check,'') not ilike '%aal2%'
order by tablename, policyname;

-- 9. Tables without RLS in public schema.
select c.relname as table_name
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r','p')
  and not c.relrowsecurity
order by c.relname;

-- END: This file is diagnostic only. No changes were made.
