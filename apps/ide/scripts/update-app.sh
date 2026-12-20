#!/bin/bash
# Builds the given commit (default: main) in a dedicated worktree and installs
# it to /Applications. Run by scripts/post-merge after merges into main.
# If the app is open, waits for it to quit rather than killing running agents.
set -euo pipefail

REF="${1:-main}"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
APP_DIR="apps/ide"
CACHE_DIR="$HOME/Library/Caches/squadstorm-ide"
BUILD_DIR="$CACHE_DIR/build"
LOG="$HOME/Library/Logs/squadstorm-ide-update.log"
DEST="${APP_DEST:-/Applications/Squadstorm.app}"
LABEL="${UPDATE_LABEL:-dev.squadstorm-ide.update}"

# Hands the work to a one-off launchd job, so that it isn't a child of the app it waits for when it
# is started from a tile, and has none of the caller's environment (git's, in a hook). The job isn't
# in LaunchAgents, so it is gone after a logout. A job that is still waiting is replaced.
if [ -z "${SQUADSTORM_UPDATE_JOB:-}" ]; then
  mkdir -p "$CACHE_DIR" "$(dirname "$LOG")"
  SERVICE="gui/$(id -u)/$LABEL"
  PLIST="$CACHE_DIR/$LABEL.plist"
  if ! PNPM="$(command -v pnpm)" || ! NODE="$(command -v node)"; then
    echo "Squadstorm wasn't updated: pnpm and node must be on the PATH." >&2
    exit 1
  fi
  TOOLS="$(dirname "$PNPM"):$(dirname "$NODE")"

  launchctl bootout "$SERVICE" 2>/dev/null || true
  for _ in {1..300}; do
    launchctl print "$SERVICE" >/dev/null 2>&1 || break
    sleep 0.1
  done

  plutil -create xml1 "$PLIST"
  plutil -insert Label -string "$LABEL" "$PLIST"
  plutil -insert RunAtLoad -bool true "$PLIST"
  plutil -insert StandardOutPath -string "$LOG" "$PLIST"
  plutil -insert StandardErrorPath -string "$LOG" "$PLIST"
  plutil -insert ProgramArguments -array "$PLIST"
  for arg in /bin/bash "$REPO/$APP_DIR/scripts/update-app.sh" "$REF"; do
    plutil -insert ProgramArguments -string "$arg" -append "$PLIST"
  done
  plutil -insert EnvironmentVariables -dictionary "$PLIST"
  plutil -insert EnvironmentVariables.SQUADSTORM_UPDATE_JOB -string 1 "$PLIST"
  plutil -insert EnvironmentVariables.HOME -string "$HOME" "$PLIST"
  plutil -insert EnvironmentVariables.LANG -string en_US.UTF-8 "$PLIST"
  plutil -insert EnvironmentVariables.APP_DEST -string "$DEST" "$PLIST"
  plutil -insert EnvironmentVariables.PATH -string "$TOOLS:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$PLIST"

  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Updating Squadstorm to $REF in the background. Log: $LOG"
  exit 0
fi

notify() {
  osascript -e "display notification \"$1\" with title \"Squadstorm\"" >/dev/null 2>&1 || true
}
trap 'notify "Update failed — see ~/Library/Logs/squadstorm-ide-update.log"' ERR

STAGING="$DEST.new"
OLD="$DEST.old"
# An update that was cut off while it swapped the two left the app here.
if [ ! -e "$DEST" ] && [ -e "$OLD" ]; then mv "$OLD" "$DEST"; fi

SHA="$(git -C "$REPO" rev-parse "$REF")"
echo "[$(date)] Building $REF ($SHA)"

if [ ! -e "$BUILD_DIR/.git" ]; then
  git -C "$REPO" worktree prune
  git -C "$REPO" worktree add --detach "$BUILD_DIR" "$SHA"
else
  git -C "$BUILD_DIR" checkout --detach --force "$SHA"
  git -C "$BUILD_DIR" clean -fdx -e node_modules
fi

cd "$BUILD_DIR"
pnpm install --frozen-lockfile
cd "$APP_DIR"
pnpm exec electron-vite build
pnpm exec electron-builder --mac --dir

BUILT="$(find "$BUILD_DIR/$APP_DIR/dist" -maxdepth 2 -name 'Squadstorm.app' -type d | head -n 1)"
[ -n "$BUILT" ]

# Copied next to the installed app before waiting, so that installing it is only a rename.
rm -rf "$STAGING" "$OLD"
ditto "$BUILT" "$STAGING"

LEGACY_DEST="$(dirname "$DEST")/Squadstorm IDE.app"
# -a: without it pgrep leaves out its own ancestors, which may include the app.
running() { pgrep -af "^$DEST/Contents/MacOS/" >/dev/null || pgrep -af "^$LEGACY_DEST/Contents/MacOS/" >/dev/null; }

if running; then
  notify "Update ready — it will install when you quit Squadstorm."
  echo "App is running; waiting for it to quit."
  while running; do sleep 0.2; done
fi

# A newer update must not stop this one between the two renames.
trap '' TERM
if [ -e "$DEST" ]; then mv "$DEST" "$OLD"; fi
if ! mv "$STAGING" "$DEST"; then
  if [ -e "$OLD" ]; then mv "$OLD" "$DEST"; fi
  false
fi
trap - TERM
# Reopened in that instant, the app may still run from the old copy; the next update removes it.
running || rm -rf "$OLD" "$LEGACY_DEST"

echo "[$(date)] Installed $SHA to $DEST"
notify "Updated to ${SHA:0:7}."
