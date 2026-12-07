#!/usr/bin/env bash
# Build and roll out a release on the Droplet. Run as the lms user:
#
#   ./deploy.sh [branch]      build the latest commit of the branch (default: main) from ~/repo
#   ./deploy.sh --upload      build whatever deploy/upload.sh copied into ~/repo (no git)
#   ./deploy.sh --rollback    switch back to the previous release (no build, no migrations)
#
# Each release is built in its own folder (~/releases/<time>-<commit>) while the current one keeps
# serving. Migrations run before the switch; if the new release doesn't answer /api/health within
# a minute, the previous one is put back automatically. The last 3 releases are kept.
set -euo pipefail

APP_DIR=${APP_DIR:-/srv/lms}
ENV_FILE=${ENV_FILE:-/etc/lms/lms.env}
KEEP=${KEEP_RELEASES:-3}
PORT=${PORT:-$(sed -n 's/^PORT=//p' "$ENV_FILE" 2>/dev/null | tail -1)}
PORT=${PORT:-3000}
SERVICE=${SERVICE:-lms}
REPO=$APP_DIR/repo
CURRENT=$APP_DIR/current

log() { printf '\033[1m[deploy %s]\033[0m %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { printf '\033[31m[deploy] %s\033[0m\n' "$*" >&2; exit 1; }

restart_and_check() {
  sudo systemctl restart "$SERVICE"
  for _ in $(seq 1 30); do
    sleep 2
    if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then return 0; fi
  done
  return 1
}

switch_to() { # atomic symlink swap
  ln -sfn "$1" "$APP_DIR/current.next"
  mv -Tf "$APP_DIR/current.next" "$CURRENT"
}

previous_release() { # newest release that isn't the current one
  local cur
  cur=$(readlink -f "$CURRENT" 2>/dev/null || true)
  find "$APP_DIR/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r |
    while read -r name; do
      [[ "$APP_DIR/releases/$name" != "$cur" ]] && { echo "$APP_DIR/releases/$name"; break; }
    done
}

[[ $(id -un) == lms || -n ${ALLOW_ANY_USER:-} ]] || die "Run as the lms user: sudo -iu lms ./deploy.sh"
[[ -r $ENV_FILE ]] || die "Can't read $ENV_FILE"
exec 9>"$APP_DIR/.deploy.lock"
flock -n 9 || die "Another deploy is running."

# --- Rollback -----------------------------------------------------------------------------
if [[ ${1:-} == --rollback ]]; then
  prev=$(previous_release)
  [[ -n $prev ]] || die "No previous release to roll back to."
  log "rolling back to $(basename "$prev")"
  switch_to "$prev"
  if restart_and_check; then log "rolled back; healthy"; exit 0; fi
  die "rolled back, but /api/health is not answering — check: journalctl -u $SERVICE -n 100"
fi

# --- Source -------------------------------------------------------------------------------
[[ -d $REPO ]] || die "$REPO not found (clone the repo there, or use deploy/upload.sh)"
if [[ ${1:-} == --upload ]]; then
  [[ -f $REPO/package.json ]] || die "$REPO is empty — run deploy/upload.sh from your Mac"
  label=upload
else
  branch=${1:-${BRANCH:-main}}
  [[ -d $REPO/.git ]] || die "$REPO is not a git checkout (use --upload for uploaded code)"
  log "fetching $branch"
  git -C "$REPO" fetch --quiet --prune origin
  git -C "$REPO" checkout --quiet --force --detach "origin/$branch"
  label=$(git -C "$REPO" rev-parse --short HEAD)
  log "commit $label: $(git -C "$REPO" log -1 --pretty=%s)"
fi

release="$APP_DIR/releases/$(date -u +%Y%m%d-%H%M%S)-$label"
mkdir -p "$release"
rsync -a --delete --exclude .git --exclude node_modules --exclude .next --exclude '.env*' "$REPO/" "$release/"
cd "$release"

# --- Build --------------------------------------------------------------------------------
log "installing dependencies"
npm ci --include=dev --no-audit --no-fund --loglevel=error

log "checking $ENV_FILE"
ENV_FILE=$ENV_FILE NODE_ENV=production npm run -s env:check

log "building (a few minutes)"
NODE_ENV=production node scripts/with-env.mjs "$ENV_FILE" node_modules/.bin/next build
node scripts/postbuild.mjs

log "running migrations"
ENV_FILE=$ENV_FILE npm run -s migrate

# --- Switch -------------------------------------------------------------------------------
prev=$(readlink -f "$CURRENT" 2>/dev/null || true)
switch_to "$release"
log "restarting $SERVICE"
if restart_and_check; then
  log "live: $(basename "$release")"
else
  log "new release is not healthy — last log lines:"
  sudo journalctl -u "$SERVICE" -n 30 --no-pager || true
  if [[ -n $prev && -d $prev ]]; then
    switch_to "$prev"
    if restart_and_check; then die "rolled back to $(basename "$prev"); the site is up on the old version"; fi
    die "rollback also failed — check: journalctl -u $SERVICE -n 100"
  fi
  die "first release failed to start — check $ENV_FILE and: journalctl -u $SERVICE -n 100"
fi

# --- Keep the last $KEEP releases ------------------------------------------------------------
find "$APP_DIR/releases" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort -r | tail -n +$((KEEP + 1)) |
  while read -r old; do
    [[ "$APP_DIR/releases/$old" == "$(readlink -f "$CURRENT")" ]] || rm -rf "${APP_DIR:?}/releases/$old"
  done
log "done"
