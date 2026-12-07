"""Showcase mode: a full-screen game against the Dobot that looks after itself.

Once the mat is set up, the Dobot sits at its resting place and the screen invites someone to touch it. The screen then
says "move a piece to start", and the camera
only has to see *which circle on the mat got covered*. That is the player's move, wherever on the circle the piece
landed, and the Dobot replies with the opposite mark. While it moves the screen is red, and it turns green when it is
the player's turn again. At the end a trophy, a sad face or a draw is shown, a touch (or five seconds) has the Dobot put
the pieces back, and the game is ready for the next person.

A showcase is not careful in the way a lesson is. It never waits for the mat to be clear of hands and it does not stop
to ask: it goes by the clock, and by what the camera sees on the circles. Staff get to the setup by holding the screen
for ten seconds.

This file is the rules and the clock. The picture is drawn by ``showcase_screen``.
"""
import tkinter as tk
from time import monotonic

from .tictactoe import CELLS, EMPTY, LEVELS, MEDIUM, O, X, outcome, robot_move, tidy_plan, winning_line, with_move
from .tictactoe_vision import PIECE

HOLD_SHOW, HOLD_MENU = 3.0, 10.0      # seconds: the bar appears after the first, and the staff menu opens at the second
TAP_SECONDS = 0.6                     # a touch shorter than this is a tap
MOVE_STABLE = 0.9                     # the covered circle must stay covered this long to be a move and not a hand passing over
THINK_SECONDS = 1.2                   # the Dobot is seen to think before it moves
SETTLE_SECONDS = 3.0                  # after it sets a piece down, the longest it waits for the camera to see it there
SETTLE_MINIMUM = 0.6
AUTO_RESET_SECONDS = 5                # the end screen counts down from this and then resets by itself
START_WAIT = 4.0
IDLE_SECONDS = 60.0                   # "move a piece" waits this long for a move, then the welcome screen comes back
FRESH = 1.0                           # a camera reading older than this is not used


