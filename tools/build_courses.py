#!/usr/bin/env python3
"""Turns the course sources teachers edit (content/courses-src/*.toml) into the course files a Pi loads
(content/courses/*.json). Run it after editing a course:

    python3 tools/build_courses.py          # write the JSON
    python3 tools/build_courses.py --check  # fail if the JSON is out of date (CI)

A course source is the course (title, level, kit...), its stages ([[section]]) and tasks ([[item]]). A task is a
guide (steps to follow), an ArduinoPath project (wiring, code and checks) or a PiPath lesson. To save typing:

  * {{snip:name}} in any text is replaced by [snippets] name from content/courses-src/_library.toml (or the course).
  * A project says  modules = ["servo", "sonar"]  and gets its breadboard circuit and Wiring Wizard steps from the
    library's [modules.*] (parts, wires and a sentence for each), numbered in that order.
  * A guide task can say  guide_ref = "pack_up"  to use a guide from the library's [guides.*].
  * In a step's sim_events, "release" means null (letting go of a pretend button).
  * A project step with  fill = ["90", "30"]  gets its model answer (demo) by putting those in the ___ blanks of its
    starter, in order.
  * A project's id, and a lesson's id, are made from the course id and the task id.
Everything else is the same as ArduinoPath's projects (content/arduinopath/schema) and PiPath's lessons.
"""
import copy
import json
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "content" / "courses-src"
OUT = ROOT / "content" / "courses"

RAILS = ("Unplug the USB cable before you change any wires. Plug it back in when you're done. Start with the power rails: "
         "a black wire from GND on your board to the blue (−) rail at the bottom of the breadboard, and a red wire from "
         "{{VCC}} to the red (+) rail. ")


def release_to_null(v):
    """TOML has no null: a sensor value "release" lets go of a pretend button or pin (JSON null)."""
    if v == "release":
        return None
    if isinstance(v, list):
        return [release_to_null(x) for x in v]
    if isinstance(v, dict):
        return {k: release_to_null(x) for k, x in v.items()}
    return v


def load(path):
    with open(path, "rb") as f:
        return tomllib.load(f)


