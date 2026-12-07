#!/usr/bin/env python3
"""Turns the smart bin's CAD model (a STEP assembly) into the drawing the Smart Bin showcase animates.

    pip install cadquery-ocp         # OpenCascade for Python (only this tool needs it)
    python3 tools/step_to_svg.py assets-src/Smart_Bin_v7_Assembly.step

It writes site/smartbin/bin-parts.svg (one shaded <g class="part part-NAME"> per step of the build, seen from the
front right, a little above) and site/smartbin/bin-build.css (the base; the sides slide across; the front and back
panels slide down; the lid goes on top, then the servo opens the flap and shuts it). It adds what the model doesn't have: cardboard panels
in the walls' openings, and a 9 g micro servo in the lid's cradle, driving the flap (drawn in a few poses, which the
animation steps through). The sensors and the sensor attachment are left out. Colours, timing and the view are at the
top. Run it again when the model changes; don't edit the two files by hand.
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
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.gp import gp_Ax1, gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf

ROOT = Path(__file__).resolve().parent.parent

LID_DARK = "#5e3d78"     # the lid and the base: darker purple
WALL = "#8fd0ea"         # the four walls: light blue
CARD = "#cfc2e0"         # the cardboard panels: lighter purple
FLAP = "#1d4f91"         # the flap: dark blue
SERVO = "#2f2f38"        # the servo (a 9 g micro servo): black
HORN = "#f4f4f4"         # its horn: white

# (a word in the part's name, its group, its layer inside the group, colour). Each group flies in on its own (see BUILD).
PARTS = [
    ("Base floor plate", "floor", "body", LID_DARK),
    ("Back wall plate", "back", "body", WALL),
    ("Left wall frame", "left", "body", WALL),
    ("Right wall frame", "right", "body", WALL),
    ("Front wall plate", "front", "body", WALL),
    ("Lid plate", "lid", "body", LID_DARK),
    ("Micro limit switch", "lid", "body", "#3a3a3a"),
    ("Flap", "lid", "flap", FLAP),
]
# Left out of the build: the ultrasonic sensors and the sensor attachment (the programming screens show the sensor).
SKIP = ("Ultrasonic", "Sensor attachment")

# The build, in the order a student puts the bin together: group -> (where it slides in from (x, y, z in mm), its step).
# The base first; then the two sides slide in along their own faces, from in front of the bin back into place
# (as if along rails), together; then the front and back panels slide down from above, together; then the lid (with its flap and servo) goes on top. Each wall's cardboard
# panel comes with its wall.
BUILD = {
    "floor": ((0, -160, 0), 0),
    "left": ((0, 0, -200), 1), "card-left": ((0, 0, -200), 1),
    "right": ((0, 0, -200), 1), "card-right": ((0, 0, -200), 1),
    "back": ((0, 260, 0), 2), "card-back": ((0, 260, 0), 2),
    "front": ((0, 260, 0), 2), "card-front": ((0, 260, 0), 2),
    "lid": ((0, 240, 0), 3),
}
LAYERS = ["body", "flap", "servo"]   # drawn in this order inside a group (the servo sits on top of the lid)

# The walls' openings (measured from the model), where the cardboard goes: (group, x0, x1, y0, y1, z0, z1) in mm.
# Each panel is 2.5 mm card, inside its wall.
CARDS = [
    ("card-front", -132.25, -17.75, 25.25, 165.25, 3.5, 6.0),
    ("card-back", -132.25, -17.75, 25.25, 165.25, 144.0, 146.5),
    ("card-right", -9.5, -7.0, 25.25, 165.25, 14.75, 135.25),
    ("card-left", -143.0, -140.5, 25.25, 165.25, 14.75, 135.25),
]

# The flap turns about the servo's shaft: along x, through y = 191, z = 114 (the flap's hinge pin and lug).
HINGE = (191.0, 114.0)
FLAP_POSES = [0, 25, 50, 72]   # degrees open; each is drawn, and the animation steps through them

# The servo, a 9 g micro servo lying in the lid's cradle with its shaft along x into the flap's lug (mm).
SERVO_BOXES = [   # (x0, x1, y0, y1, z0, z1, colour)
    (-72.7, -50.0, HINGE[0] - 6.1, HINGE[0] + 6.1, 108.1, 130.6, SERVO),   # the body
    (-55.5, -53.0, HINGE[0] - 6.1, HINGE[0] + 6.1, 103.0, 135.2, SERVO),   # the mounting tabs
]
SERVO_CYLS = [   # (x0, x1, radius, colour), on the shaft's axis: the gear boss, the horn's hub
    (-50.0, -47.5, 5.8, SERVO),
    (-47.5, -45.5, 3.8, HORN),
]
SERVO_HORN = (-47.5, -45.5, 2.6, 16.0)   # x0, x1, half-width, length: the horn's arm, along the flap (it turns with it)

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
    k = round((0.72 + 0.28 * max(0.0, dot(n, L))) * 25) / 25   # a few shades only, so neighbours share a path
    return "#%02x%02x%02x" % tuple(min(255, int(c * k)) for c in (r, g, b))


def box(x0, x1, y0, y1, z0, z1):
    return BRepPrimAPI_MakeBox(gp_Pnt(x0, y0, z0), gp_Pnt(x1, y1, z1)).Shape()


def cylinder_x(x0, x1, r):
    """A cylinder along x, on the hinge's axis."""
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x0, HINGE[0], HINGE[1]), gp_Dir(1, 0, 0)), r, x1 - x0).Shape()


