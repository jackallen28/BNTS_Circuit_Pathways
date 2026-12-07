"""A camera-verified physical game and a screen-only demo."""
from dataclasses import asdict, replace
from queue import Empty, SimpleQueue
from threading import Event, Thread
from time import monotonic
import tkinter as tk
from tkinter import messagebox, ttk

from .robot import DEFAULT_PERCENT, MAX_SPEED, SPEED_PERCENT, speeds_for
from .theme import DARK, MUTED, PANEL, PURPLE, WHITE
from .tictactoe import (
    CELLS, EMPTY, HARD, LEVELS, O, STANDARD_MAT, UNKNOWN, X, describe_slot,
    human_change, outcome, robot_move, tidy_plan, winning_line, with_move,
)
from .tictactoe_setup import SetupWizard
from .camera_tune import Tune, apply as apply_tune
from .pieces import Learned, closeup_mark, mat_pieces
from .setup_store import SetupStore
from .tictactoe_vision import (
    DENSITY, PIECE, Position, circle_centres, circle_positions, loupe, lock_view, mat_clear, read_occupancy, read_position,
    rectify, retuned, side_by_side, view_from,
)
from .vision import Camera, TABLETOP

TURN_DELAY = 1.5
THINK_SECONDS = 1.4      # the Dobot is seen to think, after the camera has read the mat and before it moves
VIEW_TIMEOUT = 0.55
# The markers are only a rough reference. They can only raise a warning, and only when all four
# are seen out of place for a good while, which means the camera itself was knocked.
CAMERA_DRIFT_FRAMES = 20
FOLLOW_PX = 1.5            # the markers further than this (in a 640 px picture) from where the registration has them: it moved
FOLLOW_SECONDS = 2.0       # ...and held still there this long: the camera or the mat really did move, so the registration follows
FOLLOW_AREA = (0.5, 2.0)   # a move that makes the mat this much smaller or bigger cannot be followed


class TurnDelay:
    """Time an unchanged position using consecutive clear camera observations."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.position = None
        self.since = self.last = 0.0

    def remaining(self, position, timestamp):
        if position != self.position or timestamp - self.last > VIEW_TIMEOUT:
            self.position = position
            self.since = timestamp
        self.last = timestamp
        return TURN_DELAY - (timestamp - self.since)


def saved_speed(data):
    """The arm speed (percent of its rating) a saved setup asks for. Older setups kept it as a share of a slow base speed,
    where 100 was normal: half of that is about the same movement, and it is then the person's to raise."""
    if "arm_speed" in data:
        return min(SPEED_PERCENT[1], max(SPEED_PERCENT[0], float(data["arm_speed"])))
    old = data.get("speed")
    return DEFAULT_PERCENT if old is None else min(SPEED_PERCENT[1], max(SPEED_PERCENT[0], float(old) / 2))


