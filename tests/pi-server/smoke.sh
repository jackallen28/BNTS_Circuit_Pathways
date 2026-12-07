#!/usr/bin/env bash
# One student Pi, for real, on this computer (no root, no systemd, no Pi needed):
#   1. the installer runs into a test folder and makes everything a Pi needs
#   2. the installed program starts, and knows this Pi's own Pi Link ID
#   3. the courses that come with it are there; a teacher's course file can be added, opened and removed; Reset works
#   4. Pi Link (the real Pi app, pretend pins) connects, and the preflight passes
#
#   bash tests/pi-server/smoke.sh [path/to/circuitpathways]      (builds one if not given)
set -euo pipefail
cd "$(dirname "$0")/../.."
WORK="$(mktemp -d)"
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$WORK"; }
trap cleanup EXIT
BIN="${1:-}"
if [[ -z "$BIN" ]]; then BIN="$WORK/circuitpathways"; go build -o "$BIN" ./cmd/circuitpathways; fi
PORT=18390
step() { printf '\n== %s\n' "$*"; }
wait_for() { for _ in $(seq 1 60); do curl -fsS "$@" >/dev/null 2>&1 && return 0; sleep 0.5; done; echo "timed out waiting for $*" >&2; return 1; }
api() { # method path [json body]
  curl -fsS -X "$1" -H 'X-Circuit-Pathways: 1' -H 'Content-Type: application/json' "http://localhost:$PORT$2" ${3:+--data-binary "$3"}
}

step "1. install this Pi"
mkdir -p "$WORK/pkg" "$WORK/root"
case "$(uname -m)" in x86_64) M=x86_64; ARCH=amd64 ;; *) M=aarch64; ARCH=arm64 ;; esac
cp "$BIN" "$WORK/pkg/circuitpathways-linux-$ARCH"
cp tools/install.sh "$WORK/pkg/install.sh"
CP_PREFIX="$WORK/root" CP_MACHINE="$M" CP_TOOLS=no CP_NAME="Smoke Pi" bash "$WORK/pkg/install.sh" > "$WORK/install.log" 2>&1 || { cat "$WORK/install.log"; exit 1; }
for f in usr/local/lib/circuitpathways/circuitpathways etc/systemd/system/circuitpathways.service var/lib/circuitpathways/this-pi-id \
         etc/circuitpathways-pi.conf opt/circuitpathways-pi/circuitpathways_pi.py usr/local/bin/circuitpathways usr/local/bin/pilink \
         usr/share/applications/circuitpathways.desktop etc/xdg/autostart/circuitpathways.desktop \
         etc/default/circuitpathways var/lib/circuitpathways/system-courses; do
  [[ -e "$WORK/root/$f" ]] || { echo "the installer didn't make $f" >&2; cat "$WORK/install.log"; exit 1; }
done
grep -q -- "-addr 127.0.0.1:8080" "$WORK/root/etc/systemd/system/circuitpathways.service"
grep -q "^SERVER=http://localhost:8080$" "$WORK/root/etc/circuitpathways-pi.conf"
if grep -qi "school\|teacher" "$WORK/root/etc/systemd/system/circuitpathways.service"; then echo "the service still mentions a school server" >&2; exit 1; fi
grep -q "^CP_SHARED=no" "$WORK/root/etc/default/circuitpathways"   # one student's own Pi: Reset may delete added course files
echo "installed: the program, its service, Pi Link, the desktop shortcut, the settings file and the start-up entry"

step "2. it starts and knows this Pi's own ID"
DATA="$WORK/root/var/lib/circuitpathways"
"$WORK/root/usr/local/lib/circuitpathways/circuitpathways" -addr "127.0.0.1:$PORT" -data "$DATA" -tools "$WORK/no-tools" > "$WORK/pi.log" 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$PORT/healthz"
ID="$(cat "$DATA/this-pi-id")"
curl -fsS "http://localhost:$PORT/api/info" | grep -q "\"pi_id\":\"$ID\""
curl -fsS "http://localhost:$PORT/" | grep -q "Circuit Pathways"
echo "this Pi is $ID"

