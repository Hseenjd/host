-- Hseenjd / NABD security audit (READ ONLY)
-- Run in Supabase SQL Editor using the project owner account.
-- This file only reports configuration; it does not change data or permissions.

-- 1) RLS status for application tables.
select n.nspname as schema_name, c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','storage')
  and c.relkind = 'r'
  and (n.nspname = 'storage' or c.relname in
       ('products','admin_users','orders','order_items','announcements'))
order by 1,2;

-- 2) Every policy on the store tables and uploaded files.
select schemaname, tablename, policyname, permissive, roles, cmd,
       qual as using_expression, with_check
from pg_policies
where (schemaname = 'public' and tablename in
       ('products','admin_users','orders','order_items','announcements'))
   or (schemaname = 'storage' and tablename = 'objects')
order by schemaname, tablename, policyname;

-- 3) Explicit table privileges for public/anon/authenticated roles.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public','storage')
  and table_name in ('products','admin_users','orders','order_items','announcements','objects')
  and grantee in ('PUBLIC','anon','authenticated')
order by table_schema, table_name, grantee, privilege_type;

-- 4) Security-sensitive function definitions and settings.
select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('is_admin','create_store_order')
order by p.proname;

-- 5) Who can execute security-sensitive functions?
select routine_schema, routine_name, specific_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name in ('is_admin','create_store_order')
order by routine_name, grantee, privilege_type;

-- 6) Storage bucket restrictions.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'game-images';

-- 7) Check whether sensitive application tables have RLS enabled.
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('products','admin_users','orders','order_items','announcements')
order by c.relname;

-- 8) Check for duplicate or missing indexes on order lookup paths.
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('orders','order_items','products')
order by tablename, indexname;