def turned(shape, degrees):
    """The shape turned about the hinge, opening the flap (its front edge goes up)."""
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(0, HINGE[0], HINGE[1]), gp_Dir(1, 0, 0)), math.radians(degrees))
    return BRepBuilderAPI_Transform(shape, t, True).Shape()


def triangles(shape, colour):
    """(depth, shade, 2D triangle) for every triangle facing the camera."""
    out = []
    for tris in faces(shape):
        for a, b, c in tris:
            n = cross(tuple(b[i] - a[i] for i in range(3)), tuple(c[i] - a[i] for i in range(3)))
            if not any(n):
                continue
            n = norm(n)
            if dot(n, C) <= 0.02:
                continue
            p2 = [project(p) for p in (a, b, c)]
            out.append((sum(p[2] for p in p2) / 3, shade(colour, n), p2))
    return out


def main():
    step = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "assets-src/Smart_Bin_v7_Assembly.step")
    shapes, _doc = leaves(step)
    # group -> layer -> pose ("" or "pose-N") -> triangles
    groups = {g: {} for g in BUILD}

    def add(group, layer, shape, colour, pose=""):
        groups[group].setdefault(layer, {}).setdefault(pose, []).extend(triangles(shape, colour))

    # the flap's poses: its horn turns with it
    horn_x0, horn_x1, hw, length = SERVO_HORN
    horn = box(horn_x0, horn_x1, HINGE[0] - hw, HINGE[0] + hw, HINGE[1] - length, HINGE[1])
    for name, shape in shapes:
        if any(k in name for k in SKIP):
            continue
        spec = next((q for q in PARTS if q[0] in name), None)
        if spec is None:
            print("not drawn (no entry in PARTS):", name)
            continue
        _, group, layer, colour = spec
        if layer == "flap":
            for i, deg in enumerate(FLAP_POSES):
                add(group, layer, turned(shape, deg), colour, f"pose-{i}")
                add(group, "servo", turned(horn, deg), HORN, f"pose-{i}")
        else:
            add(group, layer, shape, colour)
    for group, x0, x1, y0, y1, z0, z1 in CARDS:
        add(group, "body", box(x0, x1, y0, y1, z0, z1), CARD)
    for x0, x1, y0, y1, z0, z1, colour in SERVO_BOXES:
        add("lid", "servo", box(x0, x1, y0, y1, z0, z1), colour)
    for x0, x1, r, colour in SERVO_CYLS:
        add("lid", "servo", cylinder_x(x0, x1, r), colour)

    all2 = [p for g in groups.values() for lay in g.values() for tris in lay.values() for _, _, tri in tris for p in tri]
    minx, maxx = min(p[0] for p in all2), max(p[0] for p in all2)
    miny, maxy = min(p[1] for p in all2), max(p[1] for p in all2)
    pad = 6
    w, h = maxx - minx + 2 * pad, maxy - miny + 2 * pad
    ox, oy = -minx + pad, -miny + pad

    # the timing (ms): each step flies in for FLY ms, STEP ms after the last; then the servo opens the flap and closes it
    FIRST, STEP, FLY = 300, 1150, 900
    arrive = [FIRST + i * STEP for i in range(max(b[1] for b in BUILD.values()) + 1)]
    landed = arrive[-1] + FLY
    servo_at = landed + 600
    frame = 120                     # ms per flap pose
    hold = 1400
    total = servo_at + 2 * frame * (len(FLAP_POSES) - 1) + hold + 900

    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.0f} {h:.0f}" class="bin-build" role="img" '
           f'data-arrive="{",".join(map(str, arrive))}" data-servo="{servo_at}" '
           f'aria-label="The smart bin: the base, four walls, cardboard panels, and the lid with its flap and servo">']

    def depth(g):
        ds = [t[0] for lay in g.values() for tris in lay.values() for t in tris]
        return sum(ds) / len(ds)

    def paths(tris):
        lines, run, run_colour = [], [], None   # neighbouring triangles of one colour share a path

        def flush():
            if run:
                lines.append(f'<path d="{"".join(run)}" fill="{run_colour}" stroke="{run_colour}" stroke-width="0.4" stroke-linejoin="round"/>')
        for _, colour, tri in sorted(tris, key=lambda f: f[0]):
            if colour != run_colour:
                flush()
                run, run_colour = [], colour
            run.append("M" + "L".join(f"{p[0] + ox:.1f} {p[1] + oy:.1f}" for p in tri) + "Z")
        flush()
        return lines

    # whole groups back to front (the lid last, on top), layers in order, and the flap's poses one above the other
    order = sorted((g for g in groups if groups[g]), key=lambda g: (g == "lid", depth(groups[g])))
    for g in order:
        kind = "card" if g.startswith("card-") else g
        out.append(f'<g class="part part-{kind}{" " + g if kind != g else ""}">')
        layers = groups[g]
        # in the lid, the flap and its horn are drawn pose by pose, after the lid and before the servo's body
        if g == "lid":
            out.extend(paths(layers.get("body", {}).get("", [])))
            for i in range(len(FLAP_POSES)):
                out.append(f'<g class="flap-pose pose-{i}">')
                out.extend(paths(layers["flap"][f"pose-{i}"]))
                out.append("</g>")
            out.extend(paths(layers["servo"][""]))
            for i in range(len(FLAP_POSES)):
                out.append(f'<g class="flap-pose pose-{i}">')
                out.extend(paths(layers["servo"][f"pose-{i}"]))
                out.append("</g>")
        else:
            for layer in LAYERS:
                for tris in layers.get(layer, {}).values():
                    out.extend(paths(tris))
        out.append("</g>")
    out.append("</svg>")
    (ROOT / "site/smartbin/bin-parts.svg").write_text("\n".join(out) + "\n")

    pct = lambda ms: f"{100 * ms / total:.2f}%"
    css = ["/* Made by tools/step_to_svg.py from the bin's CAD model: don't edit by hand. */",
           f".bin-build .part {{ animation-duration: {total / 1000:.2f}s; animation-timing-function: cubic-bezier(.2,.75,.25,1);"
           " animation-fill-mode: both; animation-iteration-count: 1; }",
           ".bin-build .flap-pose { opacity: 0; }",
           ".bin-build .flap-pose.pose-0 { opacity: 1; }",
           f".bin-build.play .flap-pose {{ animation-duration: {total / 1000:.2f}s; animation-timing-function: step-end;"
           " animation-fill-mode: both; animation-iteration-count: 1; }"]
    for g, (offset, n) in BUILD.items():
        sel = f".{g}" if g.startswith("card-") else f".part-{g}"
        dx, dy, _ = project(offset)
        a = arrive[n]
        css.append(f".bin-build.play {sel} {{ animation-name: build-{g}; }}")
        css.append(f"@keyframes build-{g} {{ 0%, {pct(a)} {{ transform: translate({dx:.0f}px, {dy:.0f}px); opacity: 0; }}"
                   f" {pct(a + 120)} {{ opacity: 1; }} {pct(a + FLY)}, 100% {{ transform: none; opacity: 1; }} }}")
    # the servo: the flap steps open through its poses, waits, and steps shut again
    last = len(FLAP_POSES) - 1
    for i in range(len(FLAP_POSES)):
        on = []   # (from, to) ms while this pose shows
        up = servo_at + i * frame
        down = servo_at + last * frame + hold + (last - i) * frame
        if i == 0:
            on = [(0, up + frame), (down, total)]
        elif i == last:
            on = [(up, down + frame)]
        else:
            on = [(up, up + frame), (down, down + frame)]
        if i == 0:   # shut at the start and at the end
            keys = [f"0% {{ opacity: 1; }} {pct(on[0][1])} {{ opacity: 0; }} {pct(on[1][0])}, 100% {{ opacity: 1; }}"]
        else:
            keys = ["0% { opacity: 0; }"] + [f"{pct(a)} {{ opacity: 1; }} {pct(b)} {{ opacity: 0; }}" for a, b in on]
            keys.append("100% { opacity: 0; }")
        css.append(f".bin-build.play .flap-pose.pose-{i} {{ animation-name: flap-{i}; }}")
        css.append(f"@keyframes flap-{i} {{ {' '.join(keys)} }}")
    (ROOT / "site/smartbin/bin-build.css").write_text("\n".join(css) + "\n")
    n = sum(len(t) for g in groups.values() for lay in g.values() for t in lay.values())
    print(f"wrote site/smartbin/bin-parts.svg ({n} triangles, {len(order)} groups, {total} ms) and site/smartbin/bin-build.css")


if __name__ == "__main__":
    main()
