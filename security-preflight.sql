-- Hseenjd security preflight (READ ONLY)
-- Run in Supabase SQL Editor as project owner.
-- This script changes NOTHING. Its output is used to build a safe, schema-matched
-- hardening migration instead of blindly revoking permissions from live tables.

-- 1. Every ordinary/partitioned table in public and its RLS state.
select n.nspname as schema_name,
       c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as force_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r','p')
order by c.relname;

-- 2. All current policies in public and storage.
select schemaname, tablename, policyname, permissive, roles, cmd,
       qual as using_expression, with_check
from pg_policies
where schemaname in ('public','storage')
order by schemaname, tablename, policyname;

-- 3. Explicit table privileges held by API roles.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema in ('public','storage')
  and grantee in ('PUBLIC','anon','authenticated','service_role')
order by table_schema, table_name, grantee, privilege_type;

-- 4. All public functions, including SECURITY DEFINER and execution grants.
select n.nspname as schema_name,
       p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname, pg_get_function_identity_arguments(p.oid);

select routine_schema, routine_name, specific_name, grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
order by routine_name, grantee, privilege_type;

-- 5. Storage buckets and policies.
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- 6. Sequences and their grants (important for inserts).
select object_schema as sequence_schema,
       object_name as sequence_name,
       grantee, privilege_type
from information_schema.role_usage_grants
where object_type = 'SEQUENCE'
  and object_schema = 'public'
  and grantee in ('PUBLIC','anon','authenticated','service_role')
order by object_name, grantee, privilege_type;

-- 7. Default privileges that may silently grant access to future objects.
select defaclrole::regrole as owner_role,
       n.nspname as schema_name,
       defaclobjtype as object_type,
       defaclacl as default_acl
from pg_default_acl d
left join pg_namespace n on n.oid = d.defaclnamespace
where n.nspname = 'public' or d.defaclnamespace = 0
order by 1,2,3;

-- 8. Security-relevant database settings.
select name, setting
from pg_settings
where name in ('row_security','password_encryption','log_statement',
               'log_connections','log_disconnections')
order by name;

-- 9. MFA factor status counts for diagnosis only. No secrets or factor codes are selected.
select factor_type, status, count(*) as total
from auth.mfa_factors
group by factor_type, status
order by factor_type, status;

-- 10. Flag public tables without RLS.
select n.nspname as schema_name, c.relname as table_name
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r','p')
  and not c.relrowsecurity
order by c.relname;
