#!/usr/bin/env bash
# One-time setup of the Admissions CRM on a Droplet that ALREADY hosts other sites behind nginx.
# Use this instead of setup-droplet.sh when nginx owns ports 80/443 (setup-droplet.sh installs
# Caddy, forces Node 24 and rewrites the firewall, which would break the existing sites).
#
#   From your Mac:   scp -r deploy root@DROPLET_IP:/root/lms-deploy
#   On the Droplet:  DOMAIN=crm.example.com ACME_EMAIL=you@example.com \
#                    bash /root/lms-deploy/setup-shared-droplet.sh
#
# It only ADDS things: the `lms` user, /srv/lms, /etc/lms/lms.env, lms.service (port 3002 by
# default), one nginx site, and a certificate (once DNS points at this server). It never touches
# the other sites' nginx files, services, firewall rules or Node version. Safe to re-run.
set -euo pipefail

DOMAIN=${DOMAIN:?Set DOMAIN, e.g. DOMAIN=crm.example.com}
ACME_EMAIL=${ACME_EMAIL:?Set ACME_EMAIL (certificate expiry notices go there)}
APP_PORT=${APP_PORT:-3002}
ADMIN_PUBKEY_FILE=${ADMIN_PUBKEY_FILE:-} # optional: public key allowed to ssh/rsync as lms
APP_USER=lms
APP_DIR=/srv/lms
ENV_DIR=/etc/lms
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
[[ -f $HERE/lms.service && -f $HERE/deploy.sh && -f $HERE/nginx-lms.conf ]] || {
  echo "Keep this script next to lms.service, deploy.sh and nginx-lms.conf." >&2
  exit 1
}
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

step "Checks"
command -v nginx >/dev/null || { echo "nginx is not installed — use setup-droplet.sh (Caddy) instead." >&2; exit 1; }
if ss -tln | awk '{print $4}' | grep -qE "[:.]$APP_PORT$" && ! systemctl is-active --quiet lms; then
  echo "Port $APP_PORT is already used by something else — set APP_PORT=<free port>." >&2
  exit 1
fi
NODE_VER=$(node --version 2>/dev/null | sed 's/^v//; s/\..*//' || true)
[[ -n $NODE_VER && $NODE_VER -ge 22 ]] || { echo "Node >= 22 is required (found: ${NODE_VER:-none})." >&2; exit 1; }
echo "node $(node --version), nginx $(nginx -v 2>&1 | cut -d/ -f2), port $APP_PORT"

step "Packages needed (rsync, certbot nginx plugin) — nothing is upgraded"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -yq rsync curl openssl python3-certbot-nginx

step "Swap"
swapon --show | grep -q . && echo "swap already on" || echo "WARNING: no swap; the build may run out of memory"

step "App user $APP_USER and $APP_DIR"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$APP_DIR" --shell /bin/bash "$APP_USER"
mkdir -p "$APP_DIR/releases" "$APP_DIR/repo" "$APP_DIR/.ssh"
if [[ -n $ADMIN_PUBKEY_FILE && -f $ADMIN_PUBKEY_FILE ]]; then
  touch "$APP_DIR/.ssh/authorized_keys"
  grep -qxF "$(cat "$ADMIN_PUBKEY_FILE")" "$APP_DIR/.ssh/authorized_keys" || cat "$ADMIN_PUBKEY_FILE" >>"$APP_DIR/.ssh/authorized_keys"
fi
chmod 700 "$APP_DIR/.ssh"
[[ ! -f $APP_DIR/.ssh/authorized_keys ]] || chmod 600 "$APP_DIR/.ssh/authorized_keys"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
usermod -aG systemd-journal "$APP_USER"
install -m 755 -o "$APP_USER" -g "$APP_USER" "$HERE/deploy.sh" "$APP_DIR/deploy.sh"

