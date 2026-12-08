#!/usr/bin/env python3
"""Drive physical_sim for several mechanisms and report how the lid ends up.

usage: run_sim.py SKETCH_INO [--flat F] [--gaps 0,3,6,9] ...
Each mechanism: lid lies flat (shaft at F, switch pressed because it sits g degrees below trigger).
Boot 1 has empty NVS (just after a full-image flash); boot 2 and 3 reuse the saved values (normal power-ups).
"""
import argparse, json, os, subprocess, sys, tempfile

ap = argparse.ArgumentParser()
ap.add_argument("sketch")
ap.add_argument("--flat", type=float, default=12.0, help="command-degree of the flat resting stop")
ap.add_argument("--gaps", default="0,3,6,9", help="degrees between the flat stop and the switch trigger point")
ap.add_argument("--hyst", type=float, default=1.0)
ap.add_argument("--cycles", type=int, default=3)
ap.add_argument("--keep", action="store_true")
ap.add_argument("--push", type=int, default=None, help="pre-load the saved closing push (new firmware only)")
ap.add_argument("--monte", type=int, default=0, help="instead of the table, try N random mechanisms and report the fault rate")
a = ap.parse_args()

here = os.path.dirname(os.path.abspath(__file__))
work = tempfile.mkdtemp(prefix="sim")
exe = os.path.join(work, "sim")
sketch = os.path.abspath(a.sketch)
subprocess.run(["g++", "-std=c++17", "-O1", "-Wall", "-Wextra", f"-DSKETCH=\"{sketch}\"", "-I", os.path.join(here, "mocks"), "-I", os.path.join(here, "..", "esp32_smart_bin"),
                os.path.join(here, "physical_sim.cpp"), "-o", exe], check=True)

def run(nvs_in, nvs_out, flat, gap, shaft, cycles, label):
    out = subprocess.run([exe, nvs_in, nvs_out, str(flat), str(gap), str(a.hyst), str(shaft), str(cycles), label],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out.strip().splitlines()[-1])

if a.monte:
    import random
    random.seed(7)
    bad = {}
    first = {"fault": 0, "unflat": 0, "n": 0}
    for i in range(a.monte):
        env = dict(os.environ, TAU=str(random.uniform(20, 90)), SLEW=str(random.uniform(250, 600)), DEAD=str(random.uniform(0.3, 1.6)))
        flat = random.uniform(2, 60)
        gap = random.uniform(0, 12)
        hyst = random.uniform(0.3, 3.0)
        nvs = os.path.join(work, f"m{i}")
        open(nvs, "w").close()
        out = subprocess.run([exe, nvs, nvs, str(flat), str(gap), str(hyst), str(flat), "2", "m"], capture_output=True, text=True, env=env, check=True).stdout
        r = json.loads(out.strip().splitlines()[-1])
        first["n"] += 1
        if r["faulted"]:
            first["fault"] += 1
            if os.environ.get("SHOWBAD"): print("  bad: flat=%.1f gap=%.1f hyst=%.2f TAU=%s SLEW=%s DEAD=%s"%(flat,gap,hyst,env.get("TAU"),env.get("SLEW"),env.get("DEAD")), r["home"])
            bad[r["fault"]] = bad.get(r["fault"], 0) + 1
    print(f"{a.monte} random mechanisms (flat stop 2-60, switch gap 0-12 deg, hysteresis 0.3-3, servo lag 20-90 ms, dead band 0.3-1.6 deg)")
    print(f"startup + 2 cycles ended in a fault: {first['fault']} of {first['n']}  ({100*first['fault']/first['n']:.0f}%)")
    for k, v in bad.items():
        print(f"   {v:4d} x {k}")
    sys.exit(0)

print(f"sketch: {a.sketch}\nflat stop at command {a.flat}, switch hysteresis {a.hyst} deg, 30 ms ping blocking, 3 extra cycles each")
print("rest = how far ABOVE fully flat the lid sits when 'closed' (0.0 = flat). lift = how far it rose at power-on before opening.\n")
hdr = f"{'gap':>3} {'boot':<22} {'lift':>5} {'ready':>6}  {'rest after startup':>18}  {'rest per extra cycle':<22} {'hold cmd':<14} {'peak open':>9} fault"
print(hdr)
for gap in [float(x) for x in a.gaps.split(",")]:
    nvs = os.path.join(work, f"nvs-{gap}")
    open(nvs, "w").close()
    if a.push is not None:
        import struct
        open(nvs, "w").write("closePush " + struct.pack("<Ii", 1, a.push).hex() + "\n")
    for n, label in enumerate(["1 first boot, empty NVS", "2 reboot, saved home", "3 reboot, saved home"], 1):
        r = run(nvs, nvs, a.flat, gap, a.flat, a.cycles, label)
        print(f"{gap:>3.0f} {label:<22} {r['liftBeforeOpen']:>5.1f} {r['tReadyMs']/1000:>5.1f}s  {r['startupRestAboveFlat']:>18.1f}  "
              f"{str(r['restAboveFlat']):<22} {str(r['hold']):<14} {r['peakOpenAboveFlat']:>9.1f} {r['fault'] if r['faulted'] else '-'}")
    print()

