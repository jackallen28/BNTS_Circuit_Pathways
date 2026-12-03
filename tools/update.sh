#!/usr/bin/env bash
# Circuit Pathways: install or update THIS Raspberry Pi from the project's GitHub releases.
#
#   First time, on a fresh Pi (needs the internet):
#     curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo bash
#   Smart Bin showcase, with only the Arduino tools it needs:
#     curl -fsSL https://raw.githubusercontent.com/jackallen28/BNTS_Circuit_Pathways/main/tools/update.sh | sudo CP_EDITION=smartbin CP_FAMILIES=avr bash
#   After that, to update:      sudo circuitpathways update
#   Check without changing:     circuitpathways update --check
#   A particular version:       sudo circuitpathways update 3.1.0
#
# It downloads the newest release (the .deb if this Pi was installed with apt, else the download bundle), checks its
# SHA-256 against the release's SHA256SUMS, and runs the installer. The Pi's settings (/etc/default/circuitpathways),
# its ID and its students' course files are kept. Settings given in front (CP_EDITION=smartbin ...) apply the first time.
set -euo pipefail

REPO="${CP_REPO:-jackallen28/BNTS_Circuit_Pathways}"
ROOT="${CP_PREFIX:-}"            # only for testing
LOCAL="${CP_UPDATE_DIR:-}"       # only for testing: a folder that stands in for the GitHub release
WANT="latest"
CHECK=no
for a in "$@"; do
  case "$a" in
    --check) CHECK=yes ;;
    --force) FORCE=yes ;;
    -*) printf 'Sorry: I don'"'"'t know the option %s.\n' "$a" >&2; exit 1 ;;
    *) WANT="${a#v}" ;;
  esac
done
FORCE="${FORCE:-no}"

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nSorry: %s\n' "$*" >&2; exit 1; }

if [[ -z "$ROOT" && "$CHECK" == no && "$(id -u)" != 0 ]]; then
  if [[ -f "$0" && "$0" != bash && "$0" != */bash ]]; then exec sudo -E bash "$0" "$@"; fi
  die "run this with sudo."
fi
command -v curl >/dev/null || die "curl isn't installed: sudo apt-get install -y curl"
command -v python3 >/dev/null || die "python3 isn't installed."

case "${CP_MACHINE:-$(uname -m)}" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=amd64 ;;
  *) die "this computer isn't 64-bit. Circuit Pathways needs 64-bit Raspberry Pi OS." ;;
esac

# what is installed now
HAVE=""
if command -v dpkg-query >/dev/null && dpkg-query -W -f='${Status}' circuitpathways 2>/dev/null | grep -q "install ok installed"; then
  VIA=deb; HAVE="$(dpkg-query -W -f='${Version}' circuitpathways)"
else
  VIA=bundle
  for b in /usr/lib/circuitpathways/circuitpathways /usr/local/lib/circuitpathways/circuitpathways; do
    if [[ -x "$ROOT$b" ]]; then HAVE="$("$ROOT$b" version 2>/dev/null | sed -n 's/^circuitpathways \([^ ]*\).*/\1/p')"; break; fi
  done
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# what GitHub (or the test folder) has
if [[ -n "$LOCAL" ]]; then
  TAG="v$(ls "$LOCAL" | sed -n 's/^circuitpathways-pi-\(.*\)\.tar\.gz$/\1/p' | head -1)"
  [[ "$TAG" != v ]] || die "no release in $LOCAL"
  url() { printf '%s/%s' "$LOCAL" "$1"; }
  get() { cp "$1" "$2"; }
else
  API="https://api.github.com/repos/$REPO/releases/$([[ "$WANT" == latest ]] && echo latest || echo "tags/v$WANT")"
  AUTH=(); [[ -n "${GITHUB_TOKEN:-}" ]] && AUTH=(-H "Authorization: Bearer $GITHUB_TOKEN")
  curl -fsSL "${AUTH[@]}" -H "Accept: application/vnd.github+json" "$API" -o "$TMP/release.json" \
    || die "couldn't read $REPO's releases (is this Pi on the internet? is there a release v$WANT?)"
  TAG="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["tag_name"])' "$TMP/release.json")"
  url() { python3 - "$TMP/release.json" "$1" <<'ASSET_PY'
import json, sys
for a in json.load(open(sys.argv[1]))["assets"]:
    if a["name"] == sys.argv[2]:
        print(a["browser_download_url"])
        break
ASSET_PY
  }
  get() { curl -fL --progress-bar "${AUTH[@]}" "$1" -o "$2"; }
fi
NEW="${TAG#v}"

printf 'Installed: %s\nAvailable: %s\n' "${HAVE:-nothing}" "$NEW"
if [[ "$CHECK" == yes ]]; then
  if [[ "$HAVE" == "$NEW" ]]; then echo "Up to date."; else echo "An update is available: sudo circuitpathways update"; fi
  exit 0
fi
if [[ "$HAVE" == "$NEW" && "$FORCE" != yes ]]; then
  echo "Already up to date. (--force installs it again.)"
  exit 0
fi

if [[ "$VIA" == deb ]]; then
  FILE="circuitpathways_${NEW}_${ARCH}.deb"
else
  FILE="circuitpathways-pi-${NEW}.tar.gz"
fi
SRC="$(url "$FILE")"
[[ -n "$SRC" ]] || die "release $TAG has no $FILE."
say "Downloading $FILE"
get "$SRC" "$TMP/$FILE"

# check it against the release's SHA256SUMS (older releases didn't list the download bundle)
SUMS="$(url SHA256SUMS)"
if [[ -n "$SUMS" ]]; then
  get "$SUMS" "$TMP/SHA256SUMS" 2>/dev/null || true
fi
if [[ -s "$TMP/SHA256SUMS" ]] && grep -q " $FILE\$" "$TMP/SHA256SUMS"; then
  (cd "$TMP" && grep " $FILE\$" SHA256SUMS | sha256sum -c --quiet -) || die "$FILE doesn't match the release's checksum. Nothing was installed."
  echo "Checksum ok."
else
  echo "Note: this release doesn't list a checksum for $FILE, so it couldn't be checked."
fi

if [[ "$VIA" == deb ]]; then
  say "Installing $FILE with apt (settings in /etc/default/circuitpathways are kept)"
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$TMP/$FILE"
else
  say "Installing Circuit Pathways $NEW"
  tar -C "$TMP" -xzf "$TMP/$FILE"
  (cd "$TMP/circuitpathways-pi" && bash install.sh)
fi
say "Circuit Pathways is now version $NEW. Check it:  circuitpathways doctor"
