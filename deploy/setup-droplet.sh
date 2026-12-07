#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 Droplet for the Admissions CRM. Safe to re-run.
#
#   From your Mac:   scp -r deploy root@DROPLET_IP:/root/lms-deploy
#   On the Droplet:  DOMAIN=crm.yourinstitute.in ACME_EMAIL=it@yourinstitute.in \
#                    REPO_URL=git@github.com:you/admissions-crm.git \
#                    bash /root/lms-deploy/setup-droplet.sh
#
# REPO_URL is optional: leave it out to upload the code from your Mac with deploy/upload.sh.
# Installs Node 24, Caddy (HTTPS), a firewall, swap and automatic security updates; creates the
# `lms` user, /srv/lms and /etc/lms/lms.env; installs the systemd service and the Caddyfile.
set -euo pipefail

DOMAIN=${DOMAIN:?Set DOMAIN, e.g. DOMAIN=crm.yourinstitute.in}
ACME_EMAIL=${ACME_EMAIL:?Set ACME_EMAIL (certificate expiry notices go there)}
REPO_URL=${REPO_URL:-}
BRANCH=${BRANCH:-main}
NODE_MAJOR=${NODE_MAJOR:-24}
APP_USER=lms
APP_DIR=/srv/lms
ENV_DIR=/etc/lms
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
[[ -f $HERE/lms.service && -f $HERE/Caddyfile && -f $HERE/deploy.sh ]] || {
  echo "Keep setup-droplet.sh next to lms.service, Caddyfile and deploy.sh." >&2
  exit 1
}
step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

step "System packages and automatic security updates"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get upgrade -yq
apt-get install -yq curl git rsync ufw unattended-upgrades ca-certificates gnupg debian-keyring \
  debian-archive-keyring apt-transport-https
dpkg-reconfigure -f noninteractive unattended-upgrades

step "Swap (next build needs ~1.5 GB of memory)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  sysctl -q vm.swappiness=10
  echo 'vm.swappiness=10' >/etc/sysctl.d/99-swappiness.conf
else
  echo "swap already on"
fi

step "Node.js $NODE_MAJOR"
if ! node --version 2>/dev/null | grep -q "^v$NODE_MAJOR\."; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -yq nodejs
fi
node --version

step "Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key |
    gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt >/etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q
  apt-get install -yq caddy
fi
caddy version

step "Firewall: SSH, HTTP, HTTPS only"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw allow 443/udp >/dev/null # HTTP/3
ufw --force enable

step "App user $APP_USER and $APP_DIR"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "$APP_DIR" --shell /bin/bash "$APP_USER"
mkdir -p "$APP_DIR/releases" "$APP_DIR/.ssh"
# Let the same SSH keys that log in as root deploy as lms (used by deploy/upload.sh).
if [[ -f /root/.ssh/authorized_keys ]]; then
  cp /root/.ssh/authorized_keys "$APP_DIR/.ssh/authorized_keys"
fi
chmod 700 "$APP_DIR/.ssh"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
usermod -aG systemd-journal "$APP_USER" # read its own logs: journalctl -u lms
install -m 755 -o "$APP_USER" -g "$APP_USER" "$HERE/deploy.sh" "$APP_DIR/deploy.sh"

# lms may restart its own service (and read its logs) without a password — nothing else.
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

# Push notifications: npx web-push generate-vapid-keys (on your Mac), then fill in all three
# (a group that is only partly filled stops the server from starting).
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=

# Lead capture and Google Sheets backup (optional) — see README.
INBOUND_WEBHOOK_SECRET=$(openssl rand -base64 32 | tr -d '/+=')
# Meta: all three or none. Verify token: openssl rand -hex 16
META_APP_ID=
META_APP_SECRET=
META_VERIFY_TOKEN=
META_GRAPH_VERSION=v24.0
GOOGLE_SERVICE_ACCOUNT_JSON_BASE64=
GOOGLE_SHEETS_SPREADSHEET_ID=
ENV
  echo "created $ENV_DIR/lms.env with fresh secrets — fill in DATABASE_URL and the VAPID keys"
else
  echo "$ENV_DIR/lms.env already exists (left unchanged)"
fi
chown root:"$APP_USER" "$ENV_DIR" "$ENV_DIR/lms.env"
chmod 750 "$ENV_DIR"
chmod 640 "$ENV_DIR/lms.env"

step "systemd service"
install -m 644 "$HERE/lms.service" /etc/systemd/system/lms.service
systemctl daemon-reload
systemctl enable lms >/dev/null
echo "lms.service installed (starts on the first deploy)"

step "Caddy site for $DOMAIN"
mkdir -p /var/log/caddy
chown caddy:caddy /var/log/caddy
sed -e "s/DOMAIN_PLACEHOLDER/$DOMAIN/g" -e "s/ACME_EMAIL_PLACEHOLDER/$ACME_EMAIL/g" "$HERE/Caddyfile" >/etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy || systemctl restart caddy

step "Code"
if [[ -n $REPO_URL ]]; then
  if [[ ! -f $APP_DIR/.ssh/id_ed25519 ]]; then
    sudo -u "$APP_USER" ssh-keygen -q -t ed25519 -N "" -C "lms@$DOMAIN" -f "$APP_DIR/.ssh/id_ed25519"
  fi
  sudo -u "$APP_USER" sh -c "ssh-keyscan -t ed25519 github.com >> $APP_DIR/.ssh/known_hosts 2>/dev/null; sort -u -o $APP_DIR/.ssh/known_hosts $APP_DIR/.ssh/known_hosts"
  if [[ -d $APP_DIR/repo/.git ]]; then
    echo "repo already cloned"
  elif sudo -u "$APP_USER" git clone -q --branch "$BRANCH" "$REPO_URL" "$APP_DIR/repo"; then
    echo "cloned $REPO_URL ($BRANCH)"
  else
    echo
    echo "Could not clone. Add this read-only deploy key to the GitHub repo"
    echo "(Settings → Deploy keys → Add deploy key), then run this script again:"
    echo
    cat "$APP_DIR/.ssh/id_ed25519.pub"
    exit 1
  fi
else
  sudo -u "$APP_USER" mkdir -p "$APP_DIR/repo"
  echo "No REPO_URL: upload the code from your Mac with deploy/upload.sh"
fi

step "Done. Next:"
cat <<NEXT
  1. Edit the settings:      nano $ENV_DIR/lms.env     (DATABASE_URL, VAPID keys, …)
     (suggested VAPID_SUBJECT: mailto:$ACME_EMAIL)
  2. First deploy:           sudo -iu $APP_USER ./deploy.sh $BRANCH
                             (or from your Mac: deploy/upload.sh $APP_USER@$DOMAIN)
  3. Super Admin:            sudo -iu $APP_USER sh -c 'cd current && ENV_FILE=$ENV_DIR/lms.env npm run create-super-admin -- --email you@x.in --name "Your Name"'
  4. Open                    https://$DOMAIN
NEXT