step "3. courses: built in, added, opened, removed; Reset"
N="$(api GET /api/courses | python3 -c 'import json,sys; c=json.load(sys.stdin)["courses"]; print(sum(1 for x in c if x["source"]=="built-in"))')"
[[ "$N" -ge 5 ]] || { echo "only $N built-in courses" >&2; exit 1; }
python3 - "$WORK/mine.json" <<'PY'
import json, sys, glob
c = json.load(open(sorted(glob.glob("content/courses/*.json"))[0]))
c["id"] = "my-own-course"; c["title"] = "My own course"
for k, it in c["items"].items():
    if "project" in it: it["project"]["id"] = "my-own-course-" + k
    if "lesson" in it: it["lesson"]["id"] = "my_own_course_" + k
json.dump(c, open(sys.argv[1], "w"))
PY
api POST /api/courses "@$WORK/mine.json" | grep -q '"my-own-course"'
api GET /api/courses/my-own-course | grep -q '"My own course"'
[[ -f "$DATA/courses/my-own-course.json" ]] || { echo "the added course isn't kept on the Pi" >&2; exit 1; }
echo '{"format":"nope"}' > "$WORK/bad.json"
if api POST /api/courses "@$WORK/bad.json" >/dev/null 2>&1; then echo "a bad course was accepted" >&2; exit 1; fi
api POST /api/reset '{"added_courses":true}' | grep -q '"removed_courses":1'
[[ ! -e "$DATA/courses/my-own-course.json" ]] || { echo "Reset left the added course" >&2; exit 1; }
api GET /api/courses | grep -q '"built-in"'
# a classroom system copies course files into the system folder; they show up with no restart, and Reset leaves them
cp "$WORK/mine.json" "$DATA/system-courses/my-own-course.json"
sleep 1.5
api GET /api/courses | python3 -c 'import json,sys; c={x["id"]:x["source"] for x in json.load(sys.stdin)["courses"]}; assert c.get("my-own-course")=="system", c'
api POST /api/reset '{"added_courses":true}' >/dev/null
[[ -e "$DATA/system-courses/my-own-course.json" ]] || { echo "Reset removed a system course" >&2; exit 1; }
rm "$DATA/system-courses/my-own-course.json"
sleep 1.5
api GET /api/courses | python3 -c 'import json,sys; c=[x["id"] for x in json.load(sys.stdin)["courses"]]; assert "my-own-course" not in c, c'
# the check a classroom system runs before copying: exit 0 for a usable file, 1 for a bad one or a taken id
"$BIN" course check "$WORK/mine.json"
if "$BIN" course check content/courses/smart-bin-microbit.json >/dev/null 2>&1; then echo "a copy of a built-in course passed the check" >&2; exit 1; fi
if "$BIN" course check "$WORK/bad.json" >/dev/null 2>&1; then echo "a bad course passed the check" >&2; exit 1; fi
echo "courses: ok"

step "3b. version, health check, and a student the Pi already knows"
"$BIN" version | grep -q "^circuitpathways "
"$BIN" doctor -server "http://localhost:$PORT" -data "$DATA" -tools "$WORK/no-tools" | tee "$WORK/doctor.txt"
grep -q "✓ service" "$WORK/doctor.txt"
mkdir -p "$WORK/etc" "$WORK/fakebin" "$WORK/home/.config/circuitpathways"
cp "$WORK/root/etc/circuitpathways-pi.id" "$WORK/etc/"
echo "http://localhost:$PORT" > "$WORK/etc/circuitpathways-pi.site"
# (a pretend browser under every name the launcher tries: a real runner may have a real chromium-browser or google-chrome)
for b in chromium-browser chromium google-chrome; do
  printf '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\n' > "$WORK/fakebin/$b"; chmod +x "$WORK/fakebin/$b"
