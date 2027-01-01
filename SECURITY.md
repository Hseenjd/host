# Security Policy

## Supported deployment

This repository contains a static GitHub Pages storefront that uses Supabase for authentication, database access, and storage. GitHub-side checks do not replace Supabase Row Level Security (RLS), Storage policies, Auth protections, or database backups.

## Reporting a vulnerability

Please do not publish credentials, access tokens, customer information, or exploit details in public issues.

Report suspected vulnerabilities privately to the repository owner through GitHub's private vulnerability reporting feature, if it is enabled. If private reporting is unavailable, open a minimal issue asking for a private contact method without including sensitive details.

## Security requirements

- Never commit Supabase `service_role`, secret, database, or other privileged keys.
- Only the Supabase publishable/anon key may be present in browser code, and only when RLS and Storage policies correctly restrict access.
- Keep administrator authorization enforced by database policies and server-side checks. Hiding admin UI elements is not authorization.
- Keep RLS enabled on every application table exposed through the Data API.
- Restrict Storage uploads by bucket, authenticated owner, file size, and allowed MIME types.
- Do not trust client-supplied prices, totals, roles, or order status.
- Review automated CodeQL and secret-scanning alerts before deployment.
- Maintain and periodically test database backups through Supabase project settings.

## Scope and limitations

The GitHub Actions workflow in this repository performs CodeQL analysis and secret scanning. It cannot configure Supabase project settings, deploy a WAF, change Auth rate limits, or create/verify database backups. Those controls must be configured in their respective services.
