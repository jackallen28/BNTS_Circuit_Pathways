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
         usr/share/applications/circuitpathways.desktop etc/xdg/autostart/circuitpathways.desktop; do
  [[ -e "$WORK/root/$f" ]] || { echo "the installer didn't make $f" >&2; cat "$WORK/install.log"; exit 1; }
done
grep -q -- "-addr 127.0.0.1:8080" "$WORK/root/etc/systemd/system/circuitpathways.service"
grep -q "^SERVER=http://localhost:8080$" "$WORK/root/etc/circuitpathways-pi.conf"
if grep -qi "school\|teacher" "$WORK/root/etc/systemd/system/circuitpathways.service"; then echo "the service still mentions a school server" >&2; exit 1; fi
echo "installed: the program, its service, Pi Link, the desktop shortcut and the start-up entry"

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
"$BIN" course check content/courses/*.json
echo "courses: ok"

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
