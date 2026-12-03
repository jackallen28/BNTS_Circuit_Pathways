#!/usr/bin/env python3
"""Turns the smart bin's CAD model (a STEP assembly) into the drawing the Smart Bin showcase animates.

    pip install cadquery-ocp         # OpenCascade for Python (only this tool needs it)
    python3 tools/step_to_svg.py assets-src/Smart_Bin_v7_Assembly.step

It writes site/smartbin/bin-parts.svg (one shaded <g class="part part-NAME"> per part, seen from the front right,
a little above) and site/smartbin/bin-build.css (each part flies in from its own side, in the order a student builds
it). The sensors and the sensor attachment are left out. Run it again when the model changes; don't edit the two
files by hand.
"""
import math
import sys
from pathlib import Path

from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_ChildIterator, TDF_Label
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool

ROOT = Path(__file__).resolve().parent.parent

# (a word in the part's name, its class, colour, where it flies in from (x, y, z in mm), when it arrives (0..1))
PARTS = [
    ("Base floor plate", "floor", "#4c2f60", (0, -160, 0), 0),
    ("Back wall plate", "back", "#19c1ca", (0, 0, 220), 1),
    ("Left wall frame", "left", "#704988", (-220, 0, 0), 2),
    ("Right wall frame", "right", "#704988", (220, 0, 0), 3),
    ("Front wall plate", "front", "#04bbc1", (0, 0, -240), 4),
    ("Lid plate", "lid", "#cfc2e0", (0, 230, 0), 5),
    ("Flap", "lid", "#8d6aa8", (0, 230, 0), 5),
    ("Micro limit switch", "lid", "#3a3a3a", (0, 230, 0), 5),
]
SKIP = ("Ultrasonic", "Sensor attachment")

CAM = (1.0, 0.9, -1.25)          # from the bin towards the camera: front (low z), right (high x), above
LIGHT = (0.35, 0.85, -0.45)


def norm(v):
    m = math.sqrt(sum(c * c for c in v))
    return tuple(c / m for c in v)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


C = norm(CAM)
RIGHT = norm(cross(C, (0, 1, 0)))
UP = norm(cross(RIGHT, C))
L = norm(LIGHT)


def project(p):
    return dot(p, RIGHT), -dot(p, UP), dot(p, C)


def name_of(label):
    n = TDataStd_Name()
    return n.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), n) else ""


def children(label):
    it = TDF_ChildIterator(label, False)
    while it.More():
        yield it.Value()
        it.Next()


def leaves(path):
    doc = TDocStd_Document(TCollection_ExtendedString("doc"))
    r = STEPCAFControl_Reader()
    r.SetNameMode(True)
    if r.ReadFile(str(path)) != 1:
        raise SystemExit(f"can't read {path}")
    r.Transfer(doc)
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    out = []

    def walk(label, loc):
        if st.IsAssembly_s(label):
            for c in children(label):
                if st.IsComponent_s(c):
                    ref = TDF_Label()
                    st.GetReferredShape_s(c, ref)
                    walk(ref, loc.Multiplied(st.GetLocation_s(c)))
        else:
            out.append((name_of(label), st.GetShape_s(label).Moved(loc)))

    for root in children(st.Label()):
        if st.IsFree_s(root) and st.IsShape_s(root):
            walk(root, TopLoc_Location())
    return out, doc