done
echo '{"first":"Mia","school":"Eltham High","class":""}' > "$WORK/home/.config/circuitpathways/student.json"
OPENED="$(XDG_CONFIG_HOME= HOME="$WORK/home" CP_ETC="$WORK/etc" PATH="$WORK/fakebin:$PATH" "$WORK/root/usr/local/bin/circuitpathways" home)"
grep -q -- "--app=http://localhost:$PORT/?pi=.*#who=" <<<"$OPENED" || { echo "the launcher didn't pass the student on: $OPENED" >&2; exit 1; }
rm "$WORK/home/.config/circuitpathways/student.json"
OPENED="$(XDG_CONFIG_HOME= HOME="$WORK/home" CP_ETC="$WORK/etc" PATH="$WORK/fakebin:$PATH" "$WORK/root/usr/local/bin/circuitpathways" home)"
if grep -q "#who=" <<<"$OPENED"; then echo "the launcher invented a student" >&2; exit 1; fi
# other words go to the program itself, so "circuitpathways course check" works on a Pi (the launcher has the same name)
XDG_CONFIG_HOME= HOME="$WORK/home" CP_ETC="$WORK/etc" CP_APP="$WORK/root/usr/local/lib/circuitpathways/circuitpathways" "$WORK/root/usr/local/bin/circuitpathways" version | grep -q "^circuitpathways "
echo "ok"

