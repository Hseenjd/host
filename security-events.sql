-- HSEENJD / NABD security event log (schema only)
-- Creates a private, admin-readable log table. No fake events are inserted.
-- Only trusted server-side services (service_role) should write to this table.
-- GitHub Pages/browser clients cannot safely capture visitor IP addresses.

BEGIN;

CREATE TABLE IF NOT EXISTS public.security_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  source_ip inet,
  event_type text NOT NULL,
  path text,
  source text NOT NULL DEFAULT 'server',
  user_agent text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS security_events_occurred_at_idx
  ON public.security_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS security_events_source_ip_idx
  ON public.security_events (source_ip);

ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.security_events FROM anon, authenticated;
GRANT SELECT ON TABLE public.security_events TO authenticated;
GRANT ALL ON TABLE public.security_events TO service_role;

DROP POLICY IF EXISTS security_events_admin_read ON public.security_events;
CREATE POLICY security_events_admin_read
  ON public.security_events
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

COMMIT;

-- After creating the table, connect a trusted server-side log source:
-- Cloudflare WAF/Security Events, reverse-proxy logs, or a secured Supabase
-- Edge Function/auth log integration. Never put service_role keys in HTML.