class Showcase:
    def __init__(self, program, clock=monotonic, screen=True):
        self.p = program
        self.clock = clock
        self.level = getattr(program.studio, "tictactoe_showcase_level", MEDIUM)
        self.state = "start"
        self.board, self.human, self.dobot = EMPTY, None, None
        self.chosen = self.target = self.source = None
        self.message, self.hint = "", ""
        self.candidate, self.candidate_since = None, 0.0
        self.baseline = None                  # the banks as they were before a piece was picked up
        self.think_until = self.settle_until = self.settle_from = None
        self.retries = 0
        self.waiting_since = 0.0              # when "move a piece to start" came up
        self.moves, self.current, self.working = [], None, False
        self.reset_total = self.reset_done = 0
        self.result, self.over_since = None, None
        self.press_at, self.menu = None, None
        self.deadline = float("inf")        # until the arm is at its resting place
        self.later = None                     # something to do when the arm has finished the move it is making
        self.stopped = False
        self.screen = None
        if screen:
            from .showcase_screen import ShowcaseScreen

            self.screen = ShowcaseScreen(self)

    # ---- starting and stopping
    @property
    def running(self):
        return not self.stopped

    def begin(self):
        """Take the arm to its resting place, then wait for the first move."""
        p = self.p
        self.menu, self.later = None, None
        self.deadline = float("inf")
        self._enter("start", "Getting the Dobot ready…")
        if not p.studio.robot or not p.studio.homed:
            self.fault("The Dobot is not connected and homed. A teacher needs to set it up.")
            return
        try:
            p._check_setup()
        except ValueError as error:
            self.fault(f"The setup is not finished. {error}")
            return
        if self.screen:
            self.screen.show()
        self._put_setup_away()
        if not p._rest_first(self._after_rest):
            self._after_rest()

    def _put_setup_away(self):
        """The program's own window (the Setup tab and the rest) is hidden: it comes back only from the staff menu."""
        try:
            self.p.window.withdraw()
        except tk.TclError:
            pass

    def _bring_setup_back(self):
        try:
            self.p.window.deiconify()
            self.p.window.lift()
        except tk.TclError:
            pass

    def _after_rest(self):
        if self.state == "start":
            self.deadline = self.clock() + START_WAIT

    def stop(self):
        if self.stopped:
            return
        self.stopped = True
        self._bring_setup_back()
        if self.screen:
            self.screen.close()
            self.screen = None
        if getattr(self.p, "showcase", None) is self:
            self.p.showcase = None

    def _enter(self, state, message="", hint=""):
        self.state, self.message, self.hint = state, message, hint

    def fault(self, message):
        self.think_until = self.settle_until = None
        self.working = False
        self._enter("fault", "The Dobot needs a hand", message)

    def interrupted(self):
        """The program was stopped (Esc, the camera dropped, ...)."""
        if self.state not in ("fault", "away"):
            self.fault("The Dobot was stopped. A teacher needs to check the mat and the arm.")

    # ---- the camera: which circles are covered
    def _fresh(self):
        occupied = self.p.occupied
        if occupied is None or monotonic() - self.p.analysed > FRESH or getattr(self.p, "camera_unsure", False):
            return None                           # (the camera is also not trusted for the moment after it was moved)
        return occupied

    def _banks(self):
        """Which bank slots hold a piece right now, as the camera sees them (None if it cannot be trusted)."""
        occupied = self._fresh()
        return None if occupied is None else tuple(occupied.reserve)

    def _covered(self):
        occupied = self._fresh()
        if occupied is None:
            return None
        return {index for index, value in enumerate(occupied.board) if value == PIECE}

    # ---- one step of the clock
    def tick(self, now=None):
        if self.stopped:
            return
        now = self.clock() if now is None else now
        if self.press_at is not None and not self.menu and now - self.press_at >= HOLD_MENU:
            self.press_at, self.menu = None, "main"
        if self.later is not None and not self.p.busy:
            action, self.later = self.later, None
            action()
            if self.stopped:
                return
        if self.menu or self.state == "away" or self.later is not None:
            return
        getattr(self, f"_tick_{self.state}")(now)

    def _tick_start(self, now):
        if self.p.busy:
            return
        if self._fresh() is not None or now >= self.deadline:
            self._to_welcome()

    def _clear_game(self):
        self.board, self.human, self.dobot = EMPTY, None, None
        self.chosen = self.target = self.result = None
        self.candidate = None
        self.think_until = self.settle_until = None
        self.retries = 0

    def _to_welcome(self):
        """The screensaver: it waits for someone to touch the screen."""
        self._clear_game()
        self.baseline = self._banks()
        self._enter("welcome", "Touch the screen to play", "Then move one of your pieces onto the board.")

    def _to_attract(self):
        """Someone touched the screen: now the screen asks them to move a piece."""
        self._clear_game()
        self.baseline = self._banks()
        self.waiting_since = self.clock()
        self._enter("attract", "Move a piece to start the game",
                    "Pick up one of your pieces and put it on the board.")

    def _tick_welcome(self, now):
        pass

    def _tick_attract(self, now):
        self._watch_player(now)
        if self.state == "attract" and self.candidate is None and now - self.waiting_since >= IDLE_SECONDS:
            self._to_welcome()

    def _tick_player(self, now):
        self._watch_player(now)

    def _watch_player(self, now):
        """The player's move is the one circle of the board that has newly been covered, and stays covered."""
        occupied = self._fresh()
        if occupied is None:
            self.candidate = None
            self.hint = "Waiting for the camera…"
            return
        covered = {index for index, value in enumerate(occupied.board) if value == PIECE}
        known = {index for index, mark in enumerate(self.board) if mark}
        new = covered - known
        ready = ("Pick up one of your pieces and put it on the board." if self.state == "attract"
                 else "Move one of your pieces onto the board.")
        if not new:
            self.candidate = None
            self.baseline = tuple(occupied.reserve)      # nothing is happening: this is how the banks look before a pick
            self.hint = ready
        elif len(new) > 1:
            self.candidate = None
            self.hint = ("Put every piece back in its bank, then move one piece to start." if self.state == "attract"
                         else "Move just one piece at a time.")
        else:
            cell, = new
            self.hint = "Got it! Hold on…"
            if self.candidate != cell:
                self.candidate, self.candidate_since = cell, now
            elif now - self.candidate_since >= MOVE_STABLE:
                self._player_moved(cell, tuple(occupied.reserve))

    def _player_moved(self, cell, reserve):
        if self.human is None:
            self._choose_marks(reserve)
        self.candidate = None
        self.board = with_move(self.board, cell, self.human)
        if outcome(self.board):
            self._finish()
        else:
            self._dobot_turn()

    def _choose_marks(self, reserve):
        """The player plays whichever mark they took from its bank. The Dobot plays the opposite one."""
        layout = self.p.layout
        human = self.p.player_choice.get()
        if self.baseline and layout.cross_bank != layout.nought_bank:
            taken = {mark: sum(1 for slot, before, now in zip(layout.reserve, self.baseline, reserve)
                               if before == PIECE and now != PIECE and slot in layout.bank(mark)) for mark in (X, O)}
            if taken[X] != taken[O]:
                human = X if taken[X] > taken[O] else O
        self.human = human if human in (X, O) else X
        self.dobot = O if self.human == X else X

    # ---- the Dobot's turn
    def _dobot_turn(self):
        self.chosen = robot_move(self.board, self.dobot, self.level)
        self.think_until = self.clock() + THINK_SECONDS
        self._enter("dobot", "Dobot's turn", "Do not go near the board.")

    def _tick_dobot(self, now):
        if self.p.busy or self.think_until is None or now < self.think_until:
            return
        self.think_until = None
        self._place()

    def _place(self):
        p, layout = self.p, self.p.layout
        occupied = self._fresh()
        reserve = tuple(occupied.reserve) if occupied is not None else self.baseline
        bank = layout.bank(self.dobot)
        slot = next((name for name, value in zip(layout.reserve, reserve or ()) if name in bank and value == PIECE), None)
        if slot is None:
            self.fault(f"The Dobot has run out of {self.dobot} pieces. A teacher needs to reload its bank.")
            return
        self.source, self.working = slot, True
        pick, drop, rest = (p.poses[name] for name in (slot, CELLS[self.chosen], "Rest"))
        p._job("place", lambda: p._carry_out(pick, drop, rest))

    def on_place(self, error):
        """The arm finished a piece move (the program passes the result of its job here)."""
        self.working = False
        if error:
            studio = self.p.studio
            studio.homed = False                  # the arm's whereabouts are not known after a failed move
            studio.points.clear()
            self.fault(f"The arm stopped: {error}")
            return
        now = self.clock()
        if self.state == "dobot":
            self.board = with_move(self.board, self.chosen, self.dobot)       # assumed placed, until the camera says not
            self.target = self.chosen
            self.settle_from, self.settle_until = now + SETTLE_MINIMUM, now + SETTLE_SECONDS
            self._enter("settle", "Dobot's turn", "Do not go near the board.")
        elif self.state == "reset":
            cell, _, _ = self.current
            self.board = with_move(self.board, cell, "")
            self.reset_done += 1
            self._reset_next()

    def _tick_settle(self, now):
        """Wait for the camera to see the piece on its circle, but only for so long: a showcase does not stall."""
        if now < self.settle_from:
            return
        covered = self._covered()
        seen = covered is not None and self.target in covered
        if not seen and now < self.settle_until:
            return
        if not seen:
            layout = self.p.layout
            occupied = self._fresh()
            still_in_bank = (occupied is not None and self.source in layout.reserve
                             and occupied.reserve[layout.reserve.index(self.source)] == PIECE)
            self.board = with_move(self.board, self.target, "")
            if still_in_bank and self.retries < 1:     # the piece was never picked up: try once more
                self.retries += 1
                self.think_until = now
                self._enter("dobot", "Dobot's turn", "Do not go near the board.")
                return
        self.retries = 0
        if outcome(self.board):
            self._finish()
        else:
            self._player_turn()

    def _player_turn(self):
        self.candidate, self.baseline = None, self._banks()
        self._enter("player", "Your turn", "Move one of your pieces onto the board.")

    # ---- the end of a game, and putting the pieces back
    def _finish(self):
        winner = outcome(self.board)
        self.result = "draw" if winner == "Draw" else "player" if winner == self.human else "dobot"
        self.over_since = self.clock()
        text = {"player": "You win!", "dobot": "The Dobot wins", "draw": "It's a draw"}[self.result]
        self._enter("over", text, "Touch the screen to reset the board.")

    def remaining(self):
        """Seconds left on the end screen, or None when it is not showing."""
        if self.state != "over":
            return None
        return max(0.0, AUTO_RESET_SECONDS - (self.clock() - self.over_since))

    def countdown(self):
        """Whole seconds left on the end screen, or None when it is not showing."""
        left = self.remaining()
        return None if left is None else max(0, AUTO_RESET_SECONDS - int(self.clock() - self.over_since))

    def _tick_over(self, now):
        if now - self.over_since >= AUTO_RESET_SECONDS:
            self.start_reset()

    def start_reset(self):
        """Have the Dobot put every piece back in its bank. It does not wait for hands to be clear."""
        if self.state != "over":
            return
        p = self.p
        covered = self._covered() or set()
        occupied = p.occupied
        marks = tuple(self.board[index] or ((self.human or X) if index in covered else "") for index in range(9))
        reserve = tuple(occupied.reserve) if occupied is not None else ("",) * len(p.layout.reserve)
        try:
            moves, _ = tidy_plan(p.layout, marks, reserve, self.dobot or O)
        except ValueError as error:
            self.fault(str(error))
            return
        self.moves, self.reset_total, self.reset_done = list(moves), len(moves), 0
        self.board = marks
        if not moves:
            self._to_welcome()
            return
        self._enter("reset", "Resetting the board", "Please keep clear while the Dobot tidies up.")
        self._reset_next()

    def _reset_next(self):
        if not self.moves:
            self.working = False
            self._to_welcome()
            return
        p = self.p
        self.current = self.moves.pop(0)
        cell, _, slot = self.current
        pick, drop, rest = (p.poses[name] for name in (CELLS[cell], slot, "Rest"))
        self.working = True
        p._job("place", lambda: p._carry_out(pick, drop, rest))

    def _tick_reset(self, now):
        if not self.working and not self.p.busy:
            self._reset_next()

    def _tick_fault(self, now):
        pass

    # ---- touching the screen
    def press(self):
        self.press_at = self.clock()

    def release(self):
        held = None if self.press_at is None else self.clock() - self.press_at
        self.press_at = None
        if held is None or held >= TAP_SECONDS or self.menu:
            return
        if self.state == "over":
            self.start_reset()
        elif self.state == "welcome":
            self._to_attract()

    def hold_progress(self):
        """0 to 1 over the last seven seconds of the ten, or None while the bar is not showing."""
        if self.press_at is None or self.menu:
            return None
        held = self.clock() - self.press_at
        if held < HOLD_SHOW:
            return None
        return min(1.0, (held - HOLD_SHOW) / (HOLD_MENU - HOLD_SHOW))

    # ---- the staff menu
    def open_menu(self):
        self.press_at, self.menu = None, "main"

    def close_menu(self):
        self.menu = None

    def ask_reset(self):
        self.menu = "confirm"

    def cycle_level(self):
        self.level = LEVELS[(LEVELS.index(self.level) + 1) % len(LEVELS)]
        self.p.studio.tictactoe_showcase_level = self.level

    def _when_free(self, action):
        """Do ``action`` as soon as the arm has finished the move it is in the middle of (it is never cut short)."""
        self.menu = None
        if self.p.busy:
            self.later = action
            self.think_until = self.settle_until = None
        else:
            action()

    def menu_setup(self):
        """Show the calibrated settings in the setup, for small changes. The showcase comes back when it is done."""
        self._when_free(self._go_away)

    def _go_away(self):
        self.think_until = self.settle_until = None
        self.working = False
        self.moves = []
        self._enter("away", "Setup")
        if self.screen:
            self.screen.hide()
        self.p.adjust_setup()

    def menu_reset(self):
        """Back to the start of the calibration. The setup that was there is kept aside."""
        self._when_free(self._start_again)

    def _start_again(self):
        program = self.p
        self.stop()
        program.reset_setup(keep=True)

    def leave(self):
        """End the showcase and go back to the program's own window."""
        self._when_free(self.stop)

    def escape(self):
        """The Esc key: the screen stops covering the desktop at once, and the showcase ends as soon as the arm is free."""
        if self.stopped:
            return
        if self.screen:
            self.screen.release()
        self._bring_setup_back()
        self.leave()

    def resume(self):
        """Back from the setup: the arm goes to its resting place and the screen waits for a player."""
        if self.state == "away":
            self.begin()

    def retry(self):
        if self.state == "fault":
            self.menu = None
            self.begin()

    # ---- what the screen shows
    def phase(self):
        """What the Dobot is doing right now, for the screen to say: thinking, moving or checking (else None)."""
        if self.state == "dobot":
            return "thinking" if self.think_until is not None or not (self.working or self.p.busy) else "moving"
        if self.state == "settle":
            return "checking"
        return None

    def view(self):
        """Everything the screen needs to draw, as plain data."""
        warning = ""
        if self.state in ("attract", "player", "dobot", "settle") and self._fresh() is None:
            warning = "Waiting for the camera…"
        return {
            "state": "dobot" if self.state == "settle" else self.state, "message": self.message,
            "hint": warning or self.hint, "board": self.board, "chosen": self.chosen if self.state in ("dobot", "settle")
            else None, "line": winning_line(self.board), "human": self.human, "dobot": self.dobot,
            "result": self.result, "countdown": self.countdown(), "remaining": self.remaining(), "progress": (self.reset_done, self.reset_total),
            "hold": self.hold_progress(), "menu": self.menu, "level": self.level,
            "fault": self.state == "fault", "phase": self.phase(),
        }
