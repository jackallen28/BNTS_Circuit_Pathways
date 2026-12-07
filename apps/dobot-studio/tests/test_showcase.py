"""Showcase mode: a full-screen game that looks after itself, and the arm speed it asks for in the setup."""
from time import monotonic, sleep
from types import SimpleNamespace
import tkinter as tk
import unittest
from unittest import mock

from dobot_studio import robot
from dobot_studio.matcalib import MatCalibration
from dobot_studio.robot import acceleration_for, speeds_for
from dobot_studio.tictactoe import A3_MAT, CELLS, EMPTY, O, PAPER_MAT, STANDARD_MAT, X, outcome
from dobot_studio.tictactoe_program import saved_speed
from dobot_studio.tictactoe_vision import PIECE, Position
from tests.test_matcalib import TruePlacement
from tests.test_tictactoe_reset import FakeRobot, World, make_root, make_studio

WIN_FOR_X = (X, O, "", X, O, "", X, "", "")
DRAW = (X, O, X, X, O, O, O, X, X)
WIN_FOR_O = (O, X, "", O, X, "", O, "", "")


class ArmSpeedTests(unittest.TestCase):
    def test_the_speed_is_a_share_of_what_the_arm_is_rated_for(self):
        self.assertEqual(speeds_for(100), (80.0, 200.0))
        self.assertEqual(speeds_for(50), (40.0, 100.0))
        self.assertEqual(speeds_for(10), (8.0, 20.0))

    def test_it_can_never_ask_for_more_than_the_arm_can_do_or_less_than_a_tenth(self):
        self.assertEqual(speeds_for(1000), speeds_for(100))
        self.assertEqual(speeds_for(0), speeds_for(10))
        self.assertEqual(speeds_for(-5), speeds_for(10))

    def test_the_acceleration_goes_up_with_the_speed_but_stays_inside_the_rating(self):
        self.assertEqual(acceleration_for(20), 40.0, "a gentle start for the slowest moves")
        self.assertEqual(acceleration_for(100), 200.0)
        self.assertEqual(acceleration_for(500), robot.MAX_ACCELERATION)
        values = [acceleration_for(speed) for speed in range(10, 201, 10)]
        self.assertEqual(values, sorted(values))

    def test_a_setup_saved_before_the_new_speed_is_moved_over_and_the_new_one_is_kept(self):
        self.assertEqual(saved_speed({"arm_speed": 75}), 75.0)
        self.assertEqual(saved_speed({"arm_speed": 400}), 100.0)
        self.assertEqual(saved_speed({"speed": 100}), 50.0, "100 used to mean normal, and normal is half the rating")
        self.assertEqual(saved_speed({"speed": 10}), 10.0)
        self.assertEqual(saved_speed({}), robot.DEFAULT_PERCENT)


@unittest.skipUnless(__import__("os").environ.get("DISPLAY") or __import__("sys").platform == "win32",
                     "needs a display")
