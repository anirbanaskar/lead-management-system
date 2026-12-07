#!/usr/bin/env bash
# Deploy from your Mac without GitHub: copies this project to the Droplet and runs the deploy.
#
#   deploy/upload.sh lms@crm.yourinstitute.in
#
# Needs SSH access as lms (setup-droplet.sh copies root's authorized keys). Secrets (.env*),
# node_modules and build output are never uploaded — the server uses /etc/lms/lms.env.
set -euo pipefail
TARGET=${1:?usage: deploy/upload.sh lms@your-domain}
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

echo "uploading $(basename "$ROOT") → $TARGET:repo/"
rsync -az --delete \
  --exclude .git --exclude node_modules --exclude .next --exclude '.env*' \
  --exclude '*.tsbuildinfo' --exclude .DS_Store \
  ./ "$TARGET:repo/"
ssh -t "$TARGET" './deploy.sh --upload'
