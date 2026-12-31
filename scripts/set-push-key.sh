#!/usr/bin/env bash
# Makes the key that signs phone notifications and stores it as a Worker secret. The key is never printed or saved here.
# Run once: a new key makes every phone subscribed with the old one stop getting notifications.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
if [ "${1:-}" != "--replace" ] && node_modules/.bin/wrangler secret list 2>/dev/null | grep -q VAPID_PRIVATE_KEY; then
  echo "The key is already set. Nothing changed."; exit 0
fi
node -e 'crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign"]).then(k=>crypto.subtle.exportKey("jwk",k.privateKey)).then(({x,y,d})=>process.stdout.write(JSON.stringify({x,y,d})))' \
  | node_modules/.bin/wrangler secret put VAPID_PRIVATE_KEY
