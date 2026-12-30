# Hseenjd Admin Security Baseline

This folder is an **independent, optional PHP security baseline**. It does not modify the existing GitHub Pages storefront or Supabase policies.

## Important architecture note
The current storefront is hosted on GitHub Pages, which serves static files and does not execute PHP or Bash. These files only run on a separate Linux/PHP host. Do not upload `admin.php` into the public Pages site expecting it to execute.

## Included
- `admin.php`: standalone email/password admin login shell using HTTPS-only cookies, Argon2id, CSRF tokens, session rotation/idle timeout, prepared SQL statements, basic rate limiting, and audit events.
- `harden-audit.sh`: read-only server checks. It does not edit SSH, firewall, packages, or system configuration.
- No default admin account, password, token, API key, or database is included.

## Requirements
- PHP 8.2+ with `pdo_sqlite` and Argon2id support.
- Linux host with HTTPS configured.
- A database path outside the web root, writable only by the PHP service account.

## First-time setup
1. Put `admin.php` on a PHP-capable host behind HTTPS.
2. Create a private database directory, e.g. `/var/lib/hseenjd-admin`, owned by the PHP service account and mode `0700`.
3. Set environment variable `BAWABA_DB=/var/lib/hseenjd-admin/admin.sqlite`.
4. Run once from a trusted terminal: `php admin.php create-admin`.
5. Keep the database outside the document root and restrict its permissions to the PHP service account.
6. Expose the page only after HTTPS and host-level access controls are configured.

## Audit
Run `bash harden-audit.sh audit` as an unprivileged user first. It is read-only. A warning is not automatically a vulnerability; review it with the host administrator.

## Production limitations
This is a login shell, not a complete integration with the Hseenjd Supabase admin panel. It does not implement store actions, Supabase authorization, MFA/passkeys, WAF, DDoS filtering, malware scanning, or encrypted off-site backups. Enforce authorization in every server/API operation and in Supabase Row Level Security. Never put Supabase service-role keys or server secrets in browser code or Git.

Do not claim the site is “unhackable”. Have the deployed host reviewed and test backup restoration before relying on it. Do not run automatic firewall or SSH changes on a remote server without console access and a tested rollback plan.


## Hseenjd storefront integration warning
The current `admin.html` uses Supabase Auth `signInWithPassword` and checks the `is_admin()` RPC before loading the dashboard. This standalone PHP login does **not** protect that existing page and must not be treated as a drop-in replacement. For the live GitHub Pages + Supabase site, the effective security boundary is Supabase Auth, correctly restricted `is_admin()` function permissions, Row Level Security policies on every table, and Storage policies. Keep the publishable key public by design; never expose a service-role/secret key. Enable MFA for the administrator in Supabase Auth settings and review `security-audit.sql` and `security-hardening.sql` before applying anything. Do not run the SQL migration blindly: it assumes all referenced tables, sequences, and RPC signatures already exist.


## Existing Supabase admin panel update
The existing `admin.html` now prompts for a TOTP challenge when the signed-in administrator has a verified TOTP factor, clears the password field after sign-in, uses generic login errors, and signs out after 15 minutes of inactivity in that browser tab. This does not create or enroll a TOTP factor automatically. If no verified factor exists, the page displays a warning and allows the current password-only flow so the owner is not unexpectedly locked out.

**Important:** A browser-side MFA prompt is not sufficient by itself. Supabase RLS policies and any SECURITY DEFINER admin functions must also require an AAL2 JWT for privileged actions. Run the new checks in `security-audit.sql` (sections 16–17), inspect the exact current `is_admin()` definition and all policies, then enforce AAL2 in the database policies before treating MFA as mandatory. The SQL audit is read-only; it does not change policies.
