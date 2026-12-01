"""The base mat: it butts against the Dobot's base, every circle is in the arm's reach, and the camera reads it."""
from pathlib import Path
from xml.etree import ElementTree as ET
import unittest

import numpy as np
import trimesh

from dobot_studio.matcalib import MatCalibration
from dobot_studio.robot import Magician, Pose, RobotError
from dobot_studio.tictactoe import (
    BASE_FRONT, BASE_GRID, BASE_HEIGHT, BASE_MAT, BASE_MIDDLE, BASE_WIDTH, MAT_LAYOUTS, O, X,
)
from dobot_studio.tictactoe_vision import read_position, rectify
from tests.test_tictactoe import camera_view

SET = Path(__file__).resolve().parents[1] / "printables" / "tictactoe"
SVG = "{http://www.w3.org/2000/svg}"
H2D_BED, SMALL_BED = (325, 320), (256, 256)


def in_arm_frame(front, layout=BASE_MAT):
    """Every point of the mat in the arm's frame (x out in front of the base, y to the left) when the mat's back edge
    is ``front`` mm from the arm's axis, centred on it."""
    return {name: (front + y, x - BASE_MIDDLE) for name, (x, y) in {**layout.positions, "rest": layout.rest}.items()}


class BaseMatReachTests(unittest.TestCase):
    def test_every_circle_is_within_reach_with_a_margin_when_the_mat_is_flush_with_the_base(self):
        for name, (x, y) in in_arm_frame(BASE_FRONT).items():
            with self.subTest(name):
                Magician.check_reach(Pose(x, y, -40, 0))
                if name != "rest":
                    self.assertGreaterEqual(np.hypot(x, y), 130 + 40)
                    self.assertLessEqual(np.hypot(x, y), 310 - 15)

    def test_it_still_works_if_the_base_face_is_a_centimetre_nearer_or_further_than_assumed(self):
        for front in range(BASE_FRONT - 10, BASE_FRONT + 11):
            radii = [np.hypot(x, y) for name, (x, y) in in_arm_frame(front).items() if name != "rest"]
            with self.subTest(front=front):
                self.assertGreaterEqual(min(radii), 130 + 8)
                self.assertLessEqual(max(radii), 310 - 8)

    def test_the_arm_can_wait_on_the_mat_between_the_base_and_the_grid_clear_of_every_circle(self):
        x, y = in_arm_frame(BASE_FRONT)["rest"]
        Magician.check_reach(Pose(x, y, 40, 0))                 # the arm must be able to reach its resting ring
        self.assertGreater(np.hypot(x, y), 130 + 8)
        self.assertAlmostEqual(y, 0, msg="on the arm's centre line")
        clear = min(np.hypot(x - cx, y - cy) for name, (cx, cy) in in_arm_frame(BASE_FRONT).items() if name != "rest") - 12.5
        self.assertGreaterEqual(clear, 25, "the arm's resting place is too close to a circle")

    def test_the_mat_is_centred_on_the_arm_and_the_far_circles_are_not_beyond_the_sheet(self):
        points = np.array(list(BASE_MAT.positions.values()))
        self.assertAlmostEqual((points[:, 0].min() + points[:, 0].max()) / 2, BASE_MIDDLE)
        self.assertAlmostEqual(BASE_MAT.positions["B2"][1], BASE_GRID)
        self.assertEqual(BASE_MAT.width, 2 * BASE_MIDDLE)
        for x, y in BASE_MAT.anchors.values():
            self.assertTrue(11 <= x <= BASE_WIDTH - 11 and 11 <= y <= BASE_HEIGHT - 11)

    def test_circles_leave_room_for_a_piece_and_the_markers_sit_clear_of_them(self):
        points = np.array(list(BASE_MAT.positions.values()))
        for i, a in enumerate(points):
            for b in points[i + 1:]:
                self.assertGreaterEqual(np.hypot(*(a - b)), 30 - 1e-9)
        for x, y in BASE_MAT.anchors.values():
            self.assertGreater(np.min(np.hypot(points[:, 0] - x, points[:, 1] - y)), 8 + 3 + 12.5)


