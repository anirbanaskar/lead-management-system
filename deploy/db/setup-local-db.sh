#!/usr/bin/env bash
# Install Postgres on the Droplet as the CRM's future PRIMARY database, with the backup job.
# Safe to re-run. It does NOT change which database the CRM uses — `lms_db.py switch` does that.
#
#   From your Mac:   scp -r deploy/db root@DROPLET_IP:/root/lms-db
#   On the Droplet:  bash /root/lms-db/setup-local-db.sh        (PG_MAJOR=18 to change version)
#
# PG_MAJOR must be at least the Postgres version of the Neon project being copied.
set -euo pipefail
PG_MAJOR=${PG_MAJOR:-17}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
CONF=/etc/lms/backup.env
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
id lms >/dev/null 2>&1 || { echo "The lms user is missing — set up the app first." >&2; exit 1; }
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

step "PostgreSQL $PG_MAJOR (official apt.postgresql.org repository)"
export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=l # only list services needing a restart: never restart the other sites
apt-get install -yq postgresql-common ca-certificates
/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
apt-get install -yq "postgresql-$PG_MAJOR" "postgresql-client-$PG_MAJOR"
systemctl enable --now postgresql

psql_su() { runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 -p 5432 "$@"; }

step "Database, roles and settings file"
mkdir -p /etc/lms
if ! grep -q '^LOCAL_DATABASE_URL=' "$CONF" 2>/dev/null; then
  PW=$(openssl rand -hex 24)
  if psql_su -tAc "SELECT 1 FROM pg_roles WHERE rolname='lms'" | grep -q 1; then
    echo "ALTER ROLE lms PASSWORD '$PW';" | psql_su
  else
    # BYPASSRLS mirrors the Neon owner role; the app itself runs statements as crm_app.
    echo "CREATE ROLE lms LOGIN BYPASSRLS PASSWORD '$PW';" | psql_su
  fi
  cat >>"$CONF" <<CONFEOF
# Local primary database (written by setup-local-db.sh)
LOCAL_DATABASE_URL=postgresql://lms:$PW@127.0.0.1:5432/lms
# Neon connection used for backups. Filled in by the switch; empty = local dump files only.
NEON_BACKUP_URL=
# Separate Neon database that receives the copy (the original database is never written to).
BACKUP_DB=lms_backup
KEEP_DAYS=14
CONFEOF
fi
chown root:lms "$CONF"
chmod 640 "$CONF"
psql_su -tAc "SELECT 1 FROM pg_roles WHERE rolname='crm_app'" | grep -q 1 || psql_su -c "CREATE ROLE crm_app NOLOGIN NOBYPASSRLS"
psql_su -c "GRANT crm_app TO lms WITH ADMIN TRUE, INHERIT TRUE, SET TRUE"
psql_su -tAc "SELECT 1 FROM pg_database WHERE datname='lms'" | grep -q 1 || psql_su -c "CREATE DATABASE lms OWNER lms"

step "Backup job"
install -d -m 755 /usr/local/lib/lms
install -m 755 "$HERE/lms_db.py" /usr/local/lib/lms/lms_db.py
install -d -m 700 -o lms -g lms /srv/lms/backups
install -m 644 "$HERE/lms-db-backup.service" "$HERE/lms-db-backup.timer" /etc/systemd/system/
mkdir -p /etc/systemd/system/lms.service.d
printf '[Unit]\nAfter=postgresql.service\nWants=postgresql.service\n' >/etc/systemd/system/lms.service.d/postgres.conf
systemctl daemon-reload
echo "Backup timer installed (enabled by the switch)."

step "Done"
ss -tln | grep -E ':5432\b' || true
echo "Next, once Neon is reachable:  python3 /usr/local/lib/lms/lms_db.py switch"