class Builder:
    def __init__(self, lib, course):
        self.lib = lib
        self.course = course
        self.snips = {**lib.get("snippets", {}), **course.get("snippets", {})}
        self.cid = course["id"]

    # ---- {{snip:name}}
    def expand(self, v):
        if isinstance(v, str):
            for _ in range(3):
                v2 = re.sub(r"\{\{snip:([a-z0-9_]+)\}\}", lambda m: self.snip(m.group(1)), v)
                if v2 == v:
                    break
                v = v2
            return v
        if isinstance(v, list):
            return [self.expand(x) for x in v]
        if isinstance(v, dict):
            return {k: self.expand(x) for k, x in v.items()}
        return v

    def snip(self, name):
        if name not in self.snips:
            raise SystemExit(f"{self.cid}: there is no snippet {name!r}")
        return self.snips[name]

    # ---- projects
    def circuit(self, modules):
        parts, wires, texts = [], [], []
        used = {}
        for i, name in enumerate(modules, 1):
            m = copy.deepcopy(self.lib["modules"][name])
            for p in m.get("parts", []):
                p["step"] = i
                parts.append(p)
            for w in m.get("wires", []):
                w["step"] = i
                wires.append(w)
            text = m["text"]
            if i == 1:
                text = RAILS + text
                wires = [{"from": "board:GND", "to": "BN1", "step": 1}, {"from": "board:VCC", "to": "BP1", "step": 1}] + wires
            texts.append({"title": m["title"], "text": text})
            for p in m.get("parts", []):
                used.setdefault(p["type"], []).append(p)
        part_list = []
        for typ, items in used.items():
            entry = {"type": typ}
            if len(items) > 1:
                entry["count"] = len(items)
            if all(p.get("when") == "3v3" for p in items):
                entry["note"] = "only for 3.3V boards"
            part_list.append(entry)
        return {"breadboard": "half", "parts": parts, "wires": wires}, texts, part_list

    def project(self, key, p):
        p = copy.deepcopy(p)
        p["id"] = f"{self.cid}-{key}"
        p.setdefault("tier", "challenge")
        p.setdefault("boards", ["all"])
        if "modules" in p:
            circuit, texts, parts = self.circuit(p.pop("modules"))
            p["circuit"], p["wiring_steps"] = circuit, texts
            p.setdefault("parts", parts)
        p.setdefault("parts", [])
        for s in p.get("steps", []):
            if "sim_events" in s:
                s["sim_events"] = release_to_null(s["sim_events"])
            s.setdefault("support", "scaffolded")
            s.setdefault("starter_mode", "replace")
            if "fill" in s:
                demo = s["starter"]
                for blank in s.pop("fill"):
                    if "___" not in demo:
                        raise SystemExit(f"{self.cid}/{key}: {s['title']!r} has more fill answers than blanks")
                    demo = demo.replace("___", str(blank), 1)
                if "___" in demo:
                    raise SystemExit(f"{self.cid}/{key}: {s['title']!r} has blanks left after fill")
                s["demo"] = demo
            elif "demo" not in s:
                s["demo"] = s.get("starter", "")
        return p

    def lesson(self, key, les):
        les = copy.deepcopy(les)
        les["id"] = self.cid.replace("-", "_") + "_" + key
        for i, step in enumerate(les.get("steps", [])):
            if "fill" in step:
                demo = step["starter"]
                for blank in step.pop("fill"):
                    if "___" not in demo:
                        raise SystemExit(f"{self.cid}/{key}: {step['title']!r} has more fill answers than blanks")
                    demo = demo.replace("___", str(blank), 1)
                if "___" in demo:
                    raise SystemExit(f"{self.cid}/{key}: {step['title']!r} has blanks left after fill")
                step["demo"] = demo
            step.setdefault("id", f"step{i + 1}")
            step.setdefault("support", "scaffolded")
            step.setdefault("starter_mode", "keep")
            step.setdefault("checks", [{"type": "runs_ok", "label": "Your program runs"}])
            step.setdefault("hints", [])
            step.setdefault("error_hints", {})
        return les

    def build(self):
        c = self.course
        out = {"format": "circuitpathways-course", "version": 1}
        for k in ("id", "title", "subtitle", "author", "level", "hardware", "minutes", "summary", "learning_intention", "kit", "edition"):
            if k in c:
                out[k] = self.expand(c[k])
        sections = []
        for s in c["section"]:
            sections.append({"id": s["id"], "title": s["title"], **({"minutes": s["minutes"]} if "minutes" in s else {}),
                             **({"blurb": s["blurb"]} if "blurb" in s else {}), "items": []})
        by_id = {s["id"]: s for s in sections}
        items = {}
        for it in c["item"]:
            key = it["id"]
            if it["section"] not in by_id:
                raise SystemExit(f"{self.cid}: task {key!r} is in the unknown stage {it['section']!r}")
            by_id[it["section"]]["items"].append(key)
            item = {"kind": it["kind"], "title": it["title"]}
            if "summary" in it:
                item["summary"] = it["summary"]
            if it["kind"] == "guide":
                if "guide_ref" in it:
                    item["guide"] = self.expand(copy.deepcopy(self.lib["guides"][it["guide_ref"]]))
                else:
                    item["guide"] = self.expand(it["guide"])
            elif it["kind"] == "project":
                item["project"] = self.expand(self.project(key, it["project"]))
            elif it["kind"] == "lesson":
                item["lesson"] = self.expand(self.lesson(key, it["lesson"]))
            else:
                raise SystemExit(f"{self.cid}: task {key!r} has an unknown kind {it['kind']!r}")
            items[key] = item
        out["sections"] = sections
        out["items"] = items
        return out


def load_library():
    """Every content/courses-src/_*.toml file is part of the library (snippets, modules, guides)."""
    lib = {"snippets": {}, "modules": {}, "guides": {}}
    for path in sorted(SRC.glob("_*.toml")):
        for kind, table in load(path).items():
            for name, value in table.items():
                if name in lib.setdefault(kind, {}):
                    raise SystemExit(f"{path.name}: {kind}.{name} is already defined in another library file")
                lib[kind][name] = value
    return lib


def build_all():
    lib = load_library()
    out = {}
    for path in sorted(SRC.glob("*.toml")):
        if path.name.startswith("_"):
            continue
        course = load(path)
        out[f"{course['id']}.json"] = json.dumps(Builder(lib, course).build(), indent=1, ensure_ascii=False) + "\n"
    return out


def main():
    built = build_all()
    if "--check" in sys.argv:
        bad = []
        for name, text in built.items():
            f = OUT / name
            if not f.exists() or f.read_text(encoding="utf-8") != text:
                bad.append(name)
        for f in OUT.glob("*.json"):
            if f.name not in built:
                bad.append(f"{f.name} (has no source in content/courses-src)")
        if bad:
            print("Out of date: " + ", ".join(bad) + "\nRun: python3 tools/build_courses.py", file=sys.stderr)
            sys.exit(1)
        print(f"{len(built)} courses are up to date")
        return
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.json"):
        f.unlink()
    for name, text in built.items():
        (OUT / name).write_text(text, encoding="utf-8")
    print(f"wrote {len(built)} courses to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
