-- Hseenjd Store: read-only Supabase diagnostics
-- Run this in Supabase SQL Editor. These queries do not change your database.

-- 1) Confirm required public tables and their columns.
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('products', 'admin_users')
order by table_name, ordinal_position;

-- 2) Inspect row-level security policies for the store tables.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('products', 'admin_users')
order by tablename, policyname;

-- 3) Confirm the image bucket expected by admin.html.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id = 'game-images';

-- 4) Confirm the admin-check function exists.
select routine_name, routine_type
from information_schema.routines
where routine_schema = 'public'
  and routine_name = 'is_admin';
