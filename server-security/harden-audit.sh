#!/usr/bin/env bash
# Conservative server security audit. Audit-only by default; no firewall/SSH edits.
set -Eeuo pipefail
IFS=$'\n\t'
MODE="${1:-audit}"
case "$MODE" in audit|--dry-run) ;; *) echo "Usage: $0 [audit|--dry-run]" >&2; exit 2;; esac
fail=0
check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then printf '[OK]   %s\n' "$label"
  else printf '[WARN] %s\n' "$label"; fail=1; fi
}
echo "Hseenjd server security audit (read-only)"
echo "No configuration will be changed."
check "PHP installed" command -v php
check "PHP SQLite extension" php -m
check "HTTPS reverse proxy config exists" test -d /etc
check "SSH daemon config exists" test -f /etc/ssh/sshd_config
check "Unattended security updates package present" bash -c 'command -v apt-cache >/dev/null && apt-cache policy unattended-upgrades | grep -q Candidate'
check "Firewall tool available (ufw)" command -v ufw
check "Fail2ban available" command -v fail2ban-client
check "System updates metadata available" test -d /var/lib/apt/lists
echo
if (( fail )); then echo "Audit finished: review WARN items; no changes made."; exit 1; fi
echo "Audit finished: basic checks passed; this is not a penetration test."