class ShowcaseTests(unittest.TestCase):
    def setUp(self):
        self.root = make_root(self)
        self.studio = make_studio(self, self.root)
        self.studio.set_mode(False)
        self.studio.homed = True
        self.now = 1000.0
        self.shown = []

    # ---- a pretend mat, arm and camera
    def program(self, layout=A3_MAT, board=EMPTY):
        from dobot_studio.tictactoe_program import TicTacToeProgram

        studio = self.studio
        calibration = MatCalibration(layout, TruePlacement(layout).touched())
        poses = calibration.poses()
        self.world = World(layout, list(board))
        self.world.reserve = [X if name in layout.cross_bank else O if name in layout.nought_bank else ""
                              for name in layout.reserve]
        studio.robot = FakeRobot(self.world, poses)
        program = TicTacToeProgram(studio)
        self.addCleanup(lambda: program.window.winfo_exists() and program.window.destroy())
        program.wizard.calibration = calibration
        program.poses, program.setup_done = poses, True
        program.at_rest = True
        program.reference = SimpleNamespace(layout=layout)
        program.camera = SimpleNamespace(read=lambda: (SimpleNamespace(timestamp=monotonic()), None),
                                         close=lambda: None)

        def read_frame(sample, _image):
            program.timestamp = program.analysed = sample.timestamp
            program.occupied = Position(tuple(PIECE if mark else "" for mark in self.world.board),
                                        tuple(PIECE if mark else "" for mark in self.world.reserve))
            program.view_clear = False           # hands are over the mat all the time: the showcase must not mind
            return True

        program._read_frame = read_frame
        program.timestamp = 0
        self.program_ = program
        return program

    def showcase(self, layout=A3_MAT, board=EMPTY, level="Medium"):
        from dobot_studio.showcase import Showcase

        program = self.program(layout, board)
        showcase = Showcase(program, clock=lambda: self.now, screen=False)
        showcase.level = level
        showcase.kind_games = False               # (tested on its own: a game that is let go would make the others unpredictable)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        return showcase

    def run_for(self, seconds, until=None, step=0.03):
        """Let the program's timer run, with a clock that goes faster than the real one."""
        end = self.now + seconds
        while self.now < end:
            self.now += step
            self.root.update()
            sleep(0.008)
            if until and until():
                return True
        return until() if until else None

    def start(self, **options):
        showcase = self.showcase(**options)
        showcase.begin()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)
        return showcase

    def put_down(self, cell, mark=X):
        """The player takes a piece from its bank and puts it on a circle."""
        bank = self.world.layout.bank(mark)
        slot = next(name for name in bank if self.world.reserve[self.world.layout.reserve.index(name)] == mark)
        self.world.reserve[self.world.layout.reserve.index(slot)] = ""
        board = list(self.world.board)
        board[cell] = mark
        self.world.board = board

    # ---- the game
    def test_the_screen_says_what_the_dobot_is_doing_while_it_works(self):
        showcase = self.start()
        self.put_down(4)
        phases = []
        self.assertTrue(self.run_for(25, lambda: phases.append(showcase.view()["phase"]) or showcase.state == "player"))
        self.assertEqual([p for i, p in enumerate(phases) if p and (i == 0 or phases[i - 1] != p)],
                         ["thinking", "moving", "checking"])
        self.assertIsNone(showcase.view()["phase"])

    def test_it_waits_at_the_resting_place_and_asks_for_a_move(self):
        showcase = self.start()
        view = showcase.view()
        self.assertEqual(view["state"], "attract")
        self.assertIn("Move a piece", view["message"])
        self.assertEqual(self.world.moves, [])

    def test_a_piece_set_on_a_circle_is_the_players_move_and_the_dobot_answers_with_the_opposite_mark(self):
        showcase = self.start()
        self.put_down(4)                          # the middle, and the player took an X
        self.assertTrue(self.run_for(4, lambda: showcase.state == "dobot"), showcase.state)
        view = showcase.view()
        self.assertEqual((view["human"], view["dobot"]), (X, O))
        self.assertEqual(view["message"], "Dobot's turn")
        self.assertIn("Do not go near the board", view["hint"])
        self.assertTrue(self.run_for(15, lambda: showcase.state == "player"), showcase.state)
        (mark, cell), = self.world.placed
        self.assertEqual(mark, O, "the opposite of what the player chose")
        self.assertEqual(self.world.board[CELLS.index(cell)], O)
        self.assertEqual(showcase.view()["state"], "player")
        self.assertEqual(showcase.view()["message"], "Your turn")

    def test_the_player_choosing_an_o_makes_the_dobot_the_x(self):
        showcase = self.start()
        self.put_down(0, O)
        self.assertTrue(self.run_for(20, lambda: showcase.state == "player"), showcase.state)
        self.assertEqual((showcase.human, showcase.dobot), (O, X))
        self.assertEqual(self.world.placed[0][0], X)

    def test_a_hand_passing_over_a_circle_is_not_a_move(self):
        showcase = self.start()
        self.world.board = [""] * 4 + [X] + [""] * 4      # covered...
        self.run_for(0.4)
        self.world.board = [""] * 9                       # ...and clear again, before it counts
        self.run_for(3)
        self.assertEqual(showcase.state, "attract")
        self.assertEqual(self.world.placed, [])

    def test_two_circles_at_once_is_not_a_move_but_it_says_what_to_do(self):
        showcase = self.start()
        self.world.board = [X] + [""] * 7 + [X]
        self.run_for(3)
        self.assertEqual(showcase.state, "attract")
        self.assertIn("Put every piece back", showcase.view()["hint"])

    def test_the_piece_does_not_have_to_be_centred_the_camera_only_needs_to_see_the_circle_covered(self):
        showcase = self.start()
        self.put_down(2)
        self.assertTrue(self.run_for(20, lambda: showcase.state == "player"), showcase.state)
        self.assertEqual(showcase.board[2], X)

    def test_the_dobot_does_not_wait_for_hands_to_clear_or_stop_to_ask(self):
        showcase = self.start()
        self.assertFalse(self.program_.view_clear)
        self.put_down(4)
        self.assertTrue(self.run_for(20, lambda: showcase.state == "player"), "it carried on with hands over the mat")
        self.assertEqual(len(self.world.placed), 1)

    def test_a_whole_game_ends_with_a_result_and_never_stops_for_a_check_of_the_mat(self):
        showcase = self.start(level="Hard")
        order = [4, 0, 8, 2, 6, 1, 3, 5, 7]
        for _ in range(5):
            if showcase.state == "over":
                break
            cell = next(i for i in order if not self.world.board[i])
            marks = sum(map(bool, showcase.board))
            self.put_down(cell)
            self.assertTrue(self.run_for(40, lambda: showcase.state == "over" or (
                showcase.state == "player" and sum(map(bool, showcase.board)) >= marks + 2)), showcase.state)
        self.assertEqual(showcase.state, "over", "the game finished")
        self.assertIn(showcase.view()["result"], ("player", "dobot", "draw"))
        self.assertEqual(outcome(self.world.board) is not None, True)

    # ---- the end of a game
    def finish(self, showcase, board, human):
        """A game that has ended: its pieces are on the mat and out of the banks, as the camera sees it."""
        self.world.board = list(board)
        layout = self.world.layout
        self.world.reserve = [X if name in layout.cross_bank else O for name in layout.reserve]
        for mark in board:
            if mark:
                slot = next(i for i, name in enumerate(layout.reserve) if name in layout.bank(mark)
                            and self.world.reserve[i] == mark)
                self.world.reserve[slot] = ""
        self.run_for(0.4)
        showcase.board, showcase.human = tuple(board), human
        showcase.dobot = O if human == X else X
        showcase._finish()

    def test_the_end_screen_says_who_won(self):
        for board, human, result in ((WIN_FOR_X, X, "player"), (WIN_FOR_X, O, "dobot"), (DRAW, X, "draw"),
                                     (WIN_FOR_O, O, "player")):
            with self.subTest(result=result, human=human):
                showcase = self.start()
                self.finish(showcase, board, human)
                view = showcase.view()
                self.assertEqual((view["state"], view["result"]), ("over", result))
                self.assertIn("Touch the screen", showcase.hint)
                showcase.stop()
                self.program_.showcase = None
                self.program_.window.destroy()

    def test_the_end_screen_counts_down_five_seconds_and_then_resets_by_itself(self):
        showcase = self.start()
        self.finish(showcase, WIN_FOR_X, X)
        self.assertEqual(showcase.countdown(), 5)
        self.now += 2.2
        self.assertEqual(showcase.countdown(), 3)
        self.assertTrue(self.run_for(5, lambda: showcase.state == "reset"), showcase.state)

    def test_a_touch_resets_at_once_and_the_dobot_puts_every_piece_back(self):
        showcase = self.start()
        self.finish(showcase, WIN_FOR_X, X)
        showcase.press()
        self.now += 0.2
        showcase.release()
        self.assertEqual(showcase.state, "reset")
        self.assertTrue(self.run_for(40, lambda: showcase.state == "attract"), showcase.state)
        self.assertEqual(tuple(self.world.board), EMPTY)
        self.assertEqual(showcase.view()["progress"], (5, 5))
        self.assertEqual(self.world.reserve.count(X), 5)
        self.assertEqual(showcase.board, EMPTY)
        self.assertIsNone(showcase.human, "the next person chooses their own mark")

    def test_the_reset_screen_reports_its_progress_as_it_goes(self):
        showcase = self.start()
        self.finish(showcase, WIN_FOR_X, X)
        slow = self.studio.robot.sort_chip

        def slowly(*args, **kwargs):
            sleep(0.15)                           # a real arm takes seconds over each piece
            return slow(*args, **kwargs)

        self.studio.robot.sort_chip = slowly
        showcase.start_reset()
        seen = set()
        self.assertTrue(self.run_for(40, lambda: seen.add(showcase.view()["progress"]) or showcase.state == "attract"))
        self.assertGreater(len(seen), 3)
        self.assertTrue(all(total == 5 for _, total in seen if total))

    # ---- touching the screen
    def test_holding_the_screen_shows_a_bar_after_one_second_and_the_menu_after_five(self):
        showcase = self.start()
        showcase.press()
        self.now += 0.9
        self.assertIsNone(showcase.hold_progress(), "no bar yet")
        self.now += 0.3
        self.assertAlmostEqual(showcase.hold_progress(), 0.0, delta=0.1)
        self.now += 2.0
        self.assertAlmostEqual(showcase.hold_progress(), 0.5, delta=0.1)
        self.now += 2.0
        showcase.tick()
        self.assertEqual(showcase.view()["menu"], "main")
        self.assertIsNone(showcase.hold_progress())

    def test_letting_go_early_cancels_the_hold(self):
        showcase = self.start()
        showcase.press()
        self.now += 6
        showcase.release()
        self.now += 6
        showcase.tick()
        self.assertIsNone(showcase.view()["menu"])
        self.assertIsNone(showcase.hold_progress())

    def test_a_long_touch_on_the_end_screen_does_not_count_as_a_tap(self):
        showcase = self.start()
        self.finish(showcase, WIN_FOR_X, X)
        showcase.press()
        self.now += 1.5
        showcase.release()
        self.assertEqual(showcase.state, "over")

    # ---- the staff menu
    def test_setup_goes_to_the_calibration_and_the_showcase_comes_back_afterwards(self):
        showcase = self.start()
        calls = []
        self.program_.adjust_setup = lambda: calls.append("adjust")
        showcase.open_menu()
        showcase.menu_setup()
        self.assertEqual(calls, ["adjust"])
        self.assertEqual(showcase.state, "away")
        self.run_for(1)
        self.assertEqual(showcase.state, "away", "waiting while the setup is looked at")
        showcase.resume()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    def test_reset_goes_back_to_the_start_of_the_calibration_and_keeps_the_saved_one(self):
        showcase = self.start()
        calls = []
        program = self.program_
        program.reset_setup = lambda keep: calls.append(keep)
        showcase.open_menu()
        showcase.ask_reset()
        self.assertEqual(showcase.view()["menu"], "confirm", "it asks first")
        showcase.menu_reset()
        self.assertEqual(calls, [True])
        self.assertIsNone(program.showcase)

    def test_a_menu_choice_waits_for_the_arm_to_finish_its_move(self):
        showcase = self.start()
        calls = []
        self.program_.adjust_setup = lambda: calls.append("adjust")
        self.put_down(4)
        self.assertTrue(self.run_for(10, lambda: self.program_.busy == "place"), "the arm is moving")
        showcase.open_menu()
        showcase.menu_setup()
        self.assertEqual(calls, [], "not in the middle of a move")
        self.assertTrue(self.run_for(10, lambda: calls == ["adjust"]))
        self.assertEqual(len(self.world.placed), 1, "the piece was put down first")

    def test_the_difficulty_can_be_changed_from_the_menu(self):
        showcase = self.start()
        showcase.level = "Easy"
        showcase.cycle_level()
        self.assertEqual(showcase.level, "Medium")
        showcase.cycle_level()
        showcase.cycle_level()
        self.assertEqual(showcase.level, "Easy")
        self.assertEqual(self.studio.tictactoe_showcase_level, "Easy")

    def test_leaving_the_showcase_gives_the_program_back(self):
        showcase = self.start()
        showcase.open_menu()
        showcase.leave()
        self.assertTrue(showcase.stopped)
        self.assertIsNone(self.program_.showcase)

    # ---- the setup window comes and goes
    def test_the_setup_window_is_put_away_while_it_runs_and_comes_back_when_it_ends(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        self.root.update()
        self.assertEqual(program.window.state(), "normal")
        showcase.begin()
        self.root.update()
        self.assertEqual(program.window.state(), "withdrawn", "nothing but the showcase is on the screen")
        showcase.stop()
        self.root.update()
        self.assertEqual(program.window.state(), "normal")

    def test_the_escape_key_leaves_the_full_screen_and_ends_the_showcase(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        self.assertNotEqual(showcase.screen.win.bind("<Escape>"), "")
        showcase.begin()
        self.root.update()
        self.assertEqual(program.window.state(), "withdrawn")
        showcase.screen.win.event_generate("<Escape>")
        self.root.update()
        self.assertTrue(showcase.stopped)
        self.assertEqual(program.window.state(), "normal", "the program's window is back")

    def test_escape_does_not_cut_a_move_short_but_lets_go_of_the_screen_at_once(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        showcase.begin()
        self.root.update()
        program.busy = "place"                      # the arm is in the middle of a move
        letting_go = mock.patch.object(showcase.screen, "release", wraps=showcase.screen.release)
        with letting_go as release:
            showcase.escape()
        release.assert_called_once()
        self.assertFalse(showcase.stopped, "waits for the arm")
        self.assertEqual(program.window.state(), "normal")
        program.busy = None
        showcase.tick()
        self.assertTrue(showcase.stopped)

    def test_closing_the_setup_window_goes_back_to_the_showcase_rather_than_closing_the_program(self):
        showcase = self.start()
        self.program_.adjust_setup = lambda: None
        showcase.open_menu()
        showcase.menu_setup()
        self.assertEqual(showcase.state, "away")
        self.assertEqual(self.program_.done_button.cget("text"), "Back to the showcase")
        self.program_.close()
        self.assertTrue(self.program_.window.winfo_exists(), "the program is still there")
        self.assertNotEqual(showcase.state, "away")
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    def test_minimising_the_setup_window_goes_back_to_the_showcase_too(self):
        showcase = self.start()
        self.program_.adjust_setup = lambda: None
        showcase.open_menu()
        showcase.menu_setup()
        program = self.program_
        program.window.state = lambda *args: "iconic"          # as the window manager reports a minimised window
        program._minimised(SimpleNamespace(widget=program.window))
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    def test_a_window_that_is_still_open_is_not_mistaken_for_a_minimised_one(self):
        showcase = self.start()
        showcase.open_menu()
        showcase.menu_setup()                       # the real thing: it brings the setup window back
        self.root.update()
        self.assertEqual(self.program_.window.state(), "normal")
        self.program_._minimised(SimpleNamespace(widget=self.program_.window))
        self.run_for(1)
        self.assertEqual(showcase.state, "away")

    def test_it_will_not_start_on_a_setup_that_is_not_finished(self):
        showcase = self.showcase()
        self.program_.setup_done = False
        showcase.begin()
        self.assertEqual(showcase.state, "fault")
        self.assertIn("not finished", showcase.view()["hint"])

    # ---- when something is wrong
    def test_it_will_not_start_without_a_homed_arm(self):
        showcase = self.showcase()
        self.studio.homed = False
        showcase.begin()
        self.assertEqual(showcase.state, "fault")
        self.assertIn("not connected", showcase.view()["hint"])

    def test_a_failed_move_stops_with_a_message_and_marks_the_arm_as_lost(self):
        showcase = self.start()

        def broken(*args, **kwargs):
            raise robot.RobotError("the arm lost its place")

        self.studio.robot.sort_chip = broken
        self.put_down(4)
        self.assertTrue(self.run_for(20, lambda: showcase.state == "fault"), showcase.state)
        self.assertIn("the arm lost its place", showcase.view()["hint"])
        self.assertFalse(self.studio.homed)

    def test_an_empty_bank_is_reported_and_not_tried_and_staff_can_still_stop_waiting(self):
        showcase = self.start()
        self.world.reserve = [X, X, X, X, X] + [""] * 5          # no O pieces left for the Dobot
        self.run_for(0.5)
        self.put_down(4)
        self.assertTrue(self.run_for(10, lambda: showcase.state == "mat"), showcase.state)
        self.assertIn("no O pieces", showcase.view()["problem"])
        self.assertEqual(self.world.moves, [])
        showcase.menu_skip()
        self.assertEqual(showcase.state, "fault")
        self.assertIn("run out of O", showcase.view()["hint"])

    def test_stopping_the_program_stops_the_showcase_with_a_message(self):
        showcase = self.start()
        self.program_.stop()
        self.assertEqual(showcase.state, "fault")
        self.assertIn("stopped", showcase.view()["hint"])

    def test_try_again_starts_it_over(self):
        showcase = self.start()
        self.program_.stop()
        showcase.retry()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    # ---- the program's side of it
    def test_the_program_starts_the_showcase_only_for_a_finished_setup_on_a_two_bank_mat(self):
        program = self.program(PAPER_MAT)
        program.start_showcase()
        self.assertIsNotNone(program.showcase)
        program.showcase.stop()
        self.assertIsNone(program.showcase)

        program = self.program(STANDARD_MAT)
        program.start_showcase()
        self.assertIsNone(program.showcase)
        self.assertIn("X bank and an O bank", program.status.get())

        program = self.program(PAPER_MAT)
        program.setup_done = False
        program.start_showcase()
        self.assertIsNone(program.showcase)
        self.assertIn("setup finished", program.status.get())

    def test_showcase_mode_is_saved_with_the_setup(self):
        program = self.program(A3_MAT)
        program.showcase_mode.set(True)
        program.reference = None
        program.wizard.touched = {"Park": robot.Pose(200, 0, 20, 0)}
        self.assertTrue(program.snapshot()["showcase"])
        program.showcase_mode.set(False)
        self.assertFalse(program.snapshot()["showcase"])

    def test_finishing_the_setup_starts_the_showcase_when_the_mode_is_on(self):
        program = self.program(PAPER_MAT)
        program.showcase_mode.set(True)
        program.finish_setup()
        self.assertTrue(self.run_for(3, lambda: program.showcase is not None))
        program.showcase.stop()

    def test_the_match_buttons_stay_out_of_the_way_while_it_runs(self):
        showcase = self.start()
        program = self.program_
        program.new_game()
        self.assertFalse(program.ready)
        program.reset_board()
        self.assertEqual(self.world.moves, [])
        self.assertEqual(showcase.state, "attract")

    # ---- looking over the mat
    def test_a_piece_taken_from_a_bank_is_waited_for_and_the_dobot_scans_when_it_is_back(self):
        showcase = self.showcase()
        self.world.reserve[self.world.layout.reserve.index(self.world.layout.cross_bank[0])] = ""
        showcase.begin()
        self.assertTrue(self.run_for(6, lambda: showcase.state == "mat"), showcase.state)
        self.run_for(3)
        view = showcase.view()
        self.assertEqual(showcase.state, "mat", "it waits, and does not stop with a fault")
        self.assertIn("missing piece back in the X bank", view["problem"])
        self.assertEqual(view["mat_phase"], "waiting")
        self.world.reserve[self.world.layout.reserve.index(self.world.layout.cross_bank[0])] = X
        seen = set()
        self.assertTrue(self.run_for(10, lambda: seen.add(showcase.view()["mat_phase"]) or showcase.state == "attract"),
                        showcase.state)
        self.assertIn("scanning", seen, "it looks the mat over before it is ready for the next player")

    def test_a_piece_left_on_the_board_is_asked_for_and_the_game_is_ready_once_it_is_gone(self):
        showcase = self.showcase(board=[""] * 4 + [X] + [""] * 4)
        showcase.begin()
        self.assertTrue(self.run_for(6, lambda: showcase.state == "mat"), showcase.state)
        self.run_for(1)
        self.assertIn("off the board", showcase.view()["problem"])
        self.world.board = [""] * 9
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    def test_waiting_for_a_player_it_notices_a_piece_that_is_taken_away_and_checks_again_when_it_is_back(self):
        from dobot_studio.showcase import PROBLEM_SECONDS

        showcase = self.start()
        slot = self.world.layout.reserve.index(self.world.layout.nought_bank[0])
        self.world.reserve[slot] = ""
        self.run_for(PROBLEM_SECONDS - 4)
        self.assertEqual(showcase.state, "attract", "a player choosing a piece takes a few seconds: not a problem yet")
        self.assertTrue(self.run_for(8, lambda: showcase.state == "mat"), showcase.state)
        self.world.reserve[slot] = O
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)
        self.assertEqual(self.world.moves, [], "the arm did not need to do anything")

    def test_nobody_has_to_touch_the_screen_to_play(self):
        showcase = self.start()
        self.assertEqual(showcase.state, "attract")
        self.assertIn("Move a piece", showcase.view()["message"])
        self.put_down(4)
        self.assertTrue(self.run_for(4, lambda: showcase.state == "dobot"), showcase.state)

    def test_a_piece_taken_away_by_hand_during_the_reset_is_not_fetched_and_is_waited_for_afterwards(self):
        showcase = self.start()
        self.finish(showcase, WIN_FOR_X, X)
        board = list(self.world.board)
        gone = next(index for index, mark in enumerate(board) if mark == X)
        board[gone] = ""                          # someone picked it up while the Dobot was about to tidy
        self.world.board = board
        self.run_for(0.4)
        showcase.press()
        self.now += 0.2
        showcase.release()
        self.assertTrue(self.run_for(40, lambda: showcase.state == "mat"), showcase.state)
        self.run_for(2)
        self.assertEqual(showcase.state, "mat")
        self.assertIn("missing piece back in the X bank", showcase.view()["problem"])
        self.world.reserve[self.world.reserve.index("")] = X
        self.assertTrue(self.run_for(10, lambda: showcase.state == "attract"), showcase.state)

    def test_a_bank_that_runs_out_mid_game_waits_for_a_piece_and_carries_on_with_the_same_game(self):
        showcase = self.start()
        layout = self.world.layout
        saved = {name: self.world.reserve[layout.reserve.index(name)] for name in layout.nought_bank}
        for name in layout.nought_bank:
            self.world.reserve[layout.reserve.index(name)] = ""
        self.run_for(0.5)
        self.put_down(4)
        self.assertTrue(self.run_for(8, lambda: showcase.state == "mat"), showcase.state)
        self.assertIn("no O pieces", showcase.view()["problem"])
        self.assertEqual(showcase.board[4], X, "the game is kept")
        name = layout.nought_bank[0]
        self.world.reserve[layout.reserve.index(name)] = O
        self.assertTrue(self.run_for(25, lambda: showcase.state == "player"), showcase.state)
        self.assertEqual(self.world.placed[0][0], O)

    def test_staff_can_carry_on_without_the_mat_check(self):
        showcase = self.showcase()
        self.world.reserve[0] = ""
        showcase.begin()
        self.assertTrue(self.run_for(6, lambda: showcase.state == "mat"), showcase.state)
        self.assertTrue(showcase.view()["skip"])
        showcase.menu_skip()
        self.assertEqual(showcase.state, "attract")
        self.run_for(4)
        self.assertEqual(showcase.state, "attract", "it does not ask again until a game has been played")

    def test_reset_board_in_the_menu_has_the_dobot_put_every_piece_back_whatever_the_page(self):
        showcase = self.start()
        self.put_down(4)
        self.assertTrue(self.run_for(25, lambda: showcase.state == "player"), showcase.state)
        showcase.open_menu()
        showcase.menu_tidy()
        self.assertEqual(showcase.state, "reset")
        self.assertTrue(self.run_for(60, lambda: showcase.state == "attract"), showcase.state)
        self.assertEqual(tuple(self.world.board), EMPTY)
        self.assertEqual(self.world.reserve.count(X), 5)
        self.assertEqual(self.world.reserve.count(O), 5)

    # ---- a game in three is let go
    def test_one_game_in_every_three_is_played_kindly_and_the_rest_at_the_chosen_level(self):
        showcase = self.showcase()
        showcase.kind_games = True
        for block in range(5):
            kind = []
            for _ in range(3):
                showcase._start_game()
                kind.append(showcase.kind)
            self.assertEqual(kind.count(True), 1, f"block {block}: {kind}")

    def test_a_kind_game_never_takes_a_win(self):
        showcase = self.showcase(level="Hard")
        showcase.kind_games = True
        showcase.dobot, showcase.human = O, X
        for _ in range(30):
            showcase.board = (O, O, "", X, X, "", "", "", "")      # the Dobot could win at cell 2
            showcase.kind = True
            showcase._dobot_turn()
            self.assertNotEqual(showcase.chosen, 2)
        showcase.kind = False
        showcase._dobot_turn()
        self.assertEqual(showcase.chosen, 2, "an ordinary game still goes for the win")

    # ---- the screen
    def test_the_picture_can_be_turned_on_the_glass_and_a_touch_is_turned_back(self):
        from dobot_studio.showcase_screen import TurnableCanvas

        canvas = TurnableCanvas(tk.Canvas(self.root, width=200, height=100))
        self.addCleanup(canvas.raw.destroy)
        canvas.w, canvas.h = 200, 100                # the picture's own size: on the glass of a 90 or 270 it is 100 wide
        expected = {0: (10, 20), 90: (80, 10), 180: (190, 80), 270: (20, 190)}
        for rotation, glass in expected.items():
            with self.subTest(rotation=rotation):
                canvas.rotation = rotation
                self.assertEqual(canvas.to_glass(10, 20), glass)
                self.assertEqual(canvas.to_picture(*glass), (10, 20), "a touch goes back to where it was drawn")
                text = canvas.create_text(10, 20, text="Hi")
                self.assertEqual(canvas.raw.coords(text), list(glass))
                self.assertEqual(float(canvas.raw.itemcget(text, "angle")), (-rotation) % 360)
                arc = canvas.create_arc(0, 0, 40, 40, start=90, extent=45)
                self.assertEqual(float(canvas.raw.itemcget(arc, "start")), (90 - rotation) % 360)
        canvas.rotation = 270
        polygon = canvas.create_polygon([(10, 10), (20, 10), (20, 30)])
        self.assertEqual(canvas.raw.coords(polygon), [10, 190, 10, 180, 30, 180])
        self.assertEqual(canvas.logical_size(1024, 600), (600, 1024), "portrait: the picture is as tall as the glass is wide")

    def test_the_showcase_starts_in_portrait_with_the_panels_edge_at_the_top_and_staff_can_step_through_the_ways_round(self):
        showcase = self.showcase()
        self.assertEqual(showcase.view()["rotation"], 90)
        seen = [showcase.rotation]
        for _ in range(4):
            showcase.turn_screen()
            seen.append(showcase.rotation)
        self.assertEqual(seen, [90, 270, 180, 0, 90])
        self.assertEqual(self.studio.tictactoe_showcase_rotation, 90, "it is remembered for the next showcase")

    def test_the_hourglass_is_drawn_while_the_dobot_works_and_there_is_no_board_on_any_page(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        screen = showcase.screen
        screen.win.geometry("1024x600+0+0")
        self.root.update()
        self.assertFalse(hasattr(screen, "_board"), "the board confused the players")
        showcase.state, showcase.human, showcase.dobot = "dobot", X, O
        for step in range(40):                                  # through the sand running, and the turn over
            with mock.patch("dobot_studio.showcase_screen.monotonic", return_value=step * 0.15):
                screen.draw()
        self.assertTrue(screen.canvas.find_all())

    # ---- holding the screen
    def test_a_hold_on_the_real_screen_opens_the_menu_through_the_touch_events(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        screen = showcase.screen
        screen.win.geometry("1024x600+0+0")
        self.root.update()
        screen.raw.event_generate("<ButtonPress-1>", x=100, y=100)
        self.root.update()
        self.assertIsNotNone(showcase.press_at, "the screen heard the touch")
        self.now += 1.5
        screen.draw()
        self.assertIsNotNone(showcase.view()["hold"], "the bar is showing")
        self.now += 4
        screen.draw()                                           # the screen itself opens it: nothing else has to be running
        self.assertEqual(showcase.view()["menu"], "main")

    def test_a_finger_that_lets_go_for_a_moment_under_a_hold_does_not_end_it(self):
        showcase = self.start()
        showcase.press()
        self.now += 2
        showcase.release()                                      # the touch screen flickers
        self.now += 0.2
        showcase.press()
        self.now += 3.1
        showcase.tick()
        self.assertEqual(showcase.view()["menu"], "main")

    def test_the_overhead_camera_opens_by_itself_when_the_program_opens(self):
        from time import sleep

        from dobot_studio import tictactoe_program

        opened = []

        class FakeCamera:
            def __init__(self, device, *args, **kwargs):
                opened.append(device)
                self.thread = SimpleNamespace(is_alive=lambda: False)

            def read(self):
                return None

            def close(self):
                pass

        self.studio.camera_closing = None
        with mock.patch.object(tictactoe_program, "Camera", FakeCamera):
            program = tictactoe_program.TicTacToeProgram(self.studio)
            self.addCleanup(lambda: program.window.winfo_exists() and program.window.destroy())
            for _ in range(20):
                self.root.update()
                sleep(0.05)
        self.assertEqual(len(opened), 1, "the camera was started without anybody pressing Start camera")
        self.assertIsNotNone(program.camera)

    def test_the_camera_waits_for_the_last_one_to_finish_closing_before_it_opens(self):
        from time import sleep

        from dobot_studio import tictactoe_program

        opened = []
        closing = SimpleNamespace(thread=SimpleNamespace(is_alive=lambda: True))

        class FakeCamera:
            def __init__(self, device, *args, **kwargs):
                opened.append(device)
                self.thread = SimpleNamespace(is_alive=lambda: False)

            def read(self):
                return None

            def close(self):
                pass

        self.studio.camera_closing = closing
        with mock.patch.object(tictactoe_program, "Camera", FakeCamera):
            program = tictactoe_program.TicTacToeProgram(self.studio)
            self.addCleanup(lambda: program.window.winfo_exists() and program.window.destroy())
            for _ in range(14):
                self.root.update()
                sleep(0.05)
            self.assertEqual(opened, [], "the old camera still has the device")
            self.studio.camera_closing = None
            for _ in range(24):
                self.root.update()
                sleep(0.05)
        self.assertEqual(len(opened), 1)

    def test_a_touch_driver_that_says_the_finger_is_down_again_and_again_does_not_restart_the_hold(self):
        showcase = self.start()
        for _ in range(12):
            showcase.press()                                    # the same finger, reported every half second
            self.now += 0.45
        showcase.tick()
        self.assertEqual(showcase.view()["menu"], "main")

    def test_a_screen_that_flickers_right_from_the_start_still_gets_its_hold(self):
        showcase = self.start()
        for _ in range(8):
            showcase.press()
            self.now += 0.3
            showcase.release()                                  # up for a moment, then down again
            self.now += 0.1
        showcase.press()
        self.now += 2.6
        showcase.tick()
        self.assertEqual(showcase.view()["menu"], "main")

    def test_tapping_again_and_again_never_opens_the_menu(self):
        showcase = self.start()
        for _ in range(30):
            showcase.press()
            self.now += 0.1
            showcase.release()
            self.now += 0.5
            showcase.tick()
        self.assertIsNone(showcase.view()["menu"])

    def test_the_finger_that_opened_the_menu_cannot_press_a_button_until_it_comes_up(self):
        showcase = self.start()
        showcase.press()
        self.now += 5.1
        showcase.tick()
        self.assertEqual(showcase.view()["menu"], "main")
        self.assertFalse(showcase.menu_touchable(), "the finger is still down")
        showcase.release()
        self.assertTrue(showcase.menu_touchable())

    def test_the_screen_shows_a_ring_under_the_finger_and_a_sliding_finger_keeps_holding(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        screen = showcase.screen
        screen.win.geometry("1024x600+0+0")
        self.root.update()
        screen.raw.event_generate("<ButtonPress-1>", x=100, y=100)
        self.root.update()
        self.now += 2
        screen.raw.event_generate("<B1-Motion>", x=110, y=104)   # the finger slides a little: the same hold
        self.root.update()
        screen.draw()
        arcs = [item for item in screen.raw.find_withtag("dyn") if screen.raw.type(item) == "arc"]
        self.assertTrue(arcs, "a ring fills round the finger")
        self.now += 3.2
        screen.draw()
        self.assertEqual(showcase.view()["menu"], "main")

    def test_really_letting_go_ends_the_hold(self):
        showcase = self.start()
        showcase.press()
        self.now += 2
        showcase.release()
        self.now += 1.5
        showcase.tick()
        self.assertIsNone(showcase.view()["hold"])
        self.assertIsNone(showcase.view()["menu"])
        self.now += 5
        showcase.tick()
        self.assertIsNone(showcase.view()["menu"])

    def test_a_long_press_that_the_touch_driver_turns_into_a_right_click_opens_the_menu_too(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        showcase.screen.win.geometry("1024x600+0+0")
        self.root.update()
        showcase.screen.raw.event_generate("<ButtonPress-3>", x=50, y=50)
        self.root.update()
        self.assertEqual(showcase.view()["menu"], "main")

    def test_the_program_clock_goes_on_after_a_turn_of_it_goes_wrong(self):
        program = self.program(A3_MAT)
        calls = []
        program._tick_once = lambda: (_ for _ in ()).throw(RuntimeError("boom"))
        program.window.after = lambda ms, function: calls.append((ms, function))
        with mock.patch("traceback.print_exc"):
            program._tick()
        self.assertEqual(calls[0][0], 65, "it was set to run again")

    def test_every_page_of_the_screen_draws(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        screen = showcase.screen
        screen.win.geometry("1024x600+0+0")
        self.root.update()
        showcase.state = "attract"
        pages = [("start", {}), ("attract", {}), ("mat", {}), ("player", {"human": X, "dobot": O}), ("dobot", {"human": X, "dobot": O}),
                 ("settle", {"human": X, "dobot": O}), ("over", {"result": "player"}), ("over", {"result": "dobot"}),
                 ("over", {"result": "draw"}), ("reset", {}), ("fault", {})]
        for rotation, state, extra in [(rotation, *page) for rotation in (90, 0) for page in pages]:
            showcase.rotation = rotation
            with self.subTest(rotation=rotation, state=state, **extra):
                showcase.state = state
                showcase.board = WIN_FOR_X
                showcase.chosen = 4
                showcase.over_since = self.now
                showcase.reset_total, showcase.reset_done = 5, 2
                for name, value in extra.items():
                    setattr(showcase, name, value)
                screen.key = None
                screen.draw()
                self.assertTrue(screen.canvas.find_all(), "something was drawn")
        showcase.state, showcase.menu = "attract", "main"
        screen.draw()
        self.assertGreaterEqual(len(screen.buttons), 5)
        showcase.menu = "confirm"
        screen.draw()
        self.assertEqual(len(screen.buttons), 2)
        showcase.menu = None
        showcase.press_at = self.now - 3
        screen.draw()
        self.assertIsNotNone(showcase.view()["hold"])

    def test_touching_a_menu_button_on_the_screen_does_what_it_says(self):
        from dobot_studio.showcase import Showcase

        program = self.program(A3_MAT)
        showcase = Showcase(program, clock=lambda: self.now, screen=True)
        program.showcase = showcase
        self.addCleanup(showcase.stop)
        screen = showcase.screen
        screen.win.geometry("1024x600+0+0")
        self.root.update()
        showcase.state, showcase.menu = "attract", "main"
        screen.draw()
        x0, y0, x1, y1, _ = screen.buttons[3]                     # Difficulty
        before = showcase.level
        self.assertEqual(screen.canvas.rotation, 90, "the showcase starts in portrait")
        # the picture is turned on the glass, so the button is touched where the glass shows it
        glass_x, glass_y = screen.canvas.to_glass((x0 + x1) / 2, (y0 + y1) / 2)
        screen._press(SimpleNamespace(x=glass_x, y=glass_y))
        self.assertNotEqual(showcase.level, before)
        self.assertEqual(showcase.menu, "main", "the menu stays open")


if __name__ == "__main__":
    unittest.main()