cat >/etc/sudoers.d/lms <<'SUDO'
lms ALL=(root) NOPASSWD: /usr/bin/systemctl restart lms, /usr/bin/systemctl is-active lms, /usr/bin/systemctl status lms, /usr/bin/journalctl -u lms *
SUDO
chmod 440 /etc/sudoers.d/lms
visudo -cf /etc/sudoers.d/lms >/dev/null

step "Environment file $ENV_DIR/lms.env"
mkdir -p "$ENV_DIR"
if [[ ! -f $ENV_DIR/lms.env ]]; then
  cat >"$ENV_DIR/lms.env" <<ENV
# Admissions CRM production settings. Format: KEY=value, one per line.
# Wrap a value in double quotes if it contains # or spaces. See .env.example for every option.
APP_URL=https://$DOMAIN
PORT=$APP_PORT
CRON_SECRET=$(openssl rand -base64 32)
APP_ENCRYPTION_KEY=$(openssl rand -base64 32)
INTERNAL_SCHEDULER=on
LOG_LEVEL=info
SESSION_TTL_DAYS=365

# Neon: the POOLED connection string (host contains -pooler), ending in ?sslmode=require
DATABASE_URL=
DATABASE_SSL=require
DATABASE_POOL_MAX=8
DATABASE_CONNECT_TIMEOUT_MS=8000

# Push notifications: all three or none.
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:$ACME_EMAIL

INBOUND_WEBHOOK_SECRET=$(openssl rand -base64 32 | tr -d '/+=')
# Meta: all three or none. Verify token: openssl rand -hex 16
META_APP_ID=
META_APP_SECRET=
META_VERIFY_TOKEN=
META_GRAPH_VERSION=v24.0
GOOGLE_SERVICE_ACCOUNT_JSON_BASE64=
GOOGLE_SHEETS_SPREADSHEET_ID=
ENV
  echo "created $ENV_DIR/lms.env with fresh secrets — fill in DATABASE_URL"
else
  echo "$ENV_DIR/lms.env already exists (left unchanged)"
fi
chown root:"$APP_USER" "$ENV_DIR" "$ENV_DIR/lms.env"
chmod 750 "$ENV_DIR"
chmod 640 "$ENV_DIR/lms.env"

step "systemd service (port $APP_PORT)"
sed "s/^Environment=PORT=.*/Environment=PORT=$APP_PORT/" "$HERE/lms.service" >/etc/systemd/system/lms.service
chmod 644 /etc/systemd/system/lms.service
systemctl daemon-reload
systemctl enable lms >/dev/null
echo "lms.service installed (starts on the first deploy)"

step "nginx site for $DOMAIN"
sed -e "s/DOMAIN_PLACEHOLDER/$DOMAIN/g" -e "s/PORT_PLACEHOLDER/$APP_PORT/g" "$HERE/nginx-lms.conf" >/etc/nginx/sites-available/lms
ln -sfn /etc/nginx/sites-available/lms /etc/nginx/sites-enabled/lms
nginx -t
systemctl reload nginx
echo "nginx reloaded; other sites untouched"

step "HTTPS certificate"
SERVER_IP=$(curl -fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)
DNS_IP=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
if [[ -n $SERVER_IP && $DNS_IP == "$SERVER_IP" ]]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$ACME_EMAIL" --redirect
else
  echo "DNS for $DOMAIN points to '${DNS_IP:-nothing}', this server is '${SERVER_IP:-unknown}'."
  echo "Add the A record, wait until it resolves, then re-run this script (or run:"
  echo "  certbot --nginx -d $DOMAIN -m $ACME_EMAIL --agree-tos --redirect )"
fi

step "Done. Next:"
cat <<NEXT
  1. Edit the settings:  nano $ENV_DIR/lms.env     (DATABASE_URL, VAPID keys, …)
  2. First deploy:       from your Mac: deploy/upload.sh $APP_USER@<server>
  3. Super Admin:        sudo -iu $APP_USER sh -c 'cd current && ENV_FILE=$ENV_DIR/lms.env npm run create-super-admin -- --email you@x.in --name "Your Name"'
  4. Open                https://$DOMAIN
NEXT