class BaseMatSoftwareTests(unittest.TestCase):
    def test_the_camera_picks_the_base_mat_from_its_markers_and_reads_pieces(self):
        self.assertIn(BASE_MAT, MAT_LAYOUTS)
        self.assertEqual(len({marker for layout in MAT_LAYOUTS for marker in layout.anchors}), 4 * len(MAT_LAYOUTS))
        base = rectify(camera_view({}, layout=BASE_MAT, solid=True))
        self.assertIs(base.layout, BASE_MAT)
        contents = {"A1": X, "B2": O, "C3": X, "X2": X, "O4": O}
        played = rectify(camera_view(contents, layout=BASE_MAT, solid=True))
        position = read_position(played.grey, base.grey, BASE_MAT)
        self.assertEqual(position.board, tuple(contents.get(cell, "") for cell in ("A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3")))
        self.assertEqual(position.reserve, tuple(contents.get(slot, "") for slot in BASE_MAT.reserve))

    def test_the_arm_waits_on_the_printed_ring(self):
        frame = in_arm_frame(BASE_FRONT)
        calibration = MatCalibration(BASE_MAT, {name: Pose(*frame[name], 0, 0) for name in BASE_MAT.positions})
        self.assertTrue(np.allclose(calibration.rest_xy(), in_arm_frame(BASE_FRONT)["rest"], atol=0.5))


class BaseMatPrintTests(unittest.TestCase):
    def test_the_svg_has_no_writing_and_its_circles_sit_where_the_software_expects_them(self):
        root = ET.parse(SET / "mat-base.svg").getroot()
        self.assertEqual((root.get("width"), root.get("height")), (f"{BASE_WIDTH}mm", f"{BASE_HEIGHT}mm"))
        self.assertEqual(list(root.iter(f"{SVG}text")), [])
        grid = next(group for group in root.iter(f"{SVG}g") if group.get("id") == "board-grid")
        drawn = {(round(float(c.get("cx")), 3), round(float(c.get("cy")), 3)) for c in grid.iter(f"{SVG}circle") if float(c.get("r")) > 5}
        self.assertEqual(drawn, {(round(x, 3), round(y, 3)) for x, y in BASE_MAT.positions.values()})
        guides = next(group for group in root.iter(f"{SVG}g") if group.get("id") == "base-guides")
        ring = next(guides.iter(f"{SVG}circle"))
        self.assertEqual((float(ring.get("cx")), float(ring.get("cy"))), BASE_MAT.rest)

    def test_it_prints_whole_on_the_h2d_and_on_a_256_mm_bed(self):
        model = trimesh.load(SET / "mat-base.obj", force="scene")
        low, high = model.bounds
        size = high - low
        self.assertAlmostEqual(size[0], BASE_WIDTH, delta=0.01)
        self.assertAlmostEqual(size[1], BASE_HEIGHT, delta=0.01)
        self.assertAlmostEqual(size[2], 2.8, delta=0.01)
        for bed in (H2D_BED, SMALL_BED):
            self.assertLessEqual(size[0], bed[0])
            self.assertLessEqual(size[1], bed[1])

    def test_the_edge_that_meets_the_base_is_straight_to_the_corners(self):
        model = trimesh.load(SET / "mat-base.obj", force="scene").geometry["Body"]
        # printed face-down and turned end for end, the back edge is the model's far edge (y = height)
        along_back = model.vertices[np.isclose(model.vertices[:, 1], BASE_HEIGHT)][:, 0]
        self.assertLessEqual(along_back.min(), 1.01)
        self.assertGreaterEqual(along_back.max(), BASE_WIDTH - 1.01)
        # the front corners are the usual 4 mm round
        along_front = model.vertices[np.isclose(model.vertices[:, 1], 0)][:, 0]
        self.assertGreaterEqual(along_front.min(), 3.9)


if __name__ == "__main__":
    unittest.main()
