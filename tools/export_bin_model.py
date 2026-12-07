#!/usr/bin/env python3
"""Exports the smart bin as a coloured 3D model for a website (or anything else): STEP and GLB, with every part named.

    pip install cadquery-ocp         # OpenCascade for Python (only the CAD tools need it)
    python3 tools/export_bin_model.py [assets-src/Smart_Bin_v7_Assembly.step] [dist/smartbin-model]

It writes smart-bin.step (AP214, millimetres, with colours and names) and smart-bin.glb (glTF 2.0, metres, with
the same colours and names), in the colours the Smart Bin showcase uses: base and lid dark purple, walls light blue,
cardboard light purple, flap dark blue. It adds what the CAD model doesn't have, as the showcase does: the cardboard
panels in the walls' openings and a 9 g micro servo (with its white horn) in the lid's cradle.

So a web page can open the lid, the model is moved and turned for the web:
  - the origin is the centre of the bin's floor, underneath; +Y is up; the front of the bin faces +Z;
  - the flap (with the servo's horn) is its own part, "Flap", whose origin is on the hinge: turning it about its own
    X axis opens it (negative = open: rotation.x = -angle). The servo turns the flap directly.
The README written beside the files says all this for whoever builds the page.
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import step_to_svg as cad  # the bin's model, its parts, and the servo and cardboard the showcase adds

from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.Message import Message_ProgressRange
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.RWGltf import RWGltf_CafWriter
from OCP.RWMesh import RWMesh_CoordinateSystem_glTF
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_AsciiString, TCollection_ExtendedString
from OCP.OCP.collections import IndexedDataMap_TCollection_AsciiString_TCollection_AsciiString as FileInfo
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_ColorSurf, XCAFDoc_DocumentTool
from OCP.gp import gp_Ax1, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec

ROOT = Path(__file__).resolve().parent.parent

# The parts, in the model's own names -> (the name on the web, the group it belongs to, its colour).
# Groups: "Body" stays still; "Lid" sits on top (it doesn't move: only the flap does); "Flap" turns on the hinge.
GROUND_BLUE = "#1f5fa8"   # a Grove board
SILVER = "#c9ccd1"        # the ultrasonic sensor's two round transducers
PARTS = [
    ("Base floor plate", "Base", "Body", cad.LID_DARK),
    ("Back wall plate", "Back wall", "Body", cad.WALL),
    ("Left wall frame", "Left wall", "Body", cad.WALL),
    ("Right wall frame", "Right wall", "Body", cad.WALL),
    ("Front wall plate", "Front wall", "Body", cad.WALL),
    ("Lid plate", "Lid plate", "Lid", cad.LID_DARK),
    ("Micro limit switch", "Limit switch", "Lid", "#2b2b2b"),
    ("Grove Ultrasonic Ranger - main", "Fill sensor (ultrasonic, under the lid)", "Lid", GROUND_BLUE),
    ("Sensor attachment", "Sensor attachment", "Lid", cad.LID_DARK),
    ("Grove Ultrasonic Ranger - on sensor attachment", "Hand sensor (ultrasonic, on the attachment)", "Lid", GROUND_BLUE),
    ("Flap", "Flap", "Flap", cad.FLAP),
]
CARD_NAMES = {"card-front": "Cardboard panel, front", "card-back": "Cardboard panel, back",
              "card-left": "Cardboard panel, left", "card-right": "Cardboard panel, right"}

# The model's own coordinates: millimetres, +Y up, the front of the bin at z = 0 facing -Z, x from -150 to 0.
# For the web: turn half a turn about Y (so the front faces +Z) with the floor's centre at the origin.
CENTRE_X, CENTRE_Z = -75.0, 75.0


def web(trsf_only=False):
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(CENTRE_X, 0, CENTRE_Z), gp_Dir(0, 1, 0)), math.pi)
    move = gp_Trsf()
    move.SetTranslation(gp_Vec(-CENTRE_X, 0, -CENTRE_Z))
    return move.Multiplied(t)


def moved(shape, trsf):
    return BRepBuilderAPI_Transform(shape, trsf, True).Shape()


def colour(hex_colour):
    r, g, b = (int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return Quantity_Color(r, g, b, Quantity_TOC_sRGB)


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "assets-src/Smart_Bin_v7_Assembly.step"
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "dist/smartbin-model"
    out.mkdir(parents=True, exist_ok=True)
    shapes, _ = cad.leaves(src)

    to_web = web()
    hinge = gp_Pnt(0, cad.HINGE[0], cad.HINGE[1]).Transformed(to_web)   # on the web: (any x, 191, -39)
    # the flap's own frame: its origin on the hinge (so turning the part about its X axis turns it on the hinge)
    flap_home = gp_Trsf()
    flap_home.SetTranslation(gp_Vec(0, hinge.Y(), hinge.Z()))
    into_flap = flap_home.Inverted().Multiplied(to_web)

    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.InitDocument(doc)
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    ct = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    name = lambda label, text: TDataStd_Name.Set_s(label, TCollection_ExtendedString(text))

    top = st.NewShape()
    name(top, "Smart bin")
    groups = {}
    for g in ("Body", "Lid", "Flap"):
        lab = st.NewShape()
        name(lab, g)
        groups[g] = lab

    def add(group, part_name, shape, hex_colour, transducers=False):
        BRepMesh_IncrementalMesh(shape, 0.25, False, 0.35, True)   # its triangles, for the GLB
        place = shape.Location()   # (the part goes in without its place, so its colour sticks to it; the component places it)
        shape = shape.Located(TopLoc_Location())
        part = st.AddShape(shape, False)
        name(part, part_name)
        ct.SetColor(part, colour(hex_colour), XCAFDoc_ColorSurf)
        if transducers:   # the round faces (the two transducers) in silver
            exp = TopExp_Explorer(shape, TopAbs_FACE)
            while exp.More():
                face = TopoDS.Face(exp.Current())
                if BRepAdaptor_Surface(face).GetType() == GeomAbs_Cylinder and BRepAdaptor_Surface(face).Cylinder().Radius() > 4:
                    sub = st.AddSubShape(part, face)
                    if not sub.IsNull():
                        ct.SetColor(sub, colour(SILVER), XCAFDoc_ColorSurf)
                exp.Next()
        comp = st.AddComponent(groups[group], part, place)
        name(comp, part_name)

    for model_name, shape in shapes:
        spec = next((p for p in PARTS if model_name.startswith(p[0])), None)
        if spec is None:
            print("left out (no entry in PARTS):", model_name)
            continue
        _, part_name, group, hex_colour = spec
        trsf = into_flap if group == "Flap" else to_web
        add(group, part_name, moved(shape, trsf), hex_colour, transducers="Ultrasonic" in model_name)
    for group, x0, x1, y0, y1, z0, z1 in cad.CARDS:
        add("Body", CARD_NAMES[group], moved(cad.box(x0, x1, y0, y1, z0, z1), to_web), cad.CARD)
    for i, (x0, x1, y0, y1, z0, z1, c) in enumerate(cad.SERVO_BOXES):
        add("Lid", ["Servo (9 g micro servo)", "Servo mounting tabs"][i], moved(cad.box(x0, x1, y0, y1, z0, z1), to_web), c)
    add("Lid", "Servo gear boss", moved(cad.cylinder_x(*cad.SERVO_CYLS[0][:3]), to_web), cad.SERVO_CYLS[0][3])
    add("Flap", "Servo horn hub", moved(cad.cylinder_x(*cad.SERVO_CYLS[1][:3]), into_flap), cad.HORN)
    hx0, hx1, hw, length = cad.SERVO_HORN
    add("Flap", "Servo horn", moved(cad.box(hx0, hx1, cad.HINGE[0] - hw, cad.HINGE[0] + hw, cad.HINGE[1] - length, cad.HINGE[1]), into_flap), cad.HORN)

    # the assembly: the body and the lid where they are; the flap on its hinge
    name(st.AddComponent(top, groups["Body"], TopLoc_Location()), "Body")
    name(st.AddComponent(top, groups["Lid"], TopLoc_Location()), "Lid")
    flap = st.AddComponent(top, groups["Flap"], TopLoc_Location(flap_home))
    name(flap, "Flap")
    st.UpdateAssemblies()

    # STEP (AP214, mm, colours and names)
    Interface_Static.SetCVal_s("write.step.schema", "AP214IS")
    Interface_Static.SetCVal_s("write.step.unit", "MM")
    Interface_Static.SetCVal_s("write.step.product.name", "Smart bin")
    w = STEPCAFControl_Writer()
    w.SetColorMode(True)
    w.SetNameMode(True)
    w.Transfer(doc, STEPControl_AsIs)
    step = out / "smart-bin.step"
    if w.Write(str(step)) != IFSelect_RetDone:
        raise SystemExit("couldn't write the STEP file")

    # GLB (glTF 2.0: metres, +Y up, the same names and colours)
    glb = out / "smart-bin.glb"
    gw = RWGltf_CafWriter(TCollection_AsciiString(str(glb)), True)
    conv = gw.ChangeCoordinateSystemConverter()
    conv.SetInputLengthUnit(0.001)
    conv.SetInputCoordinateSystem(RWMesh_CoordinateSystem_glTF)
    conv.SetOutputLengthUnit(1.0)
    conv.SetOutputCoordinateSystem(RWMesh_CoordinateSystem_glTF)
    meta = FileInfo()
    meta.Add(TCollection_AsciiString("generator"), TCollection_AsciiString("tools/export_bin_model.py (Circuit Pathways)"))
    if not gw.Perform(doc, meta, Message_ProgressRange()):
        raise SystemExit("couldn't write the GLB file")
    print(f"wrote {step} ({step.stat().st_size // 1024} KB) and {glb} ({glb.stat().st_size // 1024} KB); hinge at y={hinge.Y():.1f} z={hinge.Z():.1f} mm")


if __name__ == "__main__":
    main()
