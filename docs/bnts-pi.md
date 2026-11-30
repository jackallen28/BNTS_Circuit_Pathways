# Circuit Pathways inside a classroom system (BNTS Pi)

This page is the contract between Circuit Pathways and a classroom system that looks after many student Pis (the BNTS Pi hub
and its `bnts-plugin-circuitpath`). It answers the hand-off questions R1 to R9. Circuit Pathways still has no teacher controls
inside the app, sends nothing about students anywhere, and has no AI: a classroom system only **installs, configures and feeds
it files**. If you change anything named here (a path, a setting, an exit code), change this page too.

```
Circuit Pathways branch / release with these changes: main (not released yet: bumping VERSION on main publishes the release)
R1 .deb: circuitpathways_<VERSION>_arm64.deb (and _amd64.deb), on every release | settings file: /etc/default/circuitpathways
   keys CP_TOOLS CP_FAMILIES CP_AUTOSTART CP_RUN CP_NAME CP_SHARED CP_DIALOUT
   | postinst does: runs /usr/lib/circuitpathways/install.sh with CP_PACKAGED=yes: system user + service, this Pi's key and ID,
   Pi Link (cprun user, service, pilink), launcher + menu/desktop shortcut + icon, start-up entry, the settings file (if missing),
   system-courses folder, board tools (if CP_TOOLS=yes). No questions, no apt, no pip.
   | Depends: bash, curl, python3, python3-gpiozero, python3-lgpio, passwd, coreutils; Recommends: chromium | chromium-browser, ca-certificates
R2 multi-user: /etc/xdg/autostart/circuitpathways.desktop (every account; removed again if CP_AUTOSTART=no on a re-run)
   | dialout handling: the package adds nobody (CP_DIALOUT=no); CP_DIALOUT=yes adds the home-folder users that exist at install time
R3 known student: ~/.config/circuitpathways/student.json {"first": "Mia", "school": "Eltham High", "class": ""}, read by the launcher
   (/usr/local/bin/circuitpathways) which opens /?pi=ID#who=<base64url JSON> | school vs class: both accepted; class is shown if
   there is one, else school is used as the label
R4 system courses: /var/lib/circuitpathways/system-courses  root:root 0755, files 0644 | reload: none (noticed within ~1-2 s)
   | remove: delete the file | check: circuitpathways course check FILE  (exit 0 usable, 1 not; also fails an id already taken by a built-in)
   student-added courses live in: /var/lib/circuitpathways/courses (per Pi; which ones a student follows is per user, in their browser)
   | Next student deletes them: no when CP_SHARED=yes (the package default); yes when CP_SHARED=no (a one-student Pi)
R5 board tools: circuitpathways tools install -families avr,esp8266 | installed report: circuitpathways tools status -json
   (file: /opt/circuitpathways/installed.json) | restart needed: no (tools install restarts the service itself)
R6 installed version: dpkg-query -W -f='${Version}' circuitpathways  (or: circuitpathways version | circuitpathways -version)
   | latest release asset: circuitpathways_<VERSION>_arm64.deb  (also circuitpathways-pi-<VERSION>.tar.gz, circuitpathways-linux-arm64, SHA256SUMS)
R7 hosts for MakeCode: makecode.microbit.org, cdn.makecode.com (seen loading the first page); optional: dc.services.visualstudio.com,
   w.usabilla.com, www.youtube.com; probably also github.com (extensions such as sonar): NOT checked
   | ports: 127.0.0.1:8080 only (Pi Link connects to it, listens on nothing) | managed policies OK: not tried (see below)
R8 export: not possible: work is in Chromium storage (IndexedDB/localStorage) in the student's home folder
R9 logs: circuitpathways.service, circuitpathways-pi.service | health check: circuitpathways doctor [-json]  (exit 0 healthy, 1 not)
```

## Details

**Install order that works for an image or a running Pi.** Write `/etc/default/circuitpathways` first (for example
`CP_TOOLS=no`, `CP_NAME="BNTS_Pi_5_01"`, `CP_SHARED=yes`), then `apt-get install -y ./circuitpathways_X_arm64.deb`. A file that
already exists is never overwritten, so apt never asks about it. In an image build (no systemd running) the services are only
enabled and start at first boot. `apt remove` keeps the data and settings (and this Pi's ID); `apt purge` deletes them.

**Board tools.** `CP_TOOLS=yes` (the package default) downloads them during install; with `CP_FAMILIES=avr,esp32` only those. The
usual route for a classroom system is `CP_TOOLS=no` at install, then `circuitpathways tools install -families ...` when the teacher picks
families. It adds to what is already installed (so it is safe to run again) and exits `0` on success, `1` on failure. A board whose
family is missing tells the student (and the simulator still works); `/api/info` lists `compile_families`.

**A student the Pi already knows.** The launcher is what reads `student.json`, so it must exist **before** the desktop session starts
(the autostart entry runs the launcher). It reads it as the student, so mode `0600` owned by that student is fine. The text after `#`
is never sent to the program; the page keeps it in that account's Chromium and removes it from the address bar. Only `first`, `school`
and `class` are used (each cut at 60 characters). A bad file is ignored and the student is asked as usual. If `first` changes for the
same account, the new student starts clean (courses and microcontroller are not inherited).

**System courses.** Copy as root: `circuitpathways course check x.json && install -m 0644 -o root -g root x.json /var/lib/circuitpathways/system-courses/`.
Name the file `<course id>.json`. Students see the course in **Add course** (for their microcontroller) marked *From your teacher*; they
can't replace or remove it. Reset never touches these files. Removing a course from every Pi is deleting the file. A course
that is a copy of one of the five built-in ones needs its own `id` (and its projects' and lessons' ids): `course check` says so.

**Student work.** A student's work is in their own Chromium profile, so `userdel --remove` removes it, and the home-folder zip includes
it. A friendlier zip is the student's own **Menu > Save my work to a file**; there is no command-line export because the data is in
the browser's storage, not in files the program can read.

**Network.** Only the micro:bit course uses the internet (a link to MakeCode that the student opens). MakeCode's first page was checked
with a real Chromium; **editing, downloading to a micro:bit and adding extensions were not**, so a school that turns the internet
off for students should test those with its own rules. The cross-origin isolation headers (`Cross-Origin-Opener-Policy`,
`Cross-Origin-Embedder-Policy`) are set by the program on its own responses; Chromium URL policies don't change them, but a proxy
could. Whether Chromium's managed policies (`URLBlocklist: ["*"]` with `localhost` allowed) leave PiPath fully working has **not been tried**.

**Logs and checks.** `journalctl -u circuitpathways -n 40` (no names, no code: method, path, status, time),
`journalctl -u circuitpathways-pi -n 40` or `pilink log` (Pi Link), `pilink status`. `circuitpathways doctor` checks the service, its
version against the program on disk, this Pi's ID, the course list, the data folder, board tools and Pi Link, and prints `✓`, `-`
(worth knowing) or `✗` (needs attention); `-json` gives `{"ok": bool, "checks": [...]}`. `node tools/preflight.mjs` still exists but needs Node.

## Not tried

The package has been installed, upgraded, removed and purged on a Debian-family x86 machine with no systemd running (`tests/pi-server/deb.sh`).
**Not tried:** on a real Raspberry Pi 5 or Raspberry Pi OS (Trixie or Bookworm), under a running systemd, inside pi-gen, with the real
`python3-gpiozero` and `python3-lgpio` dependencies installed through apt, with Chromium managed policies, or with the `bnts-agent`.
The CI job that runs `deb.sh` on a systemd runner has not been seen to pass yet.
