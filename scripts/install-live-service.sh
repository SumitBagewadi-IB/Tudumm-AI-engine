#!/bin/bash
# Install (or remove) the Tudumm live feed as a macOS launchd agent: starts at login, restarts on
# exit, keeps the Mac awake while it runs. Logs: ~/Library/Logs/Tudumm/live.log
#
# NODE_USE_SYSTEM_CA makes Node trust the macOS keychain, which managed Macs with a TLS-inspecting
# proxy need. Certificate checks stay on.
#
# macOS privacy protection (TCC) blocks background services from reading ~/Documents, so the feed
# runs from a copy in ~/Library/Application Support/Tudumm/live. This script refreshes that copy:
# RE-RUN IT AFTER PULLING CODE CHANGES OR EDITING runner/live.env.
#
#   bash scripts/install-live-service.sh              # install / update + (re)start
#   bash scripts/install-live-service.sh --uninstall  # stop + remove (copy, plist; logs are kept)
#   launchctl kickstart -k gui/$(id -u)/in.tudumm.live   # restart now
set -euo pipefail
umask 077
LABEL="in.tudumm.live"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${HOME}/Library/Application Support/Tudumm/live"
PLIST="${HOME}/Library/LaunchAgents/${LABEL}.plist"
# NSE end-of-day files (stock option chains, index P/E, India VIX): weekdays 19:30, again 21:30 in case NSE is late
EOD_LABEL="in.tudumm.nse-eod"
EOD_PLIST="${HOME}/Library/LaunchAgents/${EOD_LABEL}.plist"
DOMAIN="gui/$(id -u)"

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  launchctl bootout "$DOMAIN/$EOD_LABEL" 2>/dev/null || true
  rm -f "$PLIST" "$EOD_PLIST"
  rm -rf "$APP"
  echo "removed $LABEL (logs kept in ~/Library/Logs/Tudumm)"
  exit 0
fi

NODE="$(command -v node || true)"
[[ -n "$NODE" ]] || { echo "node not found on PATH" >&2; exit 1; }
"$NODE" -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || { echo "Node >= 22 required (found $("$NODE" -v))" >&2; exit 1; }
[[ -f "$ROOT/runner/live.env" ]] || { echo "runner/live.env missing (copy runner/live.env.example and fill it in)" >&2; exit 1; }

# bootout returns before the old job is gone, and bootstrap fails with "5: Input/output error" until then
load() { # label plist
  launchctl bootout "$DOMAIN/$1" 2>/dev/null || true
  for _ in $(seq 1 30); do launchctl print "$DOMAIN/$1" >/dev/null 2>&1 || break; sleep 1; done
  for _ in 1 2 3 4 5; do launchctl bootstrap "$DOMAIN" "$2" 2>/dev/null && return 0; sleep 2; done
  echo "could not start $1 (run this script again)" >&2; return 1
}

# --- refresh the runnable copy (code the feed imports + its config); keep its cache ---
mkdir -p "$APP/runner" "$APP/worker" "${HOME}/Library/Logs/Tudumm"
rsync -a --delete --exclude '*.test.ts' "$ROOT/worker/src/" "$APP/worker/src/"
rsync -a --delete --exclude '*.test.ts' "$ROOT/runner/live/" "$APP/runner/live/"
rsync -a --delete "$ROOT/runner/lib/" "$APP/runner/lib/"
rsync -a --delete "$ROOT/runner/jobs/" "$APP/runner/jobs/"
cp -f "$ROOT/runner/ingest.ts" "$ROOT/runner/main.ts" "$ROOT/runner/live.ts" "$ROOT/runner/live-service.sh" "$APP/runner/"
cp -f "$ROOT/runner/live.env" "$APP/runner/live.env"
chmod 600 "$APP/runner/live.env"
chmod 700 "$APP/runner/live-service.sh"
printf '{ "type": "module" }\n' >"$APP/package.json"
git -C "$ROOT" rev-parse --short HEAD >"$APP/VERSION" 2>/dev/null || echo unknown >"$APP/VERSION"

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>${APP}/runner/live-service.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>TUDUMM_NODE</key><string>${NODE}</string>
    <key>NODE_USE_SYSTEM_CA</key><string>1</string>
    <key>PATH</key><string>$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>WorkingDirectory</key><string>${APP}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Standard</string>
  <key>StandardOutPath</key><string>${HOME}/Library/Logs/Tudumm/launchd.out</string>
  <key>StandardErrorPath</key><string>${HOME}/Library/Logs/Tudumm/launchd.err</string>
</dict>
</plist>
EOF
chmod 644 "$PLIST"
plutil -lint "$PLIST" >/dev/null
load "$LABEL" "$PLIST"
launchctl enable "$DOMAIN/$LABEL"
cat >"$EOD_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${EOD_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${NODE}</string><string>--experimental-strip-types</string><string>--disable-warning=ExperimentalWarning</string><string>${APP}/runner/ingest.ts</string><string>nse-eod</string><string>--ingest-url</string><string>${TUDUMM_URL:-https://tudumm.in}</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>NODE_USE_SYSTEM_CA</key><string>1</string></dict>
  <key>WorkingDirectory</key><string>${APP}</string>
  <key>StartCalendarInterval</key>
  <array>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>21</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>21</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>21</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>21</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>19</integer><key>Minute</key><integer>30</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>21</integer><key>Minute</key><integer>30</integer></dict>
  </array>
  <key>StandardOutPath</key><string>${HOME}/Library/Logs/Tudumm/nse-eod.log</string>
  <key>StandardErrorPath</key><string>${HOME}/Library/Logs/Tudumm/nse-eod.log</string>
</dict>
</plist>
EOF
chmod 644 "$EOD_PLIST"
plutil -lint "$EOD_PLIST" >/dev/null
load "$EOD_LABEL" "$EOD_PLIST"
echo "installed $LABEL from $(cat "$APP/VERSION") (node $("$NODE" -v)); log: ~/Library/Logs/Tudumm/live.log"
echo "installed $EOD_LABEL (weekdays 19:30 and 21:30); log: ~/Library/Logs/Tudumm/nse-eod.log; run now: launchctl kickstart gui/$(id -u)/${EOD_LABEL}"