class TicTacToeProgram:
    def __init__(self, studio):
        self.studio = studio
        self.window = tk.Toplevel(studio.root, bg="#e9eff8", padx=10, pady=10)
        self.window.title("Tic-tac-toe")
        self.window.transient(studio.root)
        self.window.geometry(f"{min(1050, studio.root.winfo_screenwidth()-32)}x"
                             f"{min(680, studio.root.winfo_screenheight()-54)}")
        self.window.minsize(810, 525)
        self.window.protocol("WM_DELETE_WINDOW", self.close)
        self.window.bind("<Escape>", lambda _event: self.stop())
        self.window.bind("<Unmap>", self._minimised)

        self.device = tk.StringVar(value=studio.camera_device.get())
        self.teaching = tk.StringVar(value="")
        self.status = tk.StringVar()
        self.detail = tk.StringVar()
        self.camera_status = tk.StringVar(value="Camera offline")
        self.board = EMPTY
        self.turn = X
        self.human = X
        self.player_choice = tk.StringVar(value=X)
        self.roles = tk.StringVar()
        self.ready = studio.demo
        self.auto_reset = tk.BooleanVar(value=True)
        # The mat has no printed names, so setup shows a map of it. Facing the Dobot turns it 180 degrees.
        self.dobot_side = tk.BooleanVar(value=getattr(studio, "tictactoe_dobot_side", False))
        self.dobot_side.trace_add("write", lambda *_: setattr(studio, "tictactoe_dobot_side", self.dobot_side.get()))
        self.guide_text = tk.StringVar()
        self.guide_key = None
        # The chosen difficulty is kept for the session, so reopening the program remembers it.
        self.level = tk.StringVar(value=getattr(studio, "tictactoe_level", HARD))
        self.level.trace_add("write", lambda *_: setattr(studio, "tictactoe_level", self.level.get()))
        # Resetting: waiting for a still, clear mat (pending), then returning pieces one at a time.
        self.tidy_pending = self.tidying = False
        self.tidy, self.tidy_left = [], 0
        self.poses = {}
        self.reference = self.rectified = self.found = self.feed = self.photo = None
        self.camera_moved, self.drift_frames = False, 0
        self.anchor, self.pending, self.pending_since, self.camera_unsure = None, None, 0.0, False
        self.setup_done = False
        self.wizard = None
        self.latest = self.chosen = self.checking = None
        self.view_clear = False
        self.turn_delay = TurnDelay()
        self.think_until = None
        self.at_rest, self.after_rest = False, None
        self.seen = 0
        self.timestamp = self.analysed = self.deadline = 0
        # How the Pi reads the camera's picture, and what it has been taught about the pieces. The live view is the
        # camera's own picture. They are kept with the rest of the setup (see SetupStore).
        self.tune, self.learned, self.tune_dialog = Tune(), Learned(), None
        # How far past the top of a piece the cup goes to pick it up (mm), and how fast the arm moves (percent).
        self.pick_press = 0.0
        self.speed = tk.DoubleVar(value=DEFAULT_PERCENT)
        self.speed_percent = DEFAULT_PERCENT         # a plain number, because the arm's jobs run on other threads and cannot ask Tk
        self.speed.trace_add("write", self._speed_changed)
        # The setup is saved by itself as it changes. A copy that is already there is not written over until the person
        # has chosen to use it or to start again (see autosave_enabled).
        self.store = SetupStore(studio.training_folder / "tictactoe-setup")
        self.autosave_enabled = not self.store.has()
        self.saved_key = self.saved_source = None
        self.next_save = 0.0
        # Where the empty mat shows each circle to be, measured once from the picture of it. The camera only has to
        # notice what is on or off a circle, so it looks where the circle really is in the picture.
        self.centres, self.centres_for = {}, None
        self.recent = []                  # the last few readings, so a flicker in one frame does not unsettle the view
        self.occupied = None              # which circles have something on them: all the camera needs during a game
        self.reading = None               # what is on each circle, mark by mark: only looked at before a game, for the setup
        self.solo = tk.BooleanVar(value=False)       # the Dobot plays both sides
        self.showcase_mode = tk.BooleanVar(value=False)    # after the setup, go full screen and play whoever steps up
        self.showcase = None                         # the running showcase (see showcase.py), if there is one
        self.solo_game = False
        self.unsteady = ()
        self.camera = self.busy = self.demo_timer = None
        self.camera_epoch = 0
        self.events = SimpleQueue()
        self.abort = Event()

        self._build()
        self.status.set("Your turn. Pick an empty cell." if studio.demo else
                        "Follow the steps on the Setup tab to get the mat and the arm ready.")
        self._render()
        self.window.after(65, self._tick)
        self.camera_tries = 0
        if not studio.demo:
            self.window.after(400, self._autostart_camera)   # nobody should have to press Start camera

    def _autostart_camera(self):
        """Open the overhead camera as the program opens. If it is not ready (the last one is still closing, or it
        failed to open), try again a few times before leaving it to the Start camera button."""
        try:
            if not self.window.winfo_exists() or self.camera is not None or self.studio.demo:
                return
            if self.busy or self.checking or not self.device.get().strip():
                return
            if self.camera_tries >= 6:
                return
            self.camera_tries += 1
            if self.studio.camera_closing is not None:
                self.window.after(500, self._autostart_camera)
                return
            self.toggle_camera()
        except tk.TclError:
            pass

    def _build(self):
        ui = self.studio
        header = tk.Frame(self.window, bg="#dce9f6", padx=11, pady=6)
        header.pack(fill="x", pady=(0, 7))
        ui._label(header, "Tic-tac-toe", size=16, fg=PURPLE, weight="bold",
                  bg="#dce9f6").pack(side="left")
        ui._label(header, "DEMO" if ui.demo else "USB SUCTION", size=9,
                  fg=MUTED, bg="#dce9f6").pack(side="left", padx=8)
        self.done_button = ui._button(header, "Done", self.close)
        self.done_button.pack(side="right")
        if ui.demo:
            ui._button(header, "Set up USB arm", self.setup_usb).pack(side="right", padx=5)

        main = tk.Frame(self.window, bg="#e9eff8")
        main.pack(fill="both", expand=True)
        main.columnconfigure(0, weight=1)
        main.rowconfigure(0, weight=1)
        self.views = ttk.Notebook(main)
        self.views.grid(row=0, column=0, sticky="nsew", padx=(0, 8))

        game = tk.Frame(self.views, bg=DARK)
        self.game = tk.Canvas(game, width=405, height=330, bg=DARK, highlightthickness=0)
        self.game.pack(fill="both", expand=True)
        self.game.bind("<Configure>", lambda _event: self._draw_game())
        self.game.bind("<Button-1>", self._click_game)
        self.views.add(game, text="Game board")

        if not ui.demo:
            overhead = tk.Frame(self.views, bg=DARK)
            self.preview = tk.Canvas(overhead, bg=DARK, highlightthickness=0)
            self.preview.pack(fill="both", expand=True)
            self.preview.bind("<Configure>", lambda _event: self._draw_camera())
            self.views.add(overhead, text="Overhead camera")
            self.views.select(overhead)

        panels = tk.Frame(main, bg="#e9eff8")
        panels.grid(row=0, column=1, sticky="nsew")
        # Setup and Match are tabs on hardware, so each fits a small screen.
        match_parent = panels
        if not ui.demo:
            self.side_tabs = ttk.Notebook(panels)
            self.side_tabs.pack(fill="both", expand=True)
            setup_tab, self.match_tab = (tk.Frame(self.side_tabs, bg="#e9eff8", padx=2, pady=4) for _ in range(2))
            self.side_tabs.add(setup_tab, text="Setup")
            self.side_tabs.add(self.match_tab, text="Match")
            match_parent = self.match_tab
            self.wizard = SetupWizard(self, setup_tab)

        pane, body = ui._pane(match_parent, "Match")
        pane.pack(fill="x", pady=(0, 7))
        choose = tk.Frame(body, bg=PANEL)
        choose.pack(fill="x", pady=(0, 5))
        ui._label(choose, "Play as", size=9, fg=MUTED).pack(side="left")
        self.symbol_picker = ttk.Combobox(choose, textvariable=self.player_choice, values=(X, O),
                                          state="readonly", width=4)
        self.symbol_picker.pack(side="right")
        self.symbol_picker.bind("<<ComboboxSelected>>", self._pick_symbol)
        level = tk.Frame(body, bg=PANEL)
        level.pack(fill="x", pady=(0, 5))
        ui._label(level, "Dobot difficulty", size=9, fg=MUTED).pack(side="left")
        self.level_picker = ttk.Combobox(level, textvariable=self.level, values=LEVELS,
                                         state="readonly", width=7)
        self.level_picker.pack(side="right")
        self.solo_check = tk.Checkbutton(body, text="The Dobot plays itself (both sides)", variable=self.solo,
                                         command=self._render, bg=PANEL, activebackground=PANEL, fg=DARK,
                                         font=ui.theme.font(9), anchor="w", borderwidth=0, highlightthickness=0)
        self.solo_check.pack(fill="x", pady=(0, 5))
        ui._label(body, textvariable=self.roles, size=10, weight="bold",
                  fg=PURPLE).pack(fill="x")
        ui._label(body, textvariable=self.detail, size=9, fg=MUTED, wraplength=245,
                  justify="left").pack(fill="x", pady=(5, 6))
        self.new_button = ui._button(body, "New game", self.new_game)
        self.new_button.pack(fill="x")
        self.reset_button = ui._button(body, "Reset board", self.reset_board)
        self.reset_button.pack(fill="x", pady=(5, 0))
        self.cleared_button = ui._button(body, "I cleared the board by hand", self.cleared_by_hand)
        self.cleared_button.pack(fill="x", pady=(5, 0))
        tk.Checkbutton(body, text="Reset the board after each game", variable=self.auto_reset,
                       bg=PANEL, activebackground=PANEL, fg=DARK, font=ui.theme.font(9),
                       anchor="w", borderwidth=0, highlightthickness=0).pack(fill="x", pady=(6, 0))
        if not ui.demo:
            tk.Checkbutton(body, text="Showcase mode (full screen, touch to play)", variable=self.showcase_mode,
                           bg=PANEL, activebackground=PANEL, fg=DARK, font=ui.theme.font(9), anchor="w",
                           borderwidth=0, highlightthickness=0).pack(fill="x", pady=(6, 0))
            self.showcase_start = ui._button(body, "Start the showcase", self.start_showcase, "Purple")
            self.showcase_start.pack(fill="x", pady=(5, 0))
            self.release_button = ui._button(body, "Release suction", self.release)
            self.release_button.pack(fill="x", pady=(5, 0))
            speed = tk.Frame(body, bg=PANEL)
            speed.pack(fill="x", pady=(6, 0))
            self.speed_text = tk.StringVar()
            ui._label(speed, textvariable=self.speed_text, size=9, fg=MUTED).pack(side="left")
            self.speed_scale = ttk.Scale(speed, from_=SPEED_PERCENT[0], to=SPEED_PERCENT[1], variable=self.speed, length=110)
            self.speed_scale.pack(side="right")
            self.speed.trace_add("write", lambda *_: self.speed_text.set(self.speed_label()))
            self.speed_text.set(self.speed_label())

        footer = tk.Frame(self.window, bg="#dce9f6", padx=8, pady=4)
        # Packed first, so the status and Stop button always keep their space on a small screen.
        footer.pack(fill="x", pady=(6, 0), side="bottom", before=main)
        ui._label(footer, textvariable=self.status, size=9, bg="#dce9f6", wraplength=680,
                  justify="left").pack(side="left", fill="x", expand=True)
        self.stop_button = ui._button(footer, "Stop  ·  Esc", self.stop, "Stop")
        self.stop_button.pack(side="right")

    def _build_guide(self, parent):
        """The map of the mat: names the circle being worked on, and a circle can be clicked to choose it."""
        ui = self.studio
        self.guide = tk.Canvas(parent, width=245, height=150, bg="#f6faff", highlightthickness=1,
                               highlightbackground="#bcd0e2")
        self.guide.pack(fill="both", expand=True, pady=(2, 0))
        self.guide.bind("<Configure>", lambda _event: self._draw_guide(force=True))
        self.guide.bind("<Button-1>", self._guide_click)
        tk.Checkbutton(parent, text="View from the Dobot’s side", variable=self.dobot_side,
                       command=lambda: self._draw_guide(force=True), bg=PANEL, activebackground=PANEL,
                       fg=DARK, font=ui.theme.font(9), anchor="w", borderwidth=0,
                       highlightthickness=0).pack(fill="x", pady=(2, 0))
        return self.guide

    @property
    def calibration(self):
        return self.wizard.calibration if self.wizard else None

    @property
    def dobot(self):
        return O if self.human == X else X

    @property
    def mover(self):
        """The mark the Dobot is moving for: its own against a person, or whoever's turn it is when it plays itself."""
        return self.turn if self.solo_game else self.dobot

    def _two_banks(self):
        return self.layout.cross_bank != self.layout.nought_bank

    @property
    def layout(self):
        view = self.reference or self.rectified
        return view.layout if view is not None else STANDARD_MAT

    @property
    def teach_order(self):
        return (*self.layout.positions, "Park")

    def _pick_symbol(self, _event=None):
        if self.studio.demo and self.board == EMPTY:
            self.new_game()
        self._render()

    def setup_usb(self):
        self.close()
        if self.studio.workcell is None:
            self.studio.show_connect()

    def start_showcase(self):
        """Go full screen and play whoever steps up to the mat. Staff come back with a ten second hold on the screen."""
        if self.studio.demo or self.busy or self.checking or self.ready or self.tidy_pending or self.tidying:
            return
        if self.showcase is not None:
            self.showcase.resume()               # back from the setup
            return
        try:
            self._check_setup()
        except ValueError as error:
            self.status.set(f"The showcase needs the setup finished first. {error}")
            return
        if not self._two_banks():
            self.status.set("The showcase needs a mat with an X bank and an O bank, so the player takes the piece they like.")
            return
        from .showcase import Showcase

        self.showcase_mode.set(True)
        self.showcase = Showcase(self)
        self.showcase.begin()
        self._render()

    def adjust_setup(self):
        """Show the calibrated setup, for small changes. The showcase comes back from the Back to the game button."""
        self.window.deiconify()
        self.window.lift()
        self.window.focus_force()
        if self.wizard is None:
            return
        self.side_tabs.select(0)                 # the Setup tab
        self.wizard.jump(4)
        self.status.set("Showcase paused. Nudge anything that is off, then choose Back to the game.")

    def _job(self, name, action):
        if self.busy:
            return
        self.busy = name
        self.at_rest = False                  # until a job that ends at the resting place says it has
        self.abort.clear()

        def run():
            try:
                self.events.put((name, action(), None))
            except Exception as error:
                self.events.put((name, None, error))

        Thread(target=run, name=f"tictactoe-{name}", daemon=True).start()
        self._render()

    def toggle_camera(self):
        if self.busy or self.checking:
            return
        if self.camera:
            self.camera.close()
            self.studio.camera_closing = self.camera
            self.camera_epoch += 1
            self.camera = self.feed = self.rectified = self.found = self.latest = None
            self.ready = False
            self.view_clear = False
            self.turn_delay.reset()
            self.camera_status.set("Camera stopped. Resume with a new game.")
        elif self.device.get().strip() and not self.studio.camera_closing:
            self.camera_epoch += 1
            epoch = self.camera_epoch
            self.camera = Camera(self.device.get().strip(), TABLETOP, self.studio.models,
                                 lambda error: self.events.put(("camera", epoch, error)), high_definition=True)
            self.timestamp = self.analysed = 0
            self.camera_status.set("Opening the overhead camera…")
        self._render()
        self._draw_camera()

    def capture_empty(self):
        """Lock the camera's view of the mat. The corner markers are only used to find it this once."""
        if self.busy or self.checking or self.ready:
            return
        if self.found is None or monotonic() - self.analysed > VIEW_TIMEOUT:
            self.status.set("Wait until all four markers are visible.")
            return
        if not messagebox.askokcancel("Capture the empty mat", "Remove all pieces and take your hands off the mat. "
                                      "Keep the arm out of the camera's view.", parent=self.window):
            return
        if self.found is None or monotonic() - self.analysed > VIEW_TIMEOUT:
            self.status.set("Show all four mat markers again.")
            return
        if not self.autosave_enabled:
            self.begin_new_setup()              # a saved setup is put aside, not written over
        if self.reference is not None and self.reference.layout is not self.found.layout:
            self.poses.clear()                  # a different mat. The same mat keeps its arm setup.
        self.reference = self.found
        self.camera_moved, self.drift_frames = False, 0
        self.anchor, self.pending, self.pending_since, self.camera_unsure = None, None, 0.0, False
        self.latest = None
        self.view_clear = False
        self.seen = 0
        self.status.set("Empty mat captured. Go on to the next step.")
        self._render()

    # ---- the arm's speed, and how far it goes down to pick
    def _speed_changed(self, *_):
        try:
            self.speed_percent = float(self.speed.get())
        except (tk.TclError, ValueError):
            pass

    def speeds(self):
        """(slow, quick) in mm per second: for going down to a piece and up, and for the legs between."""
        return speeds_for(self.speed_percent)

    def speed_label(self):
        try:
            percent = min(SPEED_PERCENT[1], max(SPEED_PERCENT[0], float(self.speed.get())))
        except (tk.TclError, ValueError):
            percent = self.speed_percent
        return f"Arm speed {percent:.0f}% ({MAX_SPEED * percent / 100:.0f} mm/s)"

    # ---- the setup, kept on disk
    def snapshot(self):
        """Everything about the setup that is worth keeping, as plain data. None when there is nothing yet."""
        wizard = self.wizard
        if wizard is None or (self.reference is None and not wizard.touched):
            return None
        calibration = wizard.calibration
        data = {
            "layout": self.layout.label,
            "touched": {name: list(pose.wire()) for name, pose in wizard.touched.items()},
            "mode": wizard.mode.get(), "accepted": wizard.accepted, "lock_height": bool(wizard.lock_height.get()),
            "print_mm": wizard.print_mm.get(), "rest_shift": list(wizard.rest_shift),
            "adjustments": {name: list(shift) for name, shift in (calibration.adjustments if calibration else {}).items()},
            "piece_height": calibration.piece_height if calibration else None,
            "pick_press": self.pick_press, "arm_speed": float(self.speed.get()),
            "tune": asdict(self.tune), "learned": self.learned.to_data(),
            "dobot_side": bool(self.dobot_side.get()), "level": self.level.get(), "human": self.player_choice.get(),
            "auto_reset": bool(self.auto_reset.get()), "setup_done": self.setup_done, "solo": bool(self.solo.get()),
            "showcase": bool(self.showcase_mode.get()),
            "step": wizard.step, "furthest": wizard.furthest,
        }
        if getattr(self.reference, "source", None) is not None:
            data["reference"] = {"matrix": [list(map(float, row)) for row in self.reference.matrix],
                                 "corners": [list(map(float, point)) for point in self.reference.corners],
                                 "layout": self.reference.layout.label}
        return data

    def autosave(self, force=False):
        """Write the setup if it has changed, at most about once a second. Returns True if it wrote."""
        import json

        if not self.autosave_enabled or self.wizard is None or self.studio.demo:
            return False
        now = monotonic()
        if not force and now < self.next_save:
            return False
        self.next_save = now + 1.0
        try:
            data = self.snapshot()
            key = None if data is None else json.dumps(data, sort_keys=True)
        except (AttributeError, TypeError, ValueError):
            return False
        if data is None:
            return False
        if key == self.saved_key:
            return False
        source = getattr(self.reference, "source", None)
        image = None
        if source is not None and source is not self.saved_source:
            from PIL import Image

            image = Image.fromarray(source)
        try:
            self.store.save({**data, "saved_at": __import__("time").time()}, image)
        except (OSError, ValueError, TypeError) as error:       # saving must never stop the game
            self.camera_status.set(f"The setup could not be saved: {error}")
            return False
        self.saved_key, self.saved_source = key, source
        return True

    def begin_new_setup(self):
        """Start a new setup: a saved one that is there is put aside, not written over, and saving carries on."""
        if self.store.has():
            self.store.keep_backup()
        self.autosave_enabled = True

    def restore(self, which="latest"):
        """Bring back a saved setup. Returns a sentence about it, or raises ValueError if it cannot be used."""
        import numpy as np
        from PIL import Image

        from .tictactoe import MAT_LAYOUTS

        loaded = self.store.load(which)
        if loaded is None:
            raise ValueError("There is no saved setup to use.")
        data, image = loaded
        layout = next((candidate for candidate in MAT_LAYOUTS if candidate.label == data.get("layout")), None)
        if layout is None or "reference" not in data or image is None:
            raise ValueError("The saved setup is not complete. Set it up again.")
        wizard = self.wizard
        self.tune = Tune(**data["tune"]).clamped()
        source = np.asarray(Image.open(image).convert("RGB")).copy()
        reference = data["reference"]
        self.reference = view_from(source, np.array(reference["matrix"], float), np.array(reference["corners"], np.float32),
                                   layout, self.tune)
        self.camera_moved, self.drift_frames = False, 0
        self.anchor, self.pending, self.pending_since, self.camera_unsure = None, None, 0.0, False
        self.latest, self.seen, self.view_clear = None, 0, False
        self.learned = Learned.from_data(data["learned"])
        self.pick_press = float(data.get("pick_press", 0.0))
        # Setups saved before the speed was a share of the arm's rating kept it as a percentage of a slow base speed (100 was
        # normal). Half of that is about the same movement, and it is then the person's to raise.
        self.speed.set(saved_speed(data))
        self.dobot_side.set(bool(data.get("dobot_side", False)))
        self.level.set(data.get("level", self.level.get()))
        self.player_choice.set(data.get("human", X))
        self.auto_reset.set(bool(data.get("auto_reset", True)))
        self.solo.set(bool(data.get("solo", False)))
        self.showcase_mode.set(bool(data.get("showcase", False)))
        wizard.load(data, layout)
        self.poses = wizard.calibration.poses() if wizard.calibration else {}
        self.setup_done = bool(data.get("setup_done")) and wizard.calibration is not None
        self.autosave_enabled = True
        self.saved_key, self.saved_source = None, None
        self.autosave(force=True)
        self._draw_camera()
        self._render()
        return f"The setup saved {self.store.when(which)} is back. The mat, camera and arm must not have been moved since."

    def reset_setup(self, keep):
        """Throw the setup away and begin again. ``keep`` leaves the saved copy aside so it can still be used."""
        if self.busy or self.checking:
            return
        if keep:
            self.store.keep_backup()
        else:
            self.store.discard("latest")
        studio = self.studio
        self.autosave_enabled = False
        self.close()
        if studio.workcell is None:
            studio.root.after(300, lambda: studio.open_program("tictactoe"))

    # ---- how the Pi reads the picture, and what it has been taught
    def set_tune(self, tune):
        """Change the adjustments the Pi reads the picture through. The picture people see is not touched."""
        self.tune = tune.clamped()
        self.found, self.reference, self.rectified = (retuned(view, self.tune) for view in
                                                       (self.found, self.reference, self.rectified))
        self.latest, self.seen, self.view_clear = None, 0, False
        self._draw_camera()

    def teach_piece(self, mark, kind):
        """Show the camera one picture of an X or an O. Returns what it learned, in words."""
        import numpy as np

        if self.feed is None or self.studio.demo:
            raise ValueError("Start the overhead camera first.")
        if kind == "close":
            mask = closeup_mark(apply_tune(np.asarray(self.feed), self.tune))
            if mask is None:
                raise ValueError("I cannot find a piece in the picture. Hold one piece under the camera, on a dark "
                                 "surface such as one of the mat's black circles, so that it fills most of the picture.")
            self.learned.add(mark, [mask], "close")
            found = 1
        else:
            view = self.rectified
            if self.reference is None or view is None or view.layout is not self.reference.layout:
                raise ValueError("Capture the empty mat first, with the camera in its place.")
            if self.camera_moved:
                raise ValueError("The camera has moved. Capture the empty mat again.")
            pieces = mat_pieces(view, self.reference, view.layout, self.centres)
            if not pieces:
                raise ValueError(f"I cannot see any pieces on the mat. Put only {mark} pieces on it, centred on their circles.")
            self.learned.add(mark, [mask for mask, _ in pieces if mask is not None], "distance", [lab for _, lab in pieces])
            found = len(pieces)
        self.latest, self.seen, self.view_clear = None, 0, False
        colour = " It learned their colour too." if kind == "distance" else ""
        if kind == "distance" and self.learned.colours_ready():
            colour = " Their colour tells X from O."
        return f"Learned from {found} {mark} piece{'s' if found != 1 else ''}.{colour}"

    def open_tune(self):
        from .tune_dialog import TuneDialog

        if self.tune_dialog and self.tune_dialog.window.winfo_exists():
            self.tune_dialog.window.lift()
            return
        self.tune_dialog = TuneDialog(self)

    def _watch_camera(self):
        """Keep the registration on the mat if the camera or the mat gets moved, as long as all four markers are in view.

        The empty mat was captured through the markers' places at that time. If the markers are now somewhere else, and
        stay there, the registration follows them (``anchor``), so the circles, the reference dots on the camera picture
        and the readings all move with the mat. Only times when all four markers are seen count, so the arm passing in
        front of a marker cannot cause it, and a marker read out of place for a moment is ignored.

        What it cannot do is tell a camera that moved from a mat that moved. The arm's points are in the arm's own
        coordinates, so if the mat moved *relative to the arm*, they no longer fit it, whatever the camera sees.
        A change that cannot be followed (a different mat, a picture much bigger or smaller) is reported instead.
        """
        import cv2
        import numpy as np

        found = self.found
        if found is None:
            return
        reference = self.reference
        scale = found.shape[1] / 640                    # the limits are for a 640 px picture
        same = found.layout is reference.layout and found.shape == reference.shape
        expected = reference.corners if self.anchor is None else self.anchor
        drift = np.linalg.norm(found.corners - expected, axis=1).max() if same else float("inf")
        if drift <= FOLLOW_PX * scale:
            self.drift_frames, self.camera_unsure, self.pending, self.camera_moved = 0, False, None, False
            return
        area = abs(cv2.contourArea(found.corners.astype(np.float32))) / max(1.0, abs(cv2.contourArea(reference.corners.astype(np.float32))))
        if not same or not cv2.isContourConvex(found.corners.astype(np.float32)) or not FOLLOW_AREA[0] <= area <= FOLLOW_AREA[1]:
            self.camera_unsure, self.pending = False, None
            self.drift_frames += 1
            self.camera_moved = self.camera_moved or self.drift_frames >= CAMERA_DRIFT_FRAMES
            return
        self.camera_moved, self.drift_frames = False, 0
        if self.pending is None or np.linalg.norm(found.corners - self.pending, axis=1).max() > FOLLOW_PX * scale:
            self.pending, self.pending_since = found.corners.copy(), self.analysed       # moved again: wait for it to settle
        self.camera_unsure = True
        if self.analysed - self.pending_since >= FOLLOW_SECONDS:
            self.anchor = self.pending
            self.camera_unsure, self.pending = False, None
            self.latest, self.seen, self.view_clear = None, 0, False
            self.recent.clear()

    def _check_setup(self):
        if not self.studio.robot or not self.studio.homed:
            raise ValueError("Connect and home the Dobot first.")
        if self.reference is None or self.calibration is None or not self.setup_done:
            raise ValueError("Finish the mat setup first. It is on the Setup tab.")
        errors = self.calibration.errors()
        if errors and not (self.wizard and self.wizard.accepted):
            raise ValueError(errors[0])
        rest = self.poses["Rest"]
        for name in self.layout.positions:
            if not 12 <= rest.z - self.poses[name].z <= 75 or abs(rest.r - self.poses[name].r) > 5:
                raise ValueError("The resting height must be 12 to 75 mm above the pieces. Run the setup again.")

    def finish_setup(self):
        """The arm knows the mat, the camera has read some pieces: play can start."""
        self.setup_done = True
        self.poses = self.calibration.poses()
        self.status.set("Setup is finished. Open the Match tab and choose New game.")
        if self.showcase_mode.get() and not self.studio.demo:
            self.status.set("Setup is finished. Starting the showcase…")
            self.window.after(400, self.start_showcase)

    def _playing(self):
        """A game, a reset or a move is under way: the game knows what every piece is, so the camera only looks for covered circles."""
        showcase = self.showcase is not None and self.showcase.running and self.showcase.state != "away"
        return bool(self.ready or self.tidy_pending or self.tidying or self.checking or self.busy == "place" or showcase)

    def _marked(self, occupied):
        """The occupied circles as pieces. During a game they are what the game says they are. Otherwise the camera's reading
        of the mark is used where it is sure, as the setup likes to know."""
        layout = self.layout
        marks_by_bank = {slot: mark for mark in (X, O) for slot in layout.bank(mark)}
        single = layout.cross_bank == layout.nought_bank
        board = []
        for index, value in enumerate(occupied.board):
            if value != PIECE:
                board.append(value)
                continue
            known = self.board[index] if self.board else ""
            seen = self.reading.board[index] if self.reading is not None else ""
            board.append(known or (seen if seen in (X, O) else self.turn))      # a piece that has just appeared is the mover's
        reserve = []
        for slot, value in zip(layout.reserve, occupied.reserve):
            if value != PIECE:
                reserve.append(value)
                continue
            seen = self.reading.reserve[layout.reserve.index(slot)] if self.reading is not None else ""
            reserve.append(seen if seen in (X, O) else (layout.reserve_marks(self.dobot)[0] if single else marks_by_bank[slot]))
        return Position(tuple(board), tuple(reserve))

    def _consensus(self, raw):
        """The reading each circle has had in most of the last few frames, so one odd frame changes nothing."""
        from collections import Counter

        self.recent.append(raw)
        del self.recent[:-5]
        if len(self.recent) < 3:
            return raw
        names = (*self.layout.positions,)
        readings = [(*frame.board, *frame.reserve) for frame in self.recent]
        chosen, changing = [], []
        for index, name in enumerate(names):
            votes = Counter(reading[index] for reading in readings)
            mark, count = votes.most_common(1)[0]
            chosen.append(mark if count * 2 > len(readings) else readings[-1][index])
            if len(votes) > 1:
                changing.append(name)
        self.unsteady = tuple(changing)
        return Position(tuple(chosen[:9]), tuple(chosen[9:]))

    def _steady(self, robot_mark=None, *, min_frames=2, marks=None):
        if self.camera_unsure:
            raise ValueError("The camera or the mat has just moved. Wait a moment while the markers are checked.")
        if self.camera_moved:
            raise ValueError("The camera has moved. Capture the empty mat again. The arm setup is not affected.")
        if self.latest is None or monotonic() - self.analysed > VIEW_TIMEOUT:
            raise ValueError("Waiting for the camera's picture of the mat.")
        if not self.view_clear:
            raise ValueError("Something is in the way of the mat. Take your hands off it. The arm waits at its resting place, "
                             "and moves there first if it is not.")
        if self.seen < min_frames:
            settling = f" It is still settling on {', '.join(self.unsteady[:4])}." if self.unsteady else ""
            raise ValueError("Wait for a steady view of the entire mat." + settling)
        if UNKNOWN in self.latest.board:
            raise ValueError("Centre each piece on its circle and check the camera contrast.")
        reserve = dict(zip(self.layout.reserve, self.latest.reserve))
        for mark in (marks or self.layout.reserve_marks(robot_mark or self.dobot)):
            if any(reserve[name] not in ("", mark) for name in self.layout.bank(mark)):
                raise ValueError(f"Keep only {mark} pieces in the matching reserve slots.")
        return self.latest

    def _rest_first(self, then):
        """Take the arm to its resting place, off the mat, and then carry on with ``then``.

        The camera can only read the mat with the arm out of the way, and after homing or a stop the arm is somewhere
        else. Returns True if it had to move (``then`` is called when it has arrived), False if it is already there or
        there is no arm to move.
        """
        robot = self.studio.robot
        if self.studio.demo or robot is None or not self.studio.homed or "Rest" not in self.poses:
            return False
        rest, floor, quick = self.poses["Rest"], self.wizard.floor(), self.speeds()[1]
        if self.at_rest:
            return False
        self.after_rest = then
        self.status.set("Moving the arm to its resting place, off the mat…")
        self._job("rest", lambda: robot.to_rest(rest, self.abort, speed=quick, floor=floor))
        return True

    def new_game(self):
        if (self.showcase is not None or self.busy or self.checking or self.tidy_pending or self.tidying
                or (self.ready and not self.studio.demo)):
            return
        if self._rest_first(self.new_game):
            return
        human = self.player_choice.get()
        robot = O if human == X else X
        solo = bool(self.solo.get())
        if solo and not self._two_banks():
            self.status.set("The Dobot can only play itself on a mat with an X bank and an O bank.")
            return
        if not self.studio.demo:
            try:
                self._check_setup()
                marks = (X, O) if solo else self.layout.reserve_marks(robot)
                position = self._steady(robot, marks=marks)
                if position.board != EMPTY:
                    raise ValueError("Clear the board before starting a new game.")
                reserve = dict(zip(self.layout.reserve, position.reserve))
                for mark in marks:
                    count = 5 if mark == X else 4
                    if sum(reserve[name] == mark for name in self.layout.bank(mark)) < count:
                        raise ValueError(f"Load at least {count} {mark} pieces in their reserve slots.")
            except ValueError as error:
                self.status.set(str(error))
                return
        self.human, self.solo_game = human, solo
        self.turn_delay.reset()
        self._show_match()
        self.board, self.turn, self.chosen, self.ready = EMPTY, X, None, True
        self.occupied = None
        if solo or self.turn == self.dobot:
            self._plan_reply("The Dobot plays itself. X opens." if solo else "Dobot opens.")
        else:
            self.status.set("Your turn. Place one cross in an empty cell.")
        self._render()

    def _automatic_turn(self):
        try:
            position = self._steady(min_frames=1)
            player_turn = self.turn == self.human and not self.solo_game
            if player_turn and position.board == self.board:
                self.turn_delay.reset()
                self.status.set(f"Your turn. Place one {self.human} piece in an empty cell.")
                return
            if player_turn:
                player_cell = human_change(self.board, position.board, self.human)
            elif position.board != self.board:
                raise ValueError("Keep the board still while the Dobot is taking its turn.")
            if self.think_until is None:
                # 1. The arm is waiting off the mat, so the camera sees the whole of it. Read it, and make sure of it.
                remaining = self.turn_delay.remaining(position, self.analysed)
                if remaining > 0:
                    self.status.set(f"Mat clear. Confirming the position in {remaining:.1f} s. Keep hands clear.")
                    return
                self.turn_delay.reset()
                if player_turn:
                    self.board = position.board
                    self._after_player(player_cell)
                if self.ready:
                    # 2. Then the Dobot thinks about its move, where everyone can see it is not moving yet.
                    self.think_until = monotonic() + THINK_SECONDS
                    self.status.set(f"The camera has read the mat. {self.mover} is thinking about its move…")
                return
            if monotonic() < self.think_until:
                return
            # 3. Then it carries the move out, and goes back to rest.
            self.think_until = None
            self._place_piece(position)
        except ValueError as error:
            self.turn_delay.reset()
            self.think_until = None
            self.status.set(str(error))

    def _place_piece(self, position):
        self._check_setup()
        reserve = dict(zip(self.layout.reserve, position.reserve))
        mover = self.mover
        source = next((name for name in self.layout.bank(mover) if reserve[name] == mover), None)
        if source is None:
            raise ValueError(f"Load a {mover} piece into its reserve slots.")
        target = self.chosen
        index = self.layout.reserve.index(source)
        expected = Position(with_move(position.board, target, mover),
                            (*position.reserve[:index], "", *position.reserve[index + 1:]))
        pick, drop, rest = (self.poses[place] for place in (source, CELLS[target], "Rest"))
        self.status.set(f"Moving {mover} to {CELLS[target]}… Keep hands clear.")
        self._job("place", lambda: (expected, self._carry_out(pick, drop, rest)))

    def _carry_out(self, pick, drop, rest):
        """Fetch a piece and place it, starting from and returning to the resting place off the mat."""
        robot = self.studio.robot
        slow, quick = self.speeds()
        robot.to_rest(rest, self.abort, speed=quick, floor=self.wizard.floor())
        pick = replace(pick, z=pick.z - self.pick_press)          # a little deeper (or shallower) than the surface says
        return robot.sort_chip(pick, drop, rest, self.abort, via_park=True, speed=slow, travel=quick)

    def _after_player(self, index):
        if outcome(self.board):
            self._announce()
        else:
            self._plan_reply(f"{self.human} at {CELLS[index]}.")
        self._render()

    def _plan_reply(self, message):
        if not self.solo_game:
            self.turn = self.dobot
        self.chosen = robot_move(self.board, self.turn, self.level.get())
        self.status.set(f"{message} Dobot chose {CELLS[self.chosen]}.")
        if self.studio.demo:
            self.busy = "demo"
            self.demo_timer = self.window.after(420, self._demo_move)

    def _click_game(self, event):
        if (not self.studio.demo or self.busy or not self.ready or self.turn != self.human or self.solo_game
                or outcome(self.board)):
            return
        left, top, size = self._grid()
        x, y = event.x-left, event.y-top
        if not (0 <= x < size and 0 <= y < size):
            return
        index = int(y/(size/3))*3 + int(x/(size/3))
        if self.board[index]:
            return
        self.board = with_move(self.board, index, self.human)
        self._after_player(index)

    def _demo_move(self):
        self.demo_timer = None
        if self.busy == "demo":
            self.busy = None
            self.board = with_move(self.board, self.chosen, self.mover)
            self._after_dobot()

    def _after_dobot(self):
        target, self.chosen = self.chosen, None
        placed = self.mover
        self.turn = (O if placed == X else X) if self.solo_game else self.human
        if outcome(self.board):
            self._announce()
        elif self.solo_game:
            self._plan_reply(f"Dobot placed {placed} at {CELLS[target]}.")
        else:
            self.status.set(f"Dobot placed {self.dobot} at {CELLS[target]}. Your turn.")
        self._render()

    def _announce(self):
        result = outcome(self.board)
        if result is not None:
            self.ready = False
            message = (f"Dobot ({result}) won." if self.solo_game and result != "Draw" else
                       {self.human: "You won.", self.dobot: "Dobot won.", "Draw": "Draw."}[result])
            self.status.set(message + " Play again with a clear board.")
            if self.auto_reset.get():
                self._start_reset(message)

    def _show_match(self):
        if not self.studio.demo:
            self.side_tabs.select(self.match_tab)

    def reset_board(self):
        """Have the Dobot put every piece back in its bank. It works in the middle of a game too: that game ends."""
        if self.busy or self.checking or self.showcase is not None:
            return
        if self.ready:
            if not self.studio.demo and not messagebox.askokcancel(
                    "Reset the board", "End this game and have the Dobot put the pieces back in their banks?",
                    parent=self.window):
                return
            self.ready, self.think_until = False, None
            self.turn_delay.reset()
        self._show_match()
        self._start_reset()

    def cleared_by_hand(self):
        """The pieces were taken off by hand: forget the game, and do not move the arm."""
        if self.busy or self.checking or self.showcase is not None:
            return
        self._cancel_tidy()
        self.ready, self.think_until, self.chosen = False, None, None
        self.board, self.turn = EMPTY, X
        self.turn_delay.reset()
        self.status.set("The board is cleared. Check the banks, then choose New game.")
        self._render()

    def _start_reset(self, prefix=""):
        """Have the Dobot return every piece it can to the reserve slots."""
        if self.ready or self.busy or self.checking or self.tidy_pending or self.tidying:
            return
        lead = prefix + " " if prefix else ""
        if self.studio.demo:
            if any(self.board):
                self.tidying = True
                self.busy = "demo"
                self.status.set(lead + "Dobot is clearing the board…")
                self.demo_timer = self.window.after(1500, self._demo_clear)
            else:
                self.status.set("The board is already clear.")
            return
        if self._rest_first(lambda: self._start_reset(prefix)):
            return
        self.tidy_pending = True
        self.turn_delay.reset()
        self.status.set(lead + "Resetting the board once the mat is clear. Keep hands clear.")

    def _demo_clear(self):
        self.demo_timer = None
        if self.busy != "demo" or not self.tidying:
            return
        index = next((cell for cell, piece in enumerate(self.board) if piece), None)
        if index is not None:
            self.board = with_move(self.board, index, "")
        if any(self.board):
            self.demo_timer = self.window.after(380, self._demo_clear)
        else:
            self.busy, self.tidying, self.chosen = None, False, None
            self.status.set("Board reset. Choose New game to play again.")
        self._render()

    def _cancel_tidy(self):
        self.tidy_pending = self.tidying = False
        self.tidy = []

    def _automatic_tidy(self):
        try:
            position = self._steady(min_frames=1)
            remaining = self.turn_delay.remaining(position, self.analysed)
            if remaining > 0:
                self.status.set(f"Mat clear. Resetting the board in {remaining:.1f} s. Keep hands clear.")
                return
        except ValueError as error:
            self.turn_delay.reset()
            self.status.set(str(error))
            return
        self.turn_delay.reset()
        try:
            self._check_setup()
            moves, left = tidy_plan(self.layout, position.board, position.reserve, self.dobot)
        except ValueError as error:
            self._cancel_tidy()
            self.status.set(str(error))
            return
        self.tidy_pending = False
        self.tidy, self.tidy_left = moves, left
        self.board = position.board
        self.tidying = True
        self._tidy_next()

    def _tidy_next(self):
        position = self.latest
        if self.tidy:
            try:
                self._check_setup()
                self._tidy_step(position)
            except ValueError as error:
                self._cancel_tidy()
                self.status.set(str(error))
            return
        self.tidying = False
        note = ""
        if self.tidy_left:
            plural = "s" if self.tidy_left != 1 else ""
            note = f" Take your {self.tidy_left} piece{plural} off the mat."
        self.status.set("Board reset." + note + " Check the reserves, then choose New game.")

    def _tidy_step(self, position):
        cell, mark, slot = self.tidy.pop(0)
        index = self.layout.reserve.index(slot)
        expected = Position(with_move(position.board, cell, ""),
                            (*position.reserve[:index], mark, *position.reserve[index + 1:]))
        pick, drop, rest = (self.poses[place] for place in (CELLS[cell], slot, "Rest"))
        self.status.set(f"Returning {mark} from {CELLS[cell]} to {slot}… Keep hands clear.")
        self._job("place", lambda: (expected, self._carry_out(pick, drop, rest)))

    def release(self):
        if self.ready or self.busy or self.checking or not self.studio.robot:
            return
        if messagebox.askokcancel("Release suction", "Support any piece on the cup before releasing it.",
                                  parent=self.window):
            self._job("release", lambda: self.studio.robot.set_suction(False))

    def stop(self):
        if self.showcase is not None:
            self.showcase.interrupted()
        self.ready = False
        self.think_until = None
        self.at_rest, self.after_rest = False, None
        self.checking = None
        self._cancel_tidy()
        self.turn_delay.reset()
        if self.busy == "demo":
            self.window.after_cancel(self.demo_timer)
            self.demo_timer = self.busy = None
        elif self.busy in ("tour", "visit", "park", "touch", "move", "pick_test", "rest"):
            self.abort.set()
        elif self.busy == "place":
            self.abort.set()
            self.studio.homed = False
            self.studio.points.clear()
        self.status.set("Game stopped. Check the mat before starting a new game.")
        self._render()

    def _read_frame(self, sample, image):
        import numpy as np

        self.feed = image
        self.timestamp = sample.timestamp
        if sample.timestamp - self.analysed < (0.25 if self.showcase is not None else 0.15):    # the showcase needs less
            return False
        self.analysed = sample.timestamp
        rgb = np.asarray(image)
        try:
            self.found = rectify(rgb, self.tune)
            problem = ""
        except (ImportError, ValueError) as error:
            self.found, problem = None, str(error)
        if self.reference is None:
            self.rectified = self.found
            self.latest, self.seen, self.view_clear = None, 0, False
            self.camera_status.set(f"{self.found.layout.label} mat found. Capture it while empty." if self.found
                                   else problem)
        else:
            # The view was locked when the empty mat was captured. The markers are not needed any more.
            self._watch_camera()
            try:
                view = lock_view(rgb, self.reference, self.tune, self.anchor)
            except ValueError as error:
                self.rectified, self.latest, self.seen, self.view_clear = None, None, 0, False
                self.camera_status.set(str(error))
            else:
                self.rectified = view
                if self.centres_for is not self.reference:
                    self.centres, self.centres_for = circle_centres(self.reference), self.reference
                if self.latest is None:
                    self.recent.clear()
                # What the camera is for: is a circle's black covered, or clear? The marks are only read before a game.
                occupied = self._consensus(read_occupancy(view.grey, self.reference.grey, view.layout, self.centres,
                                                          self.occupied))
                self.occupied = occupied
                self.reading = None if self._playing() else read_position(
                    view.grey, self.reference.grey, view.layout, self.learned, view.colour, self.centres)
                position = self._marked(occupied)
                clear = self.busy != "place" and mat_clear(view, self.reference, position, self.centres)
                self.seen = self.seen+1 if position == self.latest and clear and self.view_clear else 1
                self.view_clear = clear
                self.latest = position
                if self.camera_moved:
                    self.camera_status.set("The camera has moved. Capture the empty mat again.")
                elif self.camera_unsure:
                    self.camera_status.set("The camera or the mat moved. Checking the four markers…")
                else:
                    following = " · following the markers after a move" if self.anchor is not None else ""
                    self.camera_status.set(f"{view.layout.label} mat · "
                                           f"{sum(bool(piece) for piece in position.reserve)} in reserve{following}")
        self._draw_camera()
        return True

    def _tick(self):
        """The program's clock. It always comes round again: whatever goes wrong in one turn of it must not stop the
        showcase's own clock (the screen's touch hold is watched by the screen too, but the games are run from here)."""
        try:
            self._tick_once()
        except Exception:                                 # pragma: no cover - it is reported, and the clock carries on
            import traceback

            traceback.print_exc()
        try:
            self.window.after(65, self._tick)
        except tk.TclError:
            pass

    def _tick_once(self):
        while True:
            try:
                name, value, error = self.events.get_nowait()
            except Empty:
                break
            if name == "arrived":
                self.wizard.arrived(value)
                continue
            if name == "camera":
                if value == self.camera_epoch:
                    self.stop()
                    self.camera_status.set(str(error))
                    if self.camera:
                        self.studio.camera_closing = self.camera
                    self.camera = self.feed = self.latest = self.rectified = self.found = None
                    self.view_clear = False
                    self._draw_camera()
                    if self.camera_tries < 6:
                        self.window.after(2500, self._autostart_camera)   # a camera that was slow to wake
                continue
            self.busy = None
            if not error and name in ("rest", "place", "park", "tour", "pick_test"):
                self.at_rest = True                          # these end with the arm at its resting place
            if name == "place" and self.showcase is not None and self.showcase.working:
                self.showcase.on_place(error)
                continue
            if name == "rest":
                callback, self.after_rest = self.after_rest, None
                if error:
                    self.status.set(str(error))
                    if self.showcase is not None:
                        self.showcase.fault(f"The arm could not get to its resting place: {error}")
                elif callback:
                    self.window.after(900, callback)          # a moment for the camera to see the mat without the arm
                continue
            if name in ("touch", "tour", "visit", "park", "move", "pick_test"):
                self.wizard.finished(name, value, error)
                continue
            if error:
                if name == "place":
                    self.ready = self.studio.homed = False
                    self.studio.points.clear()
                    self._cancel_tidy()
                self.status.set(str(error))
            elif name == "place" and (self.ready or self.tidying):
                self.checking, self.studio.position = value
                self.deadline = monotonic() + 3.5
                self.seen = 0
                self.status.set(f"Checking where {self.mover} landed…")
            elif name == "release":
                self.status.set("Suction release acknowledged.")

        updated = False
        if self.camera:
            sample = self.camera.read()
            if sample and sample[0].timestamp > self.timestamp:
                updated = self._read_frame(*sample)
        now = monotonic()
        stale = now - self.analysed > VIEW_TIMEOUT
        if self.busy == "place" and self.showcase is None and not self.abort.is_set() and now - self.timestamp > 0.85:
            self.stop()
            self.status.set("Camera stalled. Stopping the transfer.")
        if self.checking:
            if now > self.deadline:
                self.checking = None
                self.ready = False
                resetting, self.tidying = self.tidying, False
                self._cancel_tidy()
                self.status.set("The piece move was not confirmed. Check the mat, then choose Reset board."
                                if resetting else
                                "Placement was not confirmed. Check the piece and clear the mat for a new game.")
            elif not stale and self.view_clear and self.seen >= 2 and self.latest == self.checking:
                self.board = self.checking.board
                self.checking = None
                if self.tidying:
                    self._tidy_next()
                else:
                    self._after_dobot()
        elif self.ready and not self.busy and not self.studio.demo:
            if stale:
                self.turn_delay.reset()
                self.status.set("Waiting for a fresh overhead camera view.")
            elif updated:
                self._automatic_turn()
        elif self.tidy_pending and not self.busy and not self.studio.demo:
            if stale:
                self.turn_delay.reset()
                self.status.set("Waiting for a fresh overhead camera view.")
            elif updated:
                self._automatic_tidy()
        if self.showcase is not None:
            self.showcase.tick()
        self._render()
        self.autosave()

    def _render(self):
        ui = self.studio
        idle = not self.busy and self.checking is None and self.showcase is None
        self.done_button.configure(text="Back to the showcase" if self.showcase is not None else "Done")
        player = self.human if self.ready else self.player_choice.get()
        solo = self.solo_game if self.ready else bool(self.solo.get())
        self.roles.set("The Dobot plays both X and O." if solo else
                       f"You play {player}. Dobot plays {O if player == X else X}.")
        can_choose = not self.ready or (ui.demo and self.board == EMPTY)
        resetting = self.tidy_pending or self.tidying
        self.symbol_picker.configure(state="readonly" if idle and can_choose and not resetting and not solo else "disabled")
        self.solo_check.configure(state="normal" if idle and not self.ready and not resetting else "disabled")
        self.level_picker.configure(state="readonly" if idle and not resetting else "disabled")
        if ui.demo:
            self.detail.set("Select an empty cell on the blue board. Dobot replies automatically.")
        else:
            self.detail.set("Place one piece and take your hand away. Dobot replies after 1.5 clear seconds."
                            if self.ready else "Ready to play. Choose New game." if self.setup_done
                            else "Finish the setup on the Setup tab first.")
            self.wizard.refresh()
            self._draw_guide()
            ui._set_button(self.release_button, idle and not self.ready and ui.robot is not None)
            ui._set_button(self.showcase_start, idle and not self.ready and self.setup_done and not (self.tidy_pending or self.tidying))
        ui._set_button(self.new_button, idle and (ui.demo or (not self.ready and self.setup_done)) and not resetting)
        can_reset = any(self.board) if ui.demo else ui.homed and self.setup_done
        ui._set_button(self.reset_button, idle and not resetting and can_reset and (not self.ready or not ui.demo))
        ui._set_button(self.cleared_button, idle and not ui.demo and not resetting)
        ui._set_button(self.stop_button, self.ready or not idle or self.tidy_pending)
        self._draw_game()

    def _guide_layout(self):
        """Where each position is drawn on the map: the player's view, or turned 180 degrees."""
        layout = self.layout
        width, height = max(self.guide.winfo_width(), 60), max(self.guide.winfo_height(), 60)
        scale = min((width - 10) / layout.width, (height - 30) / layout.height)
        left, top = (width - layout.width * scale) / 2, (height - layout.height * scale) / 2
        turned = self.dobot_side.get()

        def place(x, y):
            if turned:
                x, y = layout.width - x, layout.height - y
            return left + x * scale, top + y * scale

        return layout, scale, place, (width, height)

    def _draw_guide(self, force=False):
        layout = self.layout
        taught = frozenset(self.poses) | frozenset(self.wizard.touched if self.wizard else ())
        key = (layout, self.teaching.get(), taught, self.dobot_side.get(),
               self.guide.winfo_width(), self.guide.winfo_height())
        if key == self.guide_key and not force:
            return
        self.guide_key = key
        place_name = self.teaching.get()
        if place_name in self.teach_order:
            self.guide_text.set(describe_slot(layout, place_name, self.dobot_side.get()))
        known = taught
        canvas = self.guide
        canvas.delete("all")
        layout, scale, place, (width, height) = self._guide_layout()
        corners = [place(0, 0), place(layout.width, layout.height)]
        canvas.create_rectangle(*corners[0], *corners[1], fill="#ffffff", outline="#8ea4b8")
        for x, y in layout.anchors.values():
            cx, cy = place(x, y)
            half = layout.anchor_size / 2 * scale
            canvas.create_rectangle(cx-half, cy-half, cx+half, cy+half, fill="#243b55", outline="")
        radius = max(5, 10.9 * layout.piece_scale * scale)
        for name, (x, y) in layout.positions.items():
            cx, cy = place(x, y)
            current, taught = name == place_name, name in known
            canvas.create_oval(cx-radius, cy-radius, cx+radius, cy+radius, tags=(f"slot:{name}",), width=2 if current else 1,
                               fill="#ffd997" if current else "#bfeee9" if taught else "#f6faff",
                               outline="#a8681a" if current else "#2e8f8a" if taught else "#6d86a0")
            canvas.create_text(cx, cy, text=name.replace("Reserve ", "R"), tags=(f"slot:{name}",), fill="#17283b",
                               font=self.studio.theme.font(7, "bold"))
        px, py = place(*layout.park)
        current, taught = place_name == "Park", "Park" in known
        canvas.create_oval(px-4, py-4, px+4, py+4, tags=("slot:Park",), width=2 if current else 1,
                           fill="#ffd997" if current else "#bfeee9" if taught else "#f6faff",
                           outline="#a8681a" if current else "#2e8f8a" if taught else "#6d86a0")
        top_edge, bottom_edge = ("PLAYER", "DOBOT") if self.dobot_side.get() else ("DOBOT", "PLAYER")
        font = self.studio.theme.font(8, "bold")
        canvas.create_text(width/2, 8, text=top_edge, fill="#6d86a0", font=font)
        canvas.create_text(width/2, height-8, text=bottom_edge, fill="#6d86a0", font=font)

    def _guide_click(self, event):
        """Click a circle on the map to teach it next."""
        if self.busy or self.checking or self.ready:
            return
        layout, scale, place, _ = self._guide_layout()
        radius = max(5, 10.9 * layout.piece_scale * scale)
        spots = {**layout.positions, "Park": layout.park}
        name, (cx, cy) = min(((n, place(*p)) for n, p in spots.items()),
                             key=lambda item: (item[1][0]-event.x)**2 + (item[1][1]-event.y)**2)
        if (cx - event.x)**2 + (cy - event.y)**2 <= (radius + 2)**2:
            if self.wizard:
                self.wizard.picked(name)
            else:
                self.teaching.set(name)
            self._draw_camera()
            self._draw_guide()

    def _grid(self):
        w, h = self.game.winfo_width(), self.game.winfo_height()
        size = max(1, min(w - 56, h - 96))
        return (w-size)/2, (h-size)/2, size

    def _draw_game(self):
        canvas = self.game
        w, h = canvas.winfo_width(), canvas.winfo_height()
        if min(w, h) < 10:
            return
        canvas.delete("all")
        left, top, size = self._grid()
        step = size/3
        tl, br = (left, top), (left+size, top+size)
        canvas.create_rectangle(*tl, *br, fill="#192c48", outline="#5891a4", width=2)
        line = winning_line(self.board)
        for index, value in enumerate(self.board):
            row, col = divmod(index, 3)
            x, y = left+col*step, top+row*step
            highlight = index in line or index == self.chosen and self.ready
            canvas.create_rectangle(x+3, y+3, x+step-3, y+step-3, width=1,
                                    outline="#7fccc9" if highlight else "#425d7a",
                                    fill="#245665" if highlight else "#203855")
            canvas.create_text(x+10, y+8, text=CELLS[index], fill="#a2bcd3", anchor="nw",
                               font=self.studio.theme.font(9))
            if value or highlight:
                shown = value or self.mover
                canvas.create_text(x+step/2, y+step/2, text=shown,
                                   fill=("#ffd997" if shown == X else "#8decdf") if value else "#6ca1ad",
                                   font=self.studio.theme.font(max(14, round(step*0.41)), "bold"))
        status = (f"Dobot plays {self.turn}" if self.solo_game else
                  "Your turn" if self.turn == self.human else "Dobot’s turn")
        if self.tidy_pending or self.tidying:
            status = "Dobot is clearing the board"
        elif not self.ready:
            result = outcome(self.board)
            status = (f"Dobot ({result}) won" if self.solo_game and result in (X, O) else
                      {self.human: "You won", self.dobot: "Dobot won", "Draw": "Draw"}.get(result, "Start a new game"))
        canvas.create_text(w/2, top/2, text=status,
                           fill=WHITE, font=self.studio.theme.font(14, "bold"))
        canvas.create_text(w/2, min(h-14, top+size+23),
                           text="X · Dobot     O · Dobot" if self.solo_game else f"{self.human} · player     {self.dobot} · Dobot",
                           fill="#acc9dd", font=self.studio.theme.font(10))

    def _draw_camera(self):
        if self.studio.demo or self._hidden_by_showcase():
            return
        canvas = self.preview
        w, h = canvas.winfo_width(), canvas.winfo_height()
        if min(w, h) < 10:
            return
        canvas.delete("all")
        if self.feed is None:
            canvas.create_text(w/2, h/2, text="Start the overhead camera", fill=WHITE)
            return
        from PIL import Image, ImageTk

        image = self.feed.copy()
        image.thumbnail((w, h), Image.Resampling.BILINEAR)
        self.photo = ImageTk.PhotoImage(image, master=self.window)
        left, top = (w-image.width)/2, (h-image.height)/2
        canvas.create_image(left, top, image=self.photo, anchor="nw")
        if self.rectified is not None:
            import cv2
            import numpy as np

            view = self.rectified
            inverse = np.linalg.inv(view.matrix)
            positions = circle_positions(view.layout, self.centres)
            xy = np.array(tuple(positions.values()), dtype=np.float32)[None] * DENSITY
            frame_points = cv2.perspectiveTransform(xy, inverse)[0]
            readings = (*self.latest.board, *self.latest.reserve) if self.latest else ("",)*len(positions)
            for label, (x, y), value in zip(positions, frame_points, readings):
                sx, sy = left+x*image.width/self.feed.width, top+y*image.height/self.feed.height
                tint = "#ffd997" if label == self.teaching.get() and not self.ready else "#9cebe3"
                checked = self.wizard.bank_report.get(label) if self.wizard and not self.setup_done else None
                if checked:                  # the banks, as the last "Capture pieces" found them
                    tint = "#8df0a8" if checked[0] == "ok" else "#ff8a80"
                canvas.create_oval(sx-4, sy-4, sx+4, sy+4, outline=tint, width=2)
                name = label.replace("Reserve ", "R")
                canvas.create_text(sx+7, sy-9, text=f"{name} {value}", fill=tint,
                                   anchor="sw", font=self.studio.theme.font(8, "bold"))
            self._draw_loupe(canvas, w, h)

    def _hidden_by_showcase(self):
        """While the showcase covers the screen nobody sees the camera picture, so it is not drawn."""
        if self.showcase is None:
            return False
        try:
            return self.window.state() != "normal"
        except tk.TclError:
            return False

    def _draw_loupe(self, canvas, w, h):
        """While the arm is being taught a point: a zoomed look straight down at where it should be.

        The crosshair is the circle's true centre. When the cup covers the crosshair, it is on the point.
        """
        wizard = self.wizard
        target = wizard.target() if wizard and not self.setup_done else None
        view = self.rectified
        if not target or view is None or self.feed is None or w < 360 or h < 260:
            return
        mat = self.layout.park if target == "Park" else self.layout.positions.get(target)
        if mat is None or view.layout is not self.layout:
            return
        import numpy as np
        from PIL import Image, ImageTk

        if wizard.step == len(wizard.frames) - 2 and self.reference is not None:
            # Checking the pieces: the circle now, and as it was when the mat was empty, to see what is different.
            size = min(150, (h - 24) // 2, w // 3)
            now, empty = side_by_side(view, self.reference, mat, size, turned=self.dobot_side.get())
            self.loupe_photos = [ImageTk.PhotoImage(Image.fromarray(picture), master=self.window) for picture in (now, empty)]
            x = w - size - 8
            for index, (photo, label) in enumerate(zip(self.loupe_photos, (f"{target} now", f"{target} when empty"))):
                y = 8 + index * (size + 8)
                canvas.create_rectangle(x - 2, y - 2, x + size + 2, y + size + 2, fill="#ffffff", outline="#704988", width=2)
                canvas.create_image(x, y, image=photo, anchor="nw")
                canvas.create_text(x + 4, y + size - 4, text=label, anchor="sw", fill="#ffffff",
                                   font=self.studio.theme.font(8, "bold"))
            return

        size = min(220, h // 2 - 8, w // 3)
        picture = loupe(np.asarray(self.feed), view.matrix, mat, size, turned=self.dobot_side.get())
        self.loupe_photo = ImageTk.PhotoImage(Image.fromarray(picture), master=self.window)
        x, y = w - size - 8, 8
        canvas.create_rectangle(x - 2, y - 2, x + size + 2, y + size + 2, fill="#ffffff", outline="#704988", width=2)
        canvas.create_image(x, y, image=self.loupe_photo, anchor="nw")
        middle = size / 2
        canvas.create_line(x + middle, y, x + middle, y + size, fill="#ff3b30")
        canvas.create_line(x, y + middle, x + size, y + middle, fill="#ff3b30")
        canvas.create_oval(x + middle - 10, y + middle - 10, x + middle + 10, y + middle + 10, outline="#ff3b30")
        canvas.create_text(x + 4, y + size - 4, text=f"Close-up of {target}", anchor="sw", fill="#ffffff",
                           font=self.studio.theme.font(8, "bold"))

    def _minimised(self, event):
        """Setup is open for a small change during a showcase: putting it away, any way, takes the showcase back."""
        showcase = self.showcase
        if event.widget is not self.window or showcase is None or showcase.state != "away":
            return
        try:
            hidden = self.window.state() in ("iconic", "withdrawn")
        except tk.TclError:
            return
        if hidden:
            self.window.after_idle(showcase.resume)

    def close(self):
        if self.showcase is not None and self.showcase.state == "away":
            self.showcase.resume()                  # closing the setup window goes back to the showcase, not out of it
            return
        if self.busy or self.checking:
            self.stop()
            return
        if self.showcase is not None:
            self.showcase.stop()
        self.autosave(force=True)
        if self.camera:
            self.camera.close()
            self.studio.camera_closing = self.camera
        self.window.destroy()
        self.studio.end_workcell()
