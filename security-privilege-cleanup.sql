-- NABD / Hseenjd store: targeted removal of unnecessary table privileges
-- Run as the Supabase SQL Editor project owner (postgres).
-- This migration does NOT change table data, RLS settings, policies, or normal CRUD grants.
-- It removes only REFERENCES, TRIGGER, and TRUNCATE from anon/authenticated
-- across existing tables in the public schema.

BEGIN;

REVOKE REFERENCES, TRIGGER, TRUNCATE
ON ALL TABLES IN SCHEMA public
FROM anon, authenticated;

-- Verification: these rows should be empty after the REVOKE.
SELECT
  table_name,
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated')
  AND privilege_type IN ('REFERENCES', 'TRIGGER', 'TRUNCATE')
ORDER BY table_name, grantee, privilege_type;

-- Confirm RLS remains enabled on every public table.
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

COMMIT;
