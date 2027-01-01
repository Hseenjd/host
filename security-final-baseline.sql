-- NABD / Hseenjd Store — final safe database privilege baseline
-- Run in Supabase SQL Editor as the project owner (postgres).
--
-- Scope:
--   * Removes unnecessary REFERENCES, TRIGGER, TRUNCATE table privileges
--     from anon/authenticated in the public schema.
--   * Removes CREATE on the public schema from browser-facing roles.
--   * Preserves existing SELECT/INSERT/UPDATE/DELETE grants, RLS policies,
--     table data, functions, Storage policies, and bucket visibility.
--   * Does NOT enable FORCE ROW LEVEL SECURITY or change is_admin().
--
-- Important:
--   This is a conservative privilege baseline based on the schema and
--   policies inspected so far. It is not a complete security certification.
--   Do not add broad grants or disable RLS to resolve application errors.

BEGIN;

-- Browser-facing roles must not be able to create objects in public.
REVOKE CREATE ON SCHEMA public FROM anon, authenticated;

-- These privileges are not required for normal browser CRUD and bypass
-- the intended row-policy model (TRUNCATE in particular is not row-filtered).
REVOKE REFERENCES, TRIGGER, TRUNCATE
ON ALL TABLES IN SCHEMA public
FROM anon, authenticated;

-- Verify that the targeted privileges are gone.
SELECT
  table_name,
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND privilege_type IN ('REFERENCES', 'TRIGGER', 'TRUNCATE')
ORDER BY table_name, grantee, privilege_type;

-- Verify RLS remains enabled on every public table/partition.
SELECT
  n.nspname AS schema_name,
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- Review browser-facing schema privileges.
SELECT
  n.nspname AS schema_name,
  r.rolname AS role_name,
  has_schema_privilege(r.rolname, n.oid, 'USAGE') AS has_usage,
  has_schema_privilege(r.rolname, n.oid, 'CREATE') AS has_create
FROM pg_namespace n
CROSS JOIN pg_roles r
WHERE n.nspname = 'public'
  AND r.rolname IN ('anon', 'authenticated')
ORDER BY r.rolname;

COMMIT;