step "3c. the Smart Bin beta: a locked-down edition, opened full screen"
mkdir -p "$WORK/pkg2" "$WORK/root2"
cp "$WORK/pkg/circuitpathways-linux-$ARCH" "$WORK/pkg/install.sh" "$WORK/pkg2/"
CP_PREFIX="$WORK/root2" CP_MACHINE="$M" CP_TOOLS=no CP_EDITION=smartbin CP_NAME="Bin Pi" bash "$WORK/pkg2/install.sh" > "$WORK/install2.log" 2>&1 || { cat "$WORK/install2.log"; exit 1; }
grep -q "^CP_EDITION=smartbin" "$WORK/root2/etc/default/circuitpathways"
grep -q "Environment=CP_EDITION=smartbin" "$WORK/root2/etc/systemd/system/circuitpathways.service"
grep -q "^Name=Smart Bin showcase" "$WORK/root2/usr/share/applications/circuitpathways.desktop"
[[ ! -e "$WORK/root2/etc/xdg/autostart/circuitpathways.desktop" ]] || { echo "the Smart Bin beta would open by itself at login" >&2; exit 1; }
grep -q "^CP_AUTOSTART=no" "$WORK/root2/etc/default/circuitpathways"
[[ "$(cat "$WORK/root2/etc/circuitpathways-pi.edition")" == smartbin ]]
"$WORK/root2/usr/local/lib/circuitpathways/circuitpathways" -addr "127.0.0.1:$((PORT + 1))" -data "$WORK/root2/var/lib/circuitpathways" -tools "$WORK/no-tools" -edition smartbin > "$WORK/bin.log" 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$((PORT + 1))/healthz"
curl -fsS "http://localhost:$((PORT + 1))/api/info" | grep -q '"smartbin":true'
IDS="$(curl -fsS "http://localhost:$((PORT + 1))/api/courses" | python3 -c 'import json,sys; print(",".join(sorted(c["id"] for c in json.load(sys.stdin)["courses"])))')"
[[ "$IDS" == "smartbin-arduino,smartbin-esp,smartbin-pi" ]] || { echo "the Smart Bin beta lists: $IDS" >&2; exit 1; }
[[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://localhost:$((PORT + 1))/")" == "302 http://localhost:$((PORT + 1))/smartbin/" ]]
mkdir -p "$WORK/etc2" "$WORK/home2/.config/circuitpathways"
cp "$WORK/root2/etc/circuitpathways-pi.id" "$WORK/root2/etc/circuitpathways-pi.edition" "$WORK/etc2/"
echo "http://localhost:$((PORT + 1))" > "$WORK/etc2/circuitpathways-pi.site"
echo '{"first":"Mia","class":"9B"}' > "$WORK/home2/.config/circuitpathways/student.json"
OPENED="$(XDG_CONFIG_HOME= HOME="$WORK/home2" CP_ETC="$WORK/etc2" PATH="$WORK/fakebin:$PATH" "$WORK/root2/usr/local/bin/circuitpathways" home)"
grep -q -- "^--kiosk$" <<<"$OPENED" || { echo "the Smart Bin beta didn't open full screen: $OPENED" >&2; exit 1; }
grep -q -- "--app=http://localhost:$((PORT + 1))/smartbin/" <<<"$OPENED" || { echo "the Smart Bin beta opened the wrong page: $OPENED" >&2; exit 1; }
if grep -q "#who=" <<<"$OPENED"; then echo "the Smart Bin beta passed a student on: it asks for no name" >&2; exit 1; fi
echo "ok"

step "3c2. the Light Monitor showcase: its own edition, full screen, and no kit plugged in (a real program, no pretend hardware)"
mkdir -p "$WORK/pkg4" "$WORK/root4"
cp "$WORK/pkg/circuitpathways-linux-$ARCH" "$WORK/pkg/install.sh" "$WORK/pkg4/"
CP_PREFIX="$WORK/root4" CP_MACHINE="$M" CP_TOOLS=no CP_EDITION=pilight CP_NAME="Light Pi" bash "$WORK/pkg4/install.sh" > "$WORK/install4.log" 2>&1 || { cat "$WORK/install4.log"; exit 1; }
grep -q "^CP_EDITION=pilight" "$WORK/root4/etc/default/circuitpathways"
grep -q "Environment=CP_EDITION=pilight" "$WORK/root4/etc/systemd/system/circuitpathways.service"
grep -q "^SupplementaryGroups=i2c" "$WORK/root4/etc/systemd/system/circuitpathways.service" || { echo "the Light Monitor can't use the I2C bus: no i2c group" >&2; exit 1; }
grep -q "^Name=Light Monitor showcase" "$WORK/root4/usr/share/applications/circuitpathways.desktop"
[[ ! -e "$WORK/root4/etc/xdg/autostart/circuitpathways.desktop" ]] || { echo "the Light Monitor would open by itself at login" >&2; exit 1; }
[[ "$(cat "$WORK/root4/etc/circuitpathways-pi.edition")" == pilight ]]
"$WORK/root4/usr/local/lib/circuitpathways/circuitpathways" -addr "127.0.0.1:$((PORT + 4))" -data "$WORK/root4/var/lib/circuitpathways" -tools "$WORK/no-tools" -edition pilight > "$WORK/light.log" 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$((PORT + 4))/healthz"
curl -fsS "http://localhost:$((PORT + 4))/api/info" | grep -q '"pilight":true'
[[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "http://localhost:$((PORT + 4))/")" == "302 http://localhost:$((PORT + 4))/pilight/" ]]
curl -fsS "http://localhost:$((PORT + 4))/pilight/" | grep -q "Light Monitor showcase"
curl -fsS "http://localhost:$((PORT + 4))/pilight/copy.json" | grep -q "home.title"
# nothing is plugged in here (no I2C bus in the test): it says so in plain words and doesn't fall over
STATUS=""
for _ in $(seq 1 20); do
  STATUS="$(curl -fsS "http://localhost:$((PORT + 4))/api/pilight/status")"
  grep -q '"problem"' <<<"$STATUS" && break
  sleep 0.3
done
grep -q '"ready":false' <<<"$STATUS" || { echo "the Light Monitor says it is ready with no kit: $STATUS" >&2; exit 1; }
grep -q '"problem"' <<<"$STATUS" || { echo "the Light Monitor didn't say what is wrong: $STATUS" >&2; exit 1; }
mkdir -p "$WORK/etc4"
cp "$WORK/root4/etc/circuitpathways-pi.id" "$WORK/root4/etc/circuitpathways-pi.edition" "$WORK/etc4/"
echo "http://localhost:$((PORT + 4))" > "$WORK/etc4/circuitpathways-pi.site"
OPENED="$(XDG_CONFIG_HOME= HOME="$WORK/home2" CP_ETC="$WORK/etc4" PATH="$WORK/fakebin:$PATH" "$WORK/root4/usr/local/bin/circuitpathways" home)"
grep -q -- "^--kiosk$" <<<"$OPENED" || { echo "the Light Monitor didn't open full screen: $OPENED" >&2; exit 1; }
grep -q -- "--app=http://localhost:$((PORT + 4))/pilight/" <<<"$OPENED" || { echo "the Light Monitor opened the wrong page: $OPENED" >&2; exit 1; }
if grep -q "#who=" <<<"$OPENED"; then echo "the Light Monitor passed a student on: it asks for no name" >&2; exit 1; fi
echo "ok"

step "3d. install and update from a GitHub release (a folder stands in for GitHub)"
mkdir -p "$WORK/rel/circuitpathways-pi" "$WORK/root3"
cp "$WORK/pkg/circuitpathways-linux-$ARCH" "$WORK/rel/circuitpathways-pi/"
cp tools/install.sh tools/update.sh "$WORK/rel/circuitpathways-pi/"
tar -C "$WORK/rel" -czf "$WORK/rel/circuitpathways-pi-9.9.9.tar.gz" circuitpathways-pi
(cd "$WORK/rel" && sha256sum circuitpathways-pi-9.9.9.tar.gz > SHA256SUMS)
UPD=(env CP_PREFIX="$WORK/root3" CP_UPDATE_DIR="$WORK/rel" CP_MACHINE="$M" CP_TOOLS=no CP_EDITION=smartbin bash tools/update.sh)
"${UPD[@]}" --check | grep -q "Available: 9.9.9"
"${UPD[@]}" > "$WORK/update.log" 2>&1 || { cat "$WORK/update.log"; exit 1; }
grep -q "Checksum ok" "$WORK/update.log"
[[ -x "$WORK/root3/usr/local/lib/circuitpathways/update.sh" ]] || { echo "the update script wasn't installed on the Pi" >&2; exit 1; }
grep -q "^CP_EDITION=smartbin" "$WORK/root3/etc/default/circuitpathways"
# a damaged download is refused
echo "0000000000000000000000000000000000000000000000000000000000000000  circuitpathways-pi-9.9.9.tar.gz" > "$WORK/rel/SHA256SUMS"
if "${UPD[@]}" --force > "$WORK/update2.log" 2>&1; then echo "a download with the wrong checksum was installed" >&2; exit 1; fi
grep -q "doesn't match" "$WORK/update2.log"
echo "ok"

step "4. Pi Link connects (real Pi app, pretend pins), then the preflight"
KEY="$(sed -n 's/^KEY=//p' "$WORK/root/etc/circuitpathways-pi.conf")"
RUNAS=(); [[ "$(id -u)" == 0 ]] && RUNAS=(--run-user nobody)
python3 -u "$WORK/root/opt/circuitpathways-pi/circuitpathways_pi.py" --mock --key "$KEY" --server "http://localhost:$PORT" --run-dir "$WORK/run" "${RUNAS[@]}" > "$WORK/piapp.log" 2>&1 &
PIDS+=($!)
sleep 3
node tools/preflight.mjs "http://localhost:$PORT" --no-compile | tee "$WORK/pre.txt" || true
if grep "✗" "$WORK/pre.txt" | grep -q .; then echo "the preflight found problems" >&2; exit 1; fi
grep -q "Pi Link is connected" "$WORK/pre.txt"
printf '\nAll good: this Pi installs, starts, keeps courses, and links to its own pins.\n'
