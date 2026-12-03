#!/usr/bin/env bash
# The Debian package, for real, on THIS computer (it installs and removes the package, so run it on a test machine or a
# CI runner, not a computer you care about): build it, apt/dpkg-install it with the settings a classroom system writes
# first, check what it made, upgrade over itself, then remove and purge it.
#
#   bash tests/pi-server/deb.sh        (needs root or sudo, dpkg and Go; no systemd or internet needed)
set -euo pipefail
cd "$(dirname "$0")/../.."
SUDO=""; [[ "$(id -u)" == 0 ]] || SUDO="sudo"
case "$(uname -m)" in x86_64) ARCH=amd64 ;; *) ARCH=arm64 ;; esac
VERSION="$(tr -d '[:space:]' < VERSION)"
DEB="dist/circuitpathways_${VERSION}_${ARCH}.deb"
step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

step "build $DEB"
ARCHES="$ARCH" bash tools/build-deb.sh
dpkg-deb -I "$DEB" | grep -q "^ Version: $VERSION$"
dpkg-deb -I "$DEB" | grep -q "Depends: .*python3-gpiozero.*python3-lgpio"

cleanup() { $SUDO dpkg -P circuitpathways >/dev/null 2>&1 || true; $SUDO rm -f /etc/default/circuitpathways; }
trap cleanup EXIT
cleanup

step "install it, as a classroom system would (its settings written first, nothing asked)"
$SUDO mkdir -p /etc/default
printf 'CP_TOOLS=no\nCP_NAME="BNTS Pi 5 01"\nCP_SHARED=yes\n' | $SUDO tee /etc/default/circuitpathways >/dev/null
# --force-depends: a test machine may not have the Raspberry Pi libraries (a Pi does: they are the package's Depends)
$SUDO env DEBIAN_FRONTEND=noninteractive dpkg -i --force-depends "$DEB" > /tmp/cp-deb.log 2>&1 </dev/null || { cat /tmp/cp-deb.log; fail "dpkg -i"; }
for f in /usr/lib/circuitpathways/circuitpathways /etc/systemd/system/circuitpathways.service /etc/systemd/system/circuitpathways-pi.service \
         /etc/xdg/autostart/circuitpathways.desktop /usr/local/bin/circuitpathways /usr/local/bin/pilink /var/lib/circuitpathways/this-pi-id \
         /var/lib/circuitpathways/system-courses /usr/share/circuitpathways/examples/courses/smart-bin-microbit.json; do
  [[ -e "$f" ]] || fail "the package didn't make $f"
done
grep -q '^CP_SHARED=yes' /etc/default/circuitpathways || fail "the classroom system's settings were overwritten"
grep -q 'EnvironmentFile=-/etc/default/circuitpathways' /etc/systemd/system/circuitpathways.service
[[ "$(stat -c '%U:%a' /var/lib/circuitpathways/system-courses)" == "root:755" ]] || fail "system-courses should be root's, readable by the program"
id circuitpathways >/dev/null
[[ "$(circuitpathways version)" == "circuitpathways $VERSION"* ]] || fail "circuitpathways version: $(circuitpathways version)"
# the same name opens the program for commands (the launcher passes them on)
circuitpathways tools status | grep -q "No board tools"
ID="$($SUDO cat /var/lib/circuitpathways/this-pi-id)"

step "upgrade over itself: the Pi keeps its identity, its settings and its system courses"
echo '{}' | $SUDO tee /var/lib/circuitpathways/system-courses/keep.json >/dev/null
$SUDO env DEBIAN_FRONTEND=noninteractive dpkg -i --force-depends "$DEB" > /tmp/cp-deb.log 2>&1 </dev/null || { cat /tmp/cp-deb.log; fail "upgrade"; }
[[ "$($SUDO cat /var/lib/circuitpathways/this-pi-id)" == "$ID" ]] || fail "the Pi's ID changed on upgrade"
[[ -e /var/lib/circuitpathways/system-courses/keep.json ]] || fail "an upgrade removed a system course"
grep -q '^CP_NAME="BNTS Pi 5 01"' /etc/default/circuitpathways || fail "an upgrade changed the settings"

step "remove keeps the data and settings; purge deletes them"
$SUDO dpkg -r circuitpathways >/dev/null 2>&1
[[ ! -e /usr/lib/circuitpathways ]] && [[ ! -e /usr/local/bin/circuitpathways ]] && [[ ! -e /etc/systemd/system/circuitpathways.service ]] || fail "remove left the program behind"
[[ -e /var/lib/circuitpathways/this-pi-id && -e /etc/default/circuitpathways ]] || fail "remove deleted the Pi's data or settings"
$SUDO dpkg -P circuitpathways >/dev/null 2>&1
[[ ! -e /var/lib/circuitpathways && ! -e /etc/default/circuitpathways ]] || fail "purge left data behind"
echo; echo "All good: the package installs, upgrades, removes and purges."
