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
