#!/usr/bin/env python3
"""Soak the firmware: many mechanisms x many power cycles, with random abuse (see stress_sim.cpp).

usage: stress.py SKETCH_INO [--mechanisms 40] [--boots 30] [--seed 1] [--tuned]
--tuned : set each mechanism's saved closing push to just cover its switch gap (what you'd end up with after tuning)
"""
import argparse, json, os, random, subprocess, sys, tempfile, struct

ap = argparse.ArgumentParser()
ap.add_argument("sketch")
ap.add_argument("--mechanisms", type=int, default=40)
ap.add_argument("--boots", type=int, default=30)
ap.add_argument("--seed", type=int, default=1)
ap.add_argument("--tuned", action="store_true")
a = ap.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
work = tempfile.mkdtemp(prefix="stress")
exe = os.path.join(work, "stress")
subprocess.run(["g++", "-std=c++17", "-O2", "-Wall", "-Wextra", f'-DSKETCH="{os.path.abspath(a.sketch)}"', "-I", os.path.join(here, "mocks"),
                "-I", os.path.join(here, "..", "esp32_smart_bin"), os.path.join(here, "stress_sim.cpp"), "-o", exe], check=True)
rng = random.Random(a.seed)
tot = dict(boots=0, sim_s=0.0, closes=0, opens=0, faults=0, viol=0, hand=0, push=0, mech_with_fault=0, mech_with_viol=0)
worst_rest = -99; slow_boot = 0; cmd_lo = 1000; cmd_hi = -1000; home_drift = 0
fault_kinds = {}; viol_kinds = {}
for m in range(a.mechanisms):
    flat = rng.uniform(-3, 60); gap = rng.uniform(1, 12); hyst = rng.uniform(0.3, 3.0)
    env = dict(os.environ, TAU=str(rng.uniform(20, 90)), SLEW=str(rng.uniform(250, 600)), DEAD=str(rng.uniform(0.3, 1.6)), NOISE="1")
    if m % 2: env["SENSORS"] = "1"
    nvs = os.path.join(work, f"n{m}")
    open(nvs, "w").close()
    if a.tuned:
        open(nvs, "w").write("closePush " + struct.pack("<Ii", 1, min(15, int(gap) + 1)).hex() + "\n")
    shaft = max(flat, flat)
    mf = mv = 0; homes = []
    for b in range(a.boots):
        run_ms = rng.choice([2000, 5000, 9000, 14000, 20000, 35000, 60000, 90000])   # many cut mid-motion
        out = subprocess.run([exe, nvs, nvs, str(flat), str(gap), str(hyst), str(shaft), str(run_ms), str(rng.randrange(1, 10**9))],
                             capture_output=True, text=True, env=env, check=True).stdout
        r = json.loads(out.strip().splitlines()[-1])
        tot["boots"] += 1; tot["sim_s"] += run_ms / 1000
        for k, kk in (("closes", "closes"), ("opens", "opens"), ("faults", "faults"), ("handWaves", "hand"), ("pushChanges", "push")):
            tot[kk] += r[k]
        if r["faults"]: mf += 1; fault_kinds[r["fault"]] = fault_kinds.get(r["fault"], 0) + 1
        if r["nViolations"]:
            mv += 1; tot["viol"] += r["nViolations"]
            for v in r["violations"].split("|"): viol_kinds[v.split(" @")[0][:70]] = viol_kinds.get(v.split(" @")[0][:70], 0) + 1
        if r["restMax"] > -99: worst_rest = max(worst_rest, r["restMax"] - 0)
        if r["bootToFirstOpenMs"] > 8000 and run_ms >= 14000: slow_boot += 1
        cmd_lo = min(cmd_lo, r["cmdMin"]); cmd_hi = max(cmd_hi, r["cmdMax"])
        if r["homeMax"] > -1000: homes += [r["homeMin"], r["homeMax"]]
        # power cut: shaft stays, or the lid sags flat under its own weight
        shaft = flat if rng.random() < 0.5 else r["finalShaft"]
    if homes: home_drift = max(home_drift, max(homes) - min(homes))
    tot["mech_with_fault"] += bool(mf); tot["mech_with_viol"] += bool(mv)
print(f"sketch: {a.sketch}{'  (push tuned per mechanism)' if a.tuned else ''}")
print(f"{a.mechanisms} mechanisms x {a.boots} power cycles = {tot['boots']} boots, {tot['sim_s']/3600:.1f} h simulated")
print(f"  {tot['opens']} Open requests (with bursts), {tot['hand']} hand waves, {tot['push']} push changes, switch glitches + flash-write failures throughout")
print(f"  {tot['closes']} complete closes")
print(f"  safety violations : {tot['viol']}  (mechanisms affected: {tot['mech_with_viol']})")
for k, v in viol_kinds.items(): print(f"      {v:4d} x {k}")
print(f"  motor-stopped faults: {tot['faults']} in {tot['mech_with_fault']} mechanisms")
for k, v in fault_kinds.items(): print(f"      {v:4d} x {k}")
print(f"  servo command range used: {cmd_lo} .. {cmd_hi}   (allowed -4 .. 189)")
print(f"  saved HOME spread within a mechanism (max-min over all boots): {home_drift} deg")
print(f"  boots that took >8 s to reach the first opening: {slow_boot}")
print(f"  worst 'lid above flat when closed': {worst_rest:.1f} deg")
