# CircuitPath on a Raspberry Pi

CircuitPath also runs on **Raspberry Pi OS 64-bit** (Pi 4 and Pi 5), packaged as
`circuitpath_<version>_arm64.deb` on every release. It opens in Chromium as an app window.

On **BNTS classroom Pis** (the `BNTS-Pi` images in the `jackallen` repository) nothing needs
doing: the Pis download, install and update CircuitPath by themselves, the teacher Pi's
dashboard chooses which board tools are installed, and each student opens straight into their
own profile (the Pi's welcome screen has already asked their name and school).

On any other Pi:

```
sudo apt install ./circuitpath_0.4.0_arm64.deb
sudo circuitpath-tools avr          # board tools for Upload: avr, esp8266, esp32 (or all: no argument)
circuitpath                         # or Menu > Education > CircuitPath
```

## How it differs from Windows and macOS

| | |
|---|---|
| Saved work | per Linux user, in `~/.config/CircuitPath` (each student account has its own) |
| Port | `40000 + (user id % 20000)`, so two accounts never share a CircuitPath |
| Board tools | not built in (they're large): `circuitpath-tools` installs them once in `/opt/circuitpath/arduino` for every user; each user compiles into their own cache (`~/.cache/circuitpath-build`) |
| Settings for everyone | `/etc/default/circuitpath`: `CIRCUITPATH_SCHOOL`, `CIRCUITPATH_TOOLS` |
| Knowing who's using it | `~/.config/circuitpath/student` (first name, then school, one per line): CircuitPath opens straight into that profile, making it if needed (`-student`) |

New command-line options (all systems): `-student <first name>` opens straight into that
profile (with `-school`), using a one-time login link; `-families avr,esp8266` limits
`-install-arduino` / `-setup-arduino` to those board families.

Build it yourself: `tools/linuxdeb/build.sh <version> arm64` (needs Go and dpkg-deb).
