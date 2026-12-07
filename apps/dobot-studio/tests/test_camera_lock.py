"""The camera's view of the mat is locked at Capture empty mat. The arm passing the markers changes nothing."""
from dataclasses import replace
from pathlib import Path
from shutil import rmtree
from tempfile import mkdtemp
from time import monotonic, sleep
from types import SimpleNamespace
import os
import sys
import tkinter as tk
import unittest
from tkinter import messagebox
from unittest import mock

import cv2
import numpy as np
from PIL import Image

from dobot_studio import tictactoe_program
from dobot_studio.robot import Pose
from dobot_studio.tictactoe import COMPACT_MAT, O, X
from tests.test_tictactoe import camera_view

needs_display = unittest.skipUnless(os.environ.get("DISPLAY") or sys.platform == "win32", "needs a display")
LAYOUT = COMPACT_MAT
GAME = {"A1": X, "B2": O, "X2": X, "O3": O}


def blocked(image, marker=0, size=70):
    """The arm in front of one corner marker: a dark block over that corner of the picture."""
    out = image.copy()
    corners = ((120, 25), (555, 35), (540, 455), (100, 440))
    x, y = corners[marker]
    cv2.rectangle(out, (x - size // 2, y - size // 2), (x + size // 2, y + size // 2), (40, 44, 52), -1)
    return out


@needs_display
class CameraLockTests(unittest.TestCase):
    def setUp(self):
        from dobot_studio.app import Studio

        self.root = tk.Tk()
        self.addCleanup(self.root.destroy)
        self.addCleanup(lambda: self.root.eval("foreach id [after info] {after cancel $id}"))
        folder = mkdtemp()
        self.addCleanup(rmtree, folder, True)
        self.studio = Studio(self.root, Path("/nonexistent"), Path(folder))
        self.studio.set_mode(False)
        self.studio.homed = True
        patcher = mock.patch.object(messagebox, "askokcancel", return_value=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.empty = camera_view({}, layout=LAYOUT, solid=True)
        self.played = camera_view(GAME, layout=LAYOUT, solid=True)
        self.current = {"frame": self.empty}
        self.program = tictactoe_program.TicTacToeProgram(self.studio)
        self.addCleanup(lambda: self.program.window.winfo_exists() and self.program.window.destroy())
        self.program.camera = SimpleNamespace(
            read=lambda: (SimpleNamespace(timestamp=monotonic()), Image.fromarray(self.current["frame"])),
            close=lambda: None)
        self.pump(0.7)
        self.assertIsNotNone(self.program.rectified, "the markers were not found")
        self.program.capture_empty()
        self.assertIsNotNone(self.program.reference)
        self.program.poses.update({"A1": Pose(1, 2, 3, 0), "Park": Pose(4, 5, 6, 0)})   # stand-ins for a taught arm

    def pump(self, seconds):
        end = monotonic() + seconds
        while monotonic() < end:
            self.root.update()
            sleep(0.01)

    def show(self, frame, seconds=0.9):
        self.current["frame"] = frame
        self.pump(seconds)

    def test_during_a_game_the_camera_only_says_which_circles_are_covered_and_the_game_says_what_they_are(self):
        smudged = camera_view({"A1": "?", "B2": O, "X1": "?", "O1": X}, layout=LAYOUT, solid=True)
        # before a game, the camera says what it can make out of each mark
        self.show(smudged)
        self.assertEqual((self.program.latest.board[0], self.program.latest.board[4]), (X, O),
                         "a mark that cannot be made out is a piece all the same, and the confident one is as read")
        self.assertIsNotNone(self.program.reading)
        # in a game it does not matter: a covered circle is a piece, and the game knows whose
        self.program.ready, self.program.turn, self.program.board = True, X, ("",) * 9
        self.show(smudged)
        self.assertIsNone(self.program.reading, "the marks are not read in a game")
        latest = self.program.latest
        self.assertEqual((latest.board[0], latest.board[4]), (X, X), "a piece that has just appeared is the mover's")
        self.assertEqual(latest.reserve[0], X, "a piece in the X bank is an X, whatever its mark looks like")
        self.assertEqual(latest.reserve[5], O, "and one in the O bank is an O")
        self.assertEqual(sum(bool(m) for m in latest.board), 2)
        # and a piece the game already knows keeps what the game knows
        self.program.board = (O,) + ("",) * 8
        self.show(smudged)
        self.assertEqual(self.program.latest.board[0], O)
        self.program.ready = False

    def test_the_arm_hiding_a_marker_does_not_lose_the_mat_or_the_pieces(self):
        for marker in range(4):
            with self.subTest(marker=marker):
                self.show(blocked(self.played, marker))
                self.assertIsNotNone(self.program.reference)
                self.assertEqual(set(self.program.poses), {"A1", "Park"})
                self.assertIsNotNone(self.program.latest, "the board stopped being read while a marker was hidden")
                self.assertEqual(self.program.latest.board[0], X)
                self.assertEqual(self.program.latest.board[4], O)
                self.assertFalse(self.program.camera_moved)
                self.assertNotIn("moved", self.program.camera_status.get().lower())

    def test_a_wrong_reading_of_a_marker_for_a_moment_is_ignored(self):
        real = tictactoe_program.rectify
        calls = {"n": 0}

        def wobble(rgb, tune=None):
            view = real(rgb, tune)
            calls["n"] += 1
            if 3 <= calls["n"] <= 12:          # a partly hidden marker read a few pixels out, for a while
                return replace(view, corners=view.corners + np.float32([[7, -5]] * 4))
            return view

        self.current["frame"] = self.played
        with mock.patch.object(tictactoe_program, "rectify", wobble):
            self.pump(3.0)
        self.assertGreater(calls["n"], 12)
        self.assertIsNotNone(self.program.reference)
        self.assertEqual(set(self.program.poses), {"A1", "Park"})
        self.assertFalse(self.program.camera_moved)

    def dot(self, name="A1"):
        """Where the reference dot of one circle is drawn on the camera's picture, in pixels."""
        view = self.program.rectified
        mat = np.float32([[tictactoe_program.circle_positions(view.layout, self.program.centres)[name]]]) * tictactoe_program.DENSITY
        return cv2.perspectiveTransform(mat, np.linalg.inv(view.matrix))[0, 0]

    def test_a_camera_that_moved_is_followed_when_all_four_markers_are_still_in_view(self):
        before = self.dot()
        self.show(camera_view(GAME, layout=LAYOUT, solid=True, shift=35), seconds=5)
        program = self.program
        self.assertFalse(program.camera_moved)
        self.assertFalse(program.camera_unsure)
        self.assertIsNotNone(program.anchor, "the registration moved with the markers")
        self.assertIn("following", program.camera_status.get().lower())
        self.assertEqual(set(program.poses), {"A1", "Park"}, "the arm setup is kept")
        self.assertIsNotNone(program.reference)
        self.assertEqual(program.latest.board[0], X, "the pieces are still read where they were")
        self.assertEqual(program.latest.board[4], O)
        self.assertGreater(np.linalg.norm(self.dot() - before), 5, "the dot moved with the mat")

    def test_the_reference_dots_land_on_the_circles_after_a_move_as_accurately_as_a_fresh_look_at_the_markers(self):
        moved = camera_view(GAME, layout=LAYOUT, solid=True, shift=35)
        self.show(moved, seconds=5)
        fresh = tictactoe_program.rectify(moved)
        for name in ("A1", "B2", "X2", "O3"):
            position = np.float32([[tictactoe_program.circle_positions(fresh.layout, self.program.centres)[name]]])
            expected = cv2.perspectiveTransform(position * tictactoe_program.DENSITY, np.linalg.inv(fresh.matrix))[0, 0]
            self.assertLess(np.linalg.norm(self.dot(name) - expected), 1.0, name)

    def test_a_tilted_camera_is_followed_too(self):
        tilted = cv2.warpAffine(self.played, cv2.getRotationMatrix2D((320, 240), 2.5, 0.97), (640, 480),
                                borderValue=(237, 237, 237))
        self.show(tilted, seconds=5)
        self.assertFalse(self.program.camera_moved)
        self.assertIsNotNone(self.program.anchor)
        self.assertEqual(self.program.latest.board[0], X)
        self.assertEqual(self.program.latest.board[4], O)

    def test_while_the_markers_are_being_checked_after_a_move_nothing_is_read_from_the_mat(self):
        self.show(camera_view(GAME, layout=LAYOUT, solid=True, shift=35), seconds=0.9)
        self.assertTrue(self.program.camera_unsure)
        self.assertIn("markers", self.program.camera_status.get().lower())
        with self.assertRaises(ValueError) as caught:
            self.program._steady()
        self.assertIn("moved", str(caught.exception).lower())

    def test_putting_the_camera_back_is_followed_back(self):
        self.show(camera_view(GAME, layout=LAYOUT, solid=True, shift=35), seconds=4)
        self.assertIsNotNone(self.program.anchor)
        self.show(self.played, seconds=4)
        self.assertFalse(self.program.camera_moved)
        self.assertFalse(self.program.camera_unsure)
        reference = self.program.reference.corners
        self.assertLess(np.linalg.norm(self.program.anchor - reference, axis=1).max(), 2.0)
        self.assertEqual(self.program.latest.board[0], X)

    def test_a_change_too_big_to_follow_is_reported_and_the_arm_setup_is_kept(self):
        real = tictactoe_program.rectify

        def far_away(rgb, tune=None):                 # the mat is a third of the size it was: the camera was lifted right up
            view = real(rgb, tune)
            centre = view.corners.mean(axis=0)
            return replace(view, corners=(centre + (view.corners - centre) * 0.4).astype(np.float32))

        self.current["frame"] = self.played
        with mock.patch.object(tictactoe_program, "rectify", far_away):
            self.pump(5.0)
        self.assertTrue(self.program.camera_moved)
        self.assertIn("camera", self.program.camera_status.get().lower())
        self.assertIsNone(self.program.anchor, "it does not follow a move it cannot trust")
        self.assertEqual(set(self.program.poses), {"A1", "Park"})
        with self.assertRaises(ValueError) as caught:
            self.program._steady()
        self.assertIn("camera", str(caught.exception).lower())

    def test_a_new_capture_after_a_move_starts_from_where_the_camera_now_is(self):
        self.show(camera_view(GAME, layout=LAYOUT, solid=True, shift=35), seconds=4)
        self.assertIsNotNone(self.program.anchor)
        self.show(camera_view({}, layout=LAYOUT, solid=True, shift=35), seconds=1)
        self.program.capture_empty()
        self.assertIsNone(self.program.anchor)
        self.assertFalse(self.program.camera_moved)
        self.assertEqual(set(self.program.poses), {"A1", "Park"}, "recapturing the empty mat must not undo the arm setup")


if __name__ == "__main__":
    unittest.main()