def faces(shape):
    """Each face as (triangles in mm, its outward normal)."""
    BRepMesh_IncrementalMesh(shape, 0.6, False, 0.5, True)
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face(exp.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            t = loc.Transformation()
            pts = [tri.Node(i).Transformed(t) for i in range(1, tri.NbNodes() + 1)]
            pts = [(p.X(), p.Y(), p.Z()) for p in pts]
            rev = face.Orientation() == TopAbs_REVERSED
            tris = []
            for i in range(1, tri.NbTriangles() + 1):
                a, b, c = tri.Triangle(i).Get()
                if rev:
                    b, c = c, b
                tris.append((pts[a - 1], pts[b - 1], pts[c - 1]))
            yield tris
        exp.Next()


def shade(hex_colour, n):
    r, g, b = (int(hex_colour[i:i + 2], 16) for i in (1, 3, 5))
    k = round((0.62 + 0.38 * max(0.0, dot(n, L))) * 25) / 25   # a few shades only, so neighbours share a path
    return "#%02x%02x%02x" % tuple(min(255, int(c * k)) for c in (r, g, b))


def main():
    step = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "assets-src/Smart_Bin_v7_Assembly.step")
    shapes, _doc = leaves(step)
    groups = {}   # class -> {colour faces, depth, arrive, offset}
    for name, shape in shapes:
        if any(s in name for s in SKIP):
            continue
        spec = next((p for p in PARTS if p[0] in name), None)
        if spec is None:
            print("not drawn (no entry in PARTS):", name)
            continue
        _, cls, colour, offset, arrive = spec
        g = groups.setdefault(cls, {"faces": [], "offset": offset, "arrive": arrive, "depths": []})
        for tris in faces(shape):
            # one colour per triangle (curved faces shade smoothly), back faces dropped
            for tri in tris:
                a, b, c = tri
                n = norm(cross(tuple(b[i] - a[i] for i in range(3)), tuple(c[i] - a[i] for i in range(3)))) \
                    if any(cross(tuple(b[i] - a[i] for i in range(3)), tuple(c[i] - a[i] for i in range(3)))) else (0, 0, 0)
                if dot(n, C) <= 0.02:
                    continue
                p2 = [project(p) for p in tri]
                depth = sum(p[2] for p in p2) / 3
                g["faces"].append((depth, shade(colour, n), p2))
                g["depths"].append(depth)

    all2 = [p for g in groups.values() for _, _, tri in g["faces"] for p in tri]
    minx, maxx = min(p[0] for p in all2), max(p[0] for p in all2)
    miny, maxy = min(p[1] for p in all2), max(p[1] for p in all2)
    pad = 6
    w, h = maxx - minx + 2 * pad, maxy - miny + 2 * pad
    ox, oy = -minx + pad, -miny + pad

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" class="bin-build" role="img" '
           f'aria-label="The smart bin: the base, four walls and the lid">']
    # whole parts back to front (the farthest first), then faces back to front inside each part
    for cls, g in sorted(groups.items(), key=lambda kv: (kv[1]["arrive"] == 5, sum(kv[1]["depths"]) / len(kv[1]["depths"]))):
        out.append(f'<g class="part part-{cls}">')
        run, run_colour = [], None   # triangles next to each other in drawing order, of one colour, share a path
        def flush():
            if run:
                out.append(f'<path d="{"".join(run)}" fill="{run_colour}" stroke="{run_colour}" stroke-width="0.4" stroke-linejoin="round"/>')
        for depth, colour, tri in sorted(g["faces"], key=lambda f: f[0]):
            if colour != run_colour:
                flush()
                run, run_colour = [], colour
            run.append("M" + "L".join(f"{p[0] + ox:.1f} {p[1] + oy:.1f}" for p in tri) + "Z")
        flush()
        out.append("</g>")
    out.append("</svg>")
    (ROOT / "site/smartbin/bin-parts.svg").write_text("\n".join(out) + "\n")

    # each part flies in from its side, one after another; then the lid lifts once to show it opens
    css = ["/* Made by tools/step_to_svg.py from the bin's CAD model: don't edit by hand. */",
           ".bin-build .part { animation-duration: 7s; animation-timing-function: cubic-bezier(.2,.75,.25,1);"
           " animation-fill-mode: both; animation-iteration-count: 1; }"]
    for cls, g in groups.items():
        dx, dy, _ = project(g["offset"])
        a = g["arrive"]
        start, end = 4 + a * 11, 12 + a * 11       # percent of 7 s
        css.append(f".bin-build.play .part-{cls} {{ animation-name: build-{cls}; }}")
        css.append(f"@keyframes build-{cls} {{ 0%, {start}% {{ transform: translate({dx:.0f}px, {dy:.0f}px); opacity: 0; }}"
                   f" {start + 2}% {{ opacity: 1; }} {end}%, 100% {{ transform: none; opacity: 1; }} }}")
    (ROOT / "site/smartbin/bin-build.css").write_text("\n".join(css) + "\n")
    n = sum(len(g["faces"]) for g in groups.values())
    print(f"wrote site/smartbin/bin-parts.svg ({n} triangles, {len(groups)} parts) and site/smartbin/bin-build.css")


if __name__ == "__main__":
    main()
