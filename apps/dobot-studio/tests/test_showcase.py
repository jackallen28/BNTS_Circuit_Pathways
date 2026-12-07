"""Showcase mode: a full-screen game that looks after itself, and the arm speed it asks for in the setup."""
from time import monotonic, sleep
from types import SimpleNamespace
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
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)
        self.tap(showcase)
        return showcase

    def tap(self, showcase):
        showcase.press()
        self.now += 0.1
        showcase.release()

    def put_down(self, cell, mark=X):
        """The player takes a piece from its bank and puts it on a circle."""
        bank = self.world.layout.bank(mark)
        slot = next(name for name in bank if self.world.reserve[self.world.layout.reserve.index(name)] == mark)
        self.world.reserve[self.world.layout.reserve.index(slot)] = ""
        board = list(self.world.board)
        board[cell] = mark
        self.world.board = board

    # ---- the game
    def test_it_waits_at_the_resting_place_for_a_touch_and_then_asks_for_a_move(self):
        showcase = self.showcase()
        showcase.begin()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)
        self.assertIn("Touch the screen", showcase.view()["message"])
        self.run_for(3)
        self.assertEqual(showcase.state, "welcome", "pieces are ignored until someone touches the screen")
        self.tap(showcase)
        self.assertEqual(showcase.state, "attract")
        self.assertIn("Move a piece", showcase.view()["message"])
        self.assertEqual(self.world.moves, [])

    def test_nobody_moving_a_piece_sends_the_screen_back_to_the_welcome(self):
        from dobot_studio.showcase import IDLE_SECONDS

        showcase = self.start()
        self.run_for(IDLE_SECONDS + 1)
        self.assertEqual(showcase.state, "welcome")

    def test_a_long_press_on_the_welcome_screen_is_not_a_touch_to_begin(self):
        showcase = self.showcase()
        showcase.begin()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)
        showcase.press()
        self.now += 2
        showcase.release()
        self.assertEqual(showcase.state, "welcome")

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
        self.assertTrue(self.run_for(40, lambda: showcase.state == "welcome"), showcase.state)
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
        self.assertTrue(self.run_for(40, lambda: seen.add(showcase.view()["progress"]) or showcase.state == "welcome"))
        self.assertGreater(len(seen), 3)
        self.assertTrue(all(total == 5 for _, total in seen if total))

    # ---- touching the screen
    def test_holding_the_screen_shows_a_bar_after_three_seconds_and_the_menu_after_ten(self):
        showcase = self.start()
        showcase.press()
        self.now += 2.9
        self.assertIsNone(showcase.hold_progress(), "no bar yet")
        self.now += 0.6
        self.assertAlmostEqual(showcase.hold_progress(), 0.0, delta=0.1)
        self.now += 3.5
        self.assertAlmostEqual(showcase.hold_progress(), 0.5, delta=0.1)
        self.now += 3.0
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
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)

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
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)

    def test_minimising_the_setup_window_goes_back_to_the_showcase_too(self):
        showcase = self.start()
        self.program_.adjust_setup = lambda: None
        showcase.open_menu()
        showcase.menu_setup()
        program = self.program_
        program.window.state = lambda *args: "iconic"          # as the window manager reports a minimised window
        program._minimised(SimpleNamespace(widget=program.window))
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)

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

    def test_an_empty_bank_is_reported_and_not_tried(self):
        showcase = self.start()
        self.world.reserve = [X, X, X, X, X] + [""] * 5          # no O pieces left for the Dobot
        self.run_for(0.5)
        self.put_down(4)
        self.assertTrue(self.run_for(10, lambda: showcase.state == "fault"), showcase.state)
        self.assertIn("run out of O", showcase.view()["hint"])
        self.assertEqual(self.world.moves, [])

    def test_stopping_the_program_stops_the_showcase_with_a_message(self):
        showcase = self.start()
        self.program_.stop()
        self.assertEqual(showcase.state, "fault")
        self.assertIn("stopped", showcase.view()["hint"])

    def test_try_again_starts_it_over(self):
        showcase = self.start()
        self.program_.stop()
        showcase.retry()
        self.assertTrue(self.run_for(10, lambda: showcase.state == "welcome"), showcase.state)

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

    # ---- the screen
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
        pages = [("start", {}), ("welcome", {}), ("attract", {}), ("player", {"human": X, "dobot": O}), ("dobot", {"human": X, "dobot": O}),
                 ("settle", {"human": X, "dobot": O}), ("over", {"result": "player"}), ("over", {"result": "dobot"}),
                 ("over", {"result": "draw"}), ("reset", {}), ("fault", {})]
        for state, extra in pages:
            with self.subTest(state=state, **extra):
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
        showcase.press_at = self.now - 6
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
        x0, y0, x1, y1, _ = screen.buttons[2]                     # Difficulty
        before = showcase.level
        screen._press(SimpleNamespace(x=(x0 + x1) / 2, y=(y0 + y1) / 2))
        self.assertNotEqual(showcase.level, before)
        self.assertEqual(showcase.menu, "main", "the menu stays open")


if __name__ == "__main__":
    unittest.main()
