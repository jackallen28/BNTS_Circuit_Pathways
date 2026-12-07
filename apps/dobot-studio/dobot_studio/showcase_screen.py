"""The picture the showcase puts on a full screen, for a touch screen.

Everything is drawn from what ``Showcase.view()`` says, with plain canvas shapes (no picture files), so it stays smooth on
a small computer. The look is the school's: teal, purple and lilac, the staircase of squares from the school logo, and
circuit traces with pulses of light running along them.
"""
import math
import random
import tkinter as tk
from tkinter import font as tkfont
from time import monotonic

from .theme import colour, gradient
from .tictactoe import O, X

TEAL, TEAL2, PURPLE, LILAC = "#19c1ca", "#04bbc1", "#704988", "#cfc2e0"
LTEAL, LPURPLE, LLILAC = "#66d6da", "#7e5b95", "#dcd0e8"
NIGHT_TOP, NIGHT_BOTTOM = "#09101f", "#2b1747"
GOLD, GOLD_LIGHT, GOLD_DARK, GOLD_EDGE = "#ffc83d", "#ffe58a", "#d9951a", "#8a5a05"
# a cross is warm and a nought is cool, on every page, so they are easy to tell apart across a room
PIECE_COLOURS = {X: ("#ffb547", "#ffe3a3", "#a85f0a"), O: ("#35e0d0", "#d2fff9", "#0e7a73")}   # body, shine, shadow
FRAME_MS = 50                 # 20 pictures a second: smooth enough, and easy on a Raspberry Pi

# The school logo's squares: (column, row, colour). The staircase of the real logo, in its real colours.
SCHOOL_SQUARES = (
    (1, 0, LTEAL), (3, 0, PURPLE), (5, 0, LILAC), (7, 0, TEAL),
    (0, 1, TEAL), (2, 1, TEAL2), (4, 1, "#c3b2d6"), (6, 1, TEAL2),
    (1, 2, LLILAC), (1, 3, LPURPLE),
)
# the page behind each look: (top, bottom)
BACKGROUNDS = {
    "night": (NIGHT_TOP, NIGHT_BOTTOM), "red": ("#d4232b", "#7d0e14"), "green": ("#1fb455", "#0b5f2a"),
    "gold": ("#2a1448", "#704988"), "slate": ("#1d2c4d", "#0a1222"), "teal": ("#0f6b73", "#19c1ca"),
    "fault": ("#3a0d10", "#14070a"),
}
SHOWS = {"start": "night", "mat": "night", "attract": "night", "reset": "night", "player": "green", "dobot": "red", "fault": "fault",
         "away": "night"}
# a little game that plays itself on the first page: (square, mark, seconds in)
DEMO = ((4, X, 0.7), (0, O, 1.7), (2, X, 2.7), (1, O, 3.7), (6, X, 4.7))
DEMO_LINE, DEMO_WIN_AT, DEMO_END = (2, 4, 6), 5.4, 8.6


def background_for(view):
    if view["state"] == "over":
        return {"player": "gold", "dobot": "slate", "draw": "teal"}[view["result"]]
    return SHOWS[view["state"]]


def ease_out_back(t):
    """0 to 1 with a little overshoot, for a piece popping onto the board."""
    t = min(1.0, max(0.0, t)) - 1
    return 1 + 2.70158 * t ** 3 + 1.70158 * t ** 2


class TurnableCanvas:
    """A canvas that can draw everything turned half way round (180°), for a screen that is mounted the other way up.

    Every shape is put at the point the same distance from the opposite corner, text is turned upside down and arcs are
    swung round, so the picture is exactly the normal one rotated. Nothing else needs to know.
    """

    def __init__(self, canvas):
        self.raw = canvas
        self.turned, self.w, self.h = False, 1, 1

    def __getattr__(self, name):
        return getattr(self.raw, name)

    @staticmethod
    def _flatten(args):
        flat = []
        for value in args:
            if isinstance(value, (list, tuple)):
                flat.extend(TurnableCanvas._flatten(value))
            else:
                flat.append(value)
        return flat

    def _at(self, args):
        flat = self._flatten(args)
        if self.turned:
            flat = [(self.w if index % 2 == 0 else self.h) - value for index, value in enumerate(flat)]
        return flat

    def create_line(self, *args, **options):
        return self.raw.create_line(*self._at(args), **options)

    def create_oval(self, *args, **options):
        return self.raw.create_oval(*self._at(args), **options)

    def create_rectangle(self, *args, **options):
        return self.raw.create_rectangle(*self._at(args), **options)

    def create_polygon(self, *args, **options):
        return self.raw.create_polygon(*self._at(args), **options)

    def create_arc(self, *args, **options):
        if self.turned:
            options["start"] = (options.get("start", 0) + 180) % 360
        return self.raw.create_arc(*self._at(args), **options)

    def create_text(self, *args, **options):
        if self.turned:
            options["angle"] = (options.get("angle", 0) + 180) % 360
        return self.raw.create_text(*self._at(args), **options)


class ShowcaseScreen:
    def __init__(self, controller):
        self.c = controller
        self.studio = controller.p.studio
        self.rng = random.Random(7)
        self.win = tk.Toplevel(self.studio.root, bg=NIGHT_TOP)
        self.win.title("Tic-tac-toe showcase")
        self.win.protocol("WM_DELETE_WINDOW", lambda: None)          # it is left only from the staff menu
        self.raw = tk.Canvas(self.win, bg=NIGHT_TOP, highlightthickness=0)
        self.canvas = TurnableCanvas(self.raw)
        try:
            self.raw.configure(cursor="none")
        except tk.TclError:
            pass
        self.raw.pack(fill="both", expand=True)
        self.raw.bind("<ButtonPress-1>", self._press)
        self.raw.bind("<ButtonRelease-1>", self._release)
        for target in (self.win, self.raw):
            target.bind("<Escape>", lambda _event: self.c.escape())      # the keyboard's way out, for staff
        self.key = None
        self.buttons = []
        self.floaters, self.paths, self.confetti, self.rain = [], [], [], []
        self.pop = {}                 # when each piece appeared on the board, so it can pop in
        self.fonts = {}
        self.pixels = []
        self.frame_id = None
        self.last = monotonic()
        self.shown = False
        self.show()

    # ---- the window
    def show(self):
        self.shown = True
        self.win.deiconify()
        try:
            self.win.attributes("-fullscreen", True)
        except tk.TclError:
            self.win.geometry(f"{self.win.winfo_screenwidth()}x{self.win.winfo_screenheight()}+0+0")
        try:
            self.win.attributes("-topmost", True)         # above the program's window, and the taskbar
        except tk.TclError:
            pass
        self.win.lift()
        self.win.focus_force()
        self.key = None
        if self.frame_id is None:
            self.frame_id = self.win.after(FRAME_MS, self._frame)

    def release(self):
        """Stop covering the desktop at once (Escape): the window is no longer full-screen or on top."""
        for name, value in (("-topmost", False), ("-fullscreen", False)):
            try:
                self.win.attributes(name, value)
            except tk.TclError:
                pass
        try:
            self.win.geometry("900x560+80+60")
        except tk.TclError:
            pass

    def hide(self):
        self.shown = False
        if self.frame_id is not None:
            self.win.after_cancel(self.frame_id)
            self.frame_id = None
        try:
            self.win.attributes("-topmost", False)
        except tk.TclError:
            pass
        self.win.withdraw()

    def close(self):
        if self.frame_id is not None:
            try:
                self.win.after_cancel(self.frame_id)
            except tk.TclError:
                pass
            self.frame_id = None
        try:
            self.win.destroy()
        except tk.TclError:
            pass

    # ---- touches. The way to the staff menu is to hold the screen; the Esc key leaves the showcase.
    def _press(self, event):
        x, y = event.x, event.y
        if self.canvas.turned:                        # the screen is drawn the other way up: so is where it was touched
            x, y = self.canvas.w - x, self.canvas.h - y
        if self.c.menu:
            for x0, y0, x1, y1, action in self.buttons:
                if x0 <= x <= x1 and y0 <= y <= y1:
                    action()
                    return
            return
        self.c.press()

    def _release(self, _event):
        self.c.release()

    # ---- drawing helpers
    def font(self, pixels, bold=True):
        return self.studio.theme.family, -max(8, int(pixels)), "bold" if bold else "normal"

    def measure(self, words, pixels, bold=True):
        key = (max(8, int(pixels)), bold)
        if key not in self.fonts:
            self.fonts[key] = tkfont.Font(root=self.win, family=self.studio.theme.family, size=-key[0],
                                          weight="bold" if bold else "normal")
        return self.fonts[key].measure(words)

    def text(self, x, y, words, pixels, fill, anchor="center", bold=True, strong=False, shadow=True, width=None,
             edge="#000000"):
        """Words with a drop shadow, or (strong) a dark edge all round so they read on any colour."""
        options = {"font": self.font(pixels, bold), "anchor": anchor, "tags": "dyn"}
        if width:
            options.update(width=width, justify="center" if anchor == "center" else "left")
        canvas = self.canvas
        if strong:
            d = max(2, pixels * 0.03)
            for dx, dy in ((-d, -d), (d, -d), (-d, d), (d, d), (0, d * 1.6)):
                canvas.create_text(x + dx, y + dy, text=words, fill=edge, **options)
        elif shadow:
            canvas.create_text(x + pixels * 0.03, y + pixels * 0.05, text=words, fill=edge, **options)
        canvas.create_text(x, y, text=words, fill=fill, **options)

    def rounded(self, x0, y0, x1, y1, r, **options):
        r = min(r, (x1 - x0) / 2, (y1 - y0) / 2)
        points = [x0 + r, y0, x1 - r, y0, x1, y0, x1, y0 + r, x1, y1 - r, x1, y1, x1 - r, y1, x0 + r, y1, x0, y1,
                  x0, y1 - r, x0, y0 + r, x0, y0]
        return self.canvas.create_polygon(points, smooth=True, tags="dyn", **options)

    def pill(self, x0, y0, x1, y1, fill, edge="#ffffff", width=3):
        """A glossy rounded button or label: a body, a darker edge and a bright band along the top."""
        r = (y1 - y0) / 2
        self.rounded(x0, y0, x1, y1, r, fill=fill, outline=edge, width=width)
        self.rounded(x0 + r * 0.45, y0 + (y1 - y0) * 0.1, x1 - r * 0.45, y0 + (y1 - y0) * 0.48, r * 0.5,
                     fill=colour(fill, "#ffffff", 0.22), outline="")

    def glow(self, cx, cy, radius, tone, back, strength=0.5, layers=9):
        """A soft light: rings from faint to bright, towards the middle."""
        for index in range(layers):
            fraction = (index + 1) / layers
            r = radius * (1 - fraction * 0.85)
            self.canvas.create_oval(cx - r, cy - r, cx + r, cy + r, fill=colour(back, tone, strength * fraction ** 1.6),
                                    outline="", tags="dyn")

    def sparkle(self, x, y, size, phase, now, tone="#ffffff"):
        twinkle = math.sin(now * 3 + phase)
        if twinkle <= 0:
            return
        s = size * twinkle
        points = []
        for k in range(8):
            a = k * math.pi / 4
            r = s if k % 2 == 0 else s * 0.22
            points += [x + math.cos(a) * r, y + math.sin(a) * r]
        self.canvas.create_polygon(points, fill=tone, outline="", tags="dyn")

    def piece(self, mark, cx, cy, size, scale=1.0, fade=0.0, back="#1a2a4a"):
        """A cross or a nought, as a chunky toy piece with a shine and a shadow. ``fade`` mixes it into ``back``."""
        canvas = self.canvas
        size *= scale
        if size < 2:
            return
        body, shine, shadow = (colour(c, back, fade) for c in PIECE_COLOURS[mark])
        width = max(3, size * 0.2)
        if mark == X:
            reach = size * 0.3
            for layer, (tone, dx, dy, w) in enumerate(((shadow, size * 0.035, size * 0.05, width),
                                                       (body, 0, 0, width), (shine, -size * 0.025, -size * 0.03, width * 0.28))):
                for sign in (1, -1):
                    canvas.create_line(cx - reach + dx, cy - sign * reach + dy, cx + reach + dx, cy + sign * reach + dy,
                                       fill=tone, width=w, capstyle="round", tags="dyn")
        else:
            r = size * 0.3
            canvas.create_oval(cx - r + size * 0.035, cy - r + size * 0.05, cx + r + size * 0.035, cy + r + size * 0.05,
                               outline=shadow, width=width, tags="dyn")
            canvas.create_oval(cx - r, cy - r, cx + r, cy + r, outline=body, width=width, tags="dyn")
            canvas.create_arc(cx - r, cy - r, cx + r, cy + r, start=105, extent=75, style="arc", outline=shine,
                              width=max(2, width * 0.28), tags="dyn")

    # ---- the frame
    def _frame(self):
        self.frame_id = None
        if not self.shown:
            return
        try:
            self.draw()
        finally:
            if self.shown:
                self.frame_id = self.win.after(FRAME_MS, self._frame)

    def draw(self):
        canvas = self.canvas
        w, h = canvas.winfo_width(), canvas.winfo_height()
        if w < 60 or h < 60:
            return
        view = self.c.view()
        canvas.turned, canvas.w, canvas.h = bool(view["turned"]), w, h
        now = monotonic()
        dt = min(0.1, now - self.last)
        self.last = now
        look = background_for(view)
        key = (look, w, h, canvas.turned)
        if key != self.key:
            self._paint(look, w, h)
            self.key = key
        canvas.delete("dyn")
        self.buttons = []
        self._track_pieces(view, now)
        getattr(self, f"_show_{view['state']}")(view, w, h, now, dt)
        if look == "red":
            pulse = 0.5 + 0.5 * math.sin(now * 5)
            canvas.create_rectangle(8, 8, w - 8, h - 8, outline=colour("#ff6a60", "#ffffff", 0.3 * pulse),
                                    width=max(6, h // 90), tags="dyn")
        if view["hold"] is not None:
            self._hold_bar(view["hold"], w, h)
        if view["menu"]:
            self._menu(view, w, h)

    def _track_pieces(self, view, now):
        for index, mark in enumerate(view["board"]):
            if mark and index not in self.pop:
                self.pop[index] = now
            elif not mark:
                self.pop.pop(index, None)

    # ---- the pages behind everything
    def _paint(self, look, w, h):
        canvas = self.canvas
        canvas.delete("all")
        top, bottom = BACKGROUNDS[look]
        canvas.configure(bg=top)
        gradient(canvas, w, h, top, bottom, tag="static")
        if look == "night":
            self.paths = self._make_paths(w, h)
            self.floaters = self._make_floaters()
            for index, path in enumerate(self.paths):
                tone = (TEAL, PURPLE, LILAC)[index % 3]
                dim = colour(NIGHT_BOTTOM, tone, 0.34)
                canvas.create_line(*[value for point in path["points"] for value in point], fill=dim,
                                   width=max(2, h // 360), joinstyle="round", tags="static")
                x, y = path["points"][-1]
                canvas.create_oval(x - 7, y - 7, x + 7, y + 7, outline=dim, width=max(2, h // 360), fill=NIGHT_TOP,
                                   tags="static")
        elif look == "red":
            band = h // 18
            for edge in (0, h - band):
                stripe = band * 1.7
                for index in range(-2, int(w / stripe) + 3):
                    x = index * stripe * 2
                    canvas.create_polygon(x, edge + band, x + stripe, edge + band, x + stripe + band, edge, x + band, edge,
                                          fill="#ffd400", outline="", tags="static")
        elif look == "gold":
            self.confetti = [{"x": self.rng.random(), "speed": self.rng.uniform(0.07, 0.22), "phase": self.rng.uniform(0, 6.3),
                              "sway": self.rng.uniform(0.01, 0.03), "size": self.rng.uniform(0.008, 0.017),
                              "colour": self.rng.choice((GOLD, TEAL, LILAC, "#ffffff", "#ff7aa8")),
                              "start": self.rng.random()} for _ in range(36)]
        elif look == "slate":
            self.rain = [{"x": self.rng.random(), "speed": self.rng.uniform(0.25, 0.5), "start": self.rng.random(),
                          "length": self.rng.uniform(0.02, 0.05)} for _ in range(22)]

    def _make_paths(self, w, h):
        """Circuit traces: runs of horizontal and vertical lines with chamfered corners, each with a pulse of light on it."""
        rng, paths = random.Random(11), []
        grid = max(30, h // 22)
        for _ in range(14):
            x, y = rng.randrange(0, w // grid + 1) * grid, rng.randrange(0, h // grid + 1) * grid
            heading = rng.choice(((1, 0), (-1, 0), (0, 1), (0, -1)))
            points = [(x, y)]
            for leg in range(rng.randint(3, 6)):
                length = rng.randint(3, 9) * grid
                nx, ny = x + heading[0] * length, y + heading[1] * length
                nx, ny = min(max(nx, 0), w), min(max(ny, 0), h)
                turn = (heading[1], heading[0]) if rng.random() < 0.5 else (-heading[1], -heading[0])
                cut = grid * 0.45
                if abs(nx - x) + abs(ny - y) < cut * 3:
                    break
                points.append((nx - heading[0] * cut, ny - heading[1] * cut))
                points.append((nx + turn[0] * cut, ny + turn[1] * cut))
                x, y = nx + turn[0] * cut, ny + turn[1] * cut
                heading = turn
            if len(points) > 2:
                lengths = [0.0]
                for a, b in zip(points, points[1:]):
                    lengths.append(lengths[-1] + math.dist(a, b))
                paths.append({"points": points, "lengths": lengths, "total": lengths[-1],
                              "pulses": [rng.random() * lengths[-1] for _ in range(rng.randint(1, 2))],
                              "speed": rng.uniform(0.10, 0.2) * h, "tone": rng.choice((TEAL, TEAL2, LILAC, "#ffffff"))})
        return paths

    def _make_floaters(self):
        return [{"mark": self.rng.choice((X, O)), "x": self.rng.random(), "y": self.rng.random(),
                 "vx": self.rng.uniform(-0.012, 0.012), "vy": self.rng.uniform(-0.02, -0.006),
                 "size": self.rng.uniform(0.07, 0.15), "angle": self.rng.uniform(0, 6.3),
                 "spin": self.rng.uniform(-0.3, 0.3)} for _ in range(8)]

    def _point_on(self, path, distance):
        distance %= path["total"]
        for index in range(1, len(path["lengths"])):
            if distance <= path["lengths"][index]:
                span = path["lengths"][index] - path["lengths"][index - 1] or 1
                fraction = (distance - path["lengths"][index - 1]) / span
                (ax, ay), (bx, by) = path["points"][index - 1], path["points"][index]
                return ax + (bx - ax) * fraction, ay + (by - ay) * fraction
        return path["points"][-1]

    def _night_content(self, w, h, dt):
        """The circuit board background: pulses of light along the traces, and crosses and noughts drifting upwards."""
        for path in self.paths:
            for index, distance in enumerate(path["pulses"]):
                path["pulses"][index] = (distance + path["speed"] * dt) % path["total"]
                for tail, fade in ((0, 1.0), (0.016 * h, 0.5)):
                    x, y = self._point_on(path, path["pulses"][index] - tail)
                    r = max(3, h * 0.006) * (1.0 if tail == 0 else 0.75)
                    self.canvas.create_oval(x - r, y - r, x + r, y + r, fill=colour(NIGHT_BOTTOM, path["tone"], fade),
                                            outline="", tags="dyn")
        for f in self.floaters:
            f["x"] += f["vx"] * dt
            f["y"] += f["vy"] * dt
            f["angle"] += f["spin"] * dt
            if f["y"] < -0.2:
                f["y"], f["x"] = 1.2, self.rng.random()
            f["x"] %= 1.0
            self.piece(f["mark"], f["x"] * w, f["y"] * h, f["size"] * h, fade=0.8, back=NIGHT_BOTTOM)

    # ---- the school logo
    def _logo(self, cx, cy, size, now):
        """BNTS in big, chunky, solid letters. They drop in one after another, bounce, and a shine sweeps across them, with
        pixel squares in the school's colours sparkling around. 'Banyule Nillumbik Tech School' is spelt out underneath."""
        canvas = self.canvas
        letters = "BNTS"
        gap = size * 0.07
        widths = [self.measure(letter, size) for letter in letters]
        total = sum(widths) + gap * (len(letters) - 1)
        x = cx - total / 2
        cycle = now % 14.0
        depth = max(4, int(size * 0.075))
        sweep = ((now * 0.8) % 3.2) - 0.8
        for index, letter in enumerate(letters):
            lx = x + widths[index] / 2
            x += widths[index] + gap
            arrive = index * 0.22
            if cycle < arrive:
                continue
            progress = (cycle - arrive) / 0.7
            drop = (1 - ease_out_back(progress)) * -size * 1.1 if progress < 1 else 0.0
            hop = math.sin(now * 2.4 + index * 0.8) * size * 0.025 if progress >= 1 else 0.0
            ly = cy + drop + hop
            shine = max(0.0, 1 - abs(sweep - index) / 0.9)
            options = {"text": letter, "font": self.font(size), "anchor": "center", "tags": "dyn"}
            for step in range(depth, 0, -1):                       # the chunky edge, in purple, like a block of the letter
                canvas.create_text(lx + step * 0.9, ly + step * 1.1, fill=colour("#2a1448", PURPLE, 1 - step / depth * 0.55),
                                   **options)
            for dx, dy in ((-3, -3), (3, -3), (-3, 3), (3, 3)):      # a teal rim round the face
                canvas.create_text(lx + dx, ly + dy, fill=TEAL, **options)
            canvas.create_text(lx, ly, fill=colour("#ffffff", "#bff7fa", 1 - shine * 0.9) if shine else "#ffffff", **options)
        # the squares of the school's logo, sparkling round the letters
        if not self.pixels:
            rng = random.Random(5)
            self.pixels = [{"x": rng.uniform(-0.62, 0.62), "y": rng.uniform(-0.75, 0.75), "size": rng.uniform(0.07, 0.17),
                            "phase": rng.uniform(0, 6.3), "tone": rng.choice((TEAL, TEAL2, LTEAL, PURPLE, LILAC, LLILAC)),
                            "speed": rng.uniform(0.6, 1.6)} for _ in range(16)]
        for pixel in self.pixels:
            twinkle = 0.5 + 0.5 * math.sin(now * pixel["speed"] * 2 + pixel["phase"])
            px = cx + pixel["x"] * total * 1.15
            py = cy + pixel["y"] * size - math.sin(now * 0.7 + pixel["phase"]) * size * 0.04
            if abs(px - cx) < total / 2 + size * 0.05 and (abs(py - cy) < size * 0.55 or abs(py - cy - size * 0.74) < size * 0.14):
                continue                                           # not over the letters or the words under them
            half = pixel["size"] * size * (0.45 + 0.55 * twinkle)
            canvas.create_rectangle(px - half, py - half, px + half, py + half, fill=colour(NIGHT_BOTTOM, pixel["tone"], 0.35 + 0.65 * twinkle),
                                    outline="", tags="dyn")
        words = "BANYULE  NILLUMBIK  TECH  SCHOOL"
        reveal = min(1.0, max(0.0, (cycle - 1.1) / 1.0))
        if reveal:
            canvas.create_text(cx, cy + size * 0.74, text=words, fill=colour(NIGHT_BOTTOM, LILAC, reveal), font=self.font(size * 0.15),
                               tags="dyn")

    # ---- the board
    def _board(self, view, cx, cy, size, now, chosen_ghost=True):
        canvas = self.canvas
        left, top, step = cx - size / 2, cy - size / 2, size / 3
        self.rounded(left - size * 0.04, top - size * 0.04, left + size * 1.04, top + size * 1.04, size * 0.08,
                     fill="#0f1c3a", outline=colour("#0f1c3a", LILAC, 0.8), width=max(3, size * 0.012))
        line = max(3, size * 0.022)
        for k in (1, 2):
            canvas.create_line(left + k * step, top + size * 0.06, left + k * step, top + size * 0.94, fill=colour("#0f1c3a", LILAC, 0.5),
                               width=line, capstyle="round", tags="dyn")
            canvas.create_line(left + size * 0.06, top + k * step, left + size * 0.94, top + k * step, fill=colour("#0f1c3a", LILAC, 0.5),
                               width=line, capstyle="round", tags="dyn")
        for index in range(9):
            row, column = divmod(index, 3)
            x, y = left + (column + 0.5) * step, top + (row + 0.5) * step
            mark = view["board"][index]
            if mark:
                self.piece(mark, x, y, step * 0.92, scale=ease_out_back((now - self.pop.get(index, 0)) / 0.4), back="#0f1c3a")
            elif chosen_ghost and view["chosen"] == index and view["dobot"]:
                pulse = 0.5 + 0.5 * math.sin(now * 6)
                self.piece(view["dobot"], x, y, step * 0.92, fade=0.55 + 0.25 * (1 - pulse), back="#0f1c3a")
        if view["line"]:
            self._win_line(view["line"], left, top, step, now)

    def _win_line(self, cells, left, top, step, now):
        canvas = self.canvas
        (r0, c0), (r1, c1) = divmod(cells[0], 3), divmod(cells[-1], 3)
        ax, ay = left + (c0 + 0.5) * step, top + (r0 + 0.5) * step
        bx, by = left + (c1 + 0.5) * step, top + (r1 + 0.5) * step
        length = math.dist((ax, ay), (bx, by)) or 1
        ux, uy = (bx - ax) / length, (by - ay) / length
        ax, ay, bx, by = ax - ux * step * 0.42, ay - uy * step * 0.42, bx + ux * step * 0.42, by + uy * step * 0.42
        pulse = 0.5 + 0.5 * math.sin(now * 5)
        for width, tone in ((step * 0.2, colour("#0f1c3a", GOLD, 0.35 + 0.2 * pulse)), (step * 0.1, GOLD), (step * 0.04, "#ffffff")):
            canvas.create_line(ax, ay, bx, by, fill=tone, width=width, capstyle="round", tags="dyn")

    def _key_chip(self, view, cx, y, h):
        """'You are [X]   Dobot is [O]', as the pieces themselves."""
        if not view["human"]:
            return
        size = h * 0.075
        words = (("You are", cx - h * 0.2, view["human"]), ("Dobot is", cx + h * 0.28, view["dobot"]))
        for label, x, mark in words:
            self.text(x, y, label, h * 0.036, "#ffffff", anchor="e")
            self.piece(mark, x + size * 0.7, y, size, back=self.canvas.cget("bg"))

    # ---- the big pictures
    def _trophy(self, cx, bottom, s, now=0.0):
        """A gold cup on a plinth, with handles, a shine and a star."""
        canvas = self.canvas

        def at(points):
            return [value for dx, dy in points for value in (cx + dx * s, bottom + dy * s)]

        # the plinth
        self.rounded(cx - 0.3 * s, bottom - 0.1 * s, cx + 0.3 * s, bottom, 0.03 * s, fill=GOLD_DARK, outline=GOLD_EDGE, width=2)
        self.rounded(cx - 0.22 * s, bottom - 0.2 * s, cx + 0.22 * s, bottom - 0.1 * s, 0.025 * s, fill=GOLD, outline=GOLD_EDGE, width=2)
        self.rounded(cx - 0.11 * s, bottom - 0.17 * s, cx + 0.11 * s, bottom - 0.13 * s, 0.01 * s, fill="#fff4c4", outline="")
        # the stem
        canvas.create_polygon(at(((-0.05, -0.2), (0.05, -0.2), (0.045, -0.32), (0.11, -0.4), (-0.11, -0.4), (-0.045, -0.32))),
                              fill=GOLD, outline=GOLD_EDGE, width=2, tags="dyn")
        canvas.create_polygon(at(((-0.05, -0.2), (-0.015, -0.2), (-0.012, -0.34), (-0.04, -0.34))), fill=GOLD_LIGHT, outline="", tags="dyn")
        # the handles, drawn first so the cup is in front
        for side in (-1, 1):
            handle = at(((side * 0.28, -0.9), (side * 0.5, -0.92), (side * 0.56, -0.74), (side * 0.42, -0.58), (side * 0.22, -0.52)))
            canvas.create_line(*handle, smooth=True, fill=GOLD_EDGE, width=max(5, 0.1 * s), capstyle="round", tags="dyn")
            canvas.create_line(*handle, smooth=True, fill=GOLD, width=max(3, 0.065 * s), capstyle="round", tags="dyn")
        # the cup
        cup = ((-0.34, -1.0), (-0.34, -1.0), (0.34, -1.0), (0.34, -1.0), (0.32, -0.76), (0.22, -0.54), (0.1, -0.43),
               (0.09, -0.4), (-0.09, -0.4), (-0.1, -0.43), (-0.22, -0.54), (-0.32, -0.76))
        canvas.create_polygon(at(cup), smooth=True, fill=GOLD, outline=GOLD_EDGE, width=2, tags="dyn")
        canvas.create_polygon(at(((0.14, -0.98), (0.3, -0.98), (0.29, -0.76), (0.2, -0.56), (0.1, -0.46), (0.09, -0.46), (0.17, -0.7))),
                              smooth=True, fill=GOLD_DARK, outline="", tags="dyn")                       # the shaded side
        canvas.create_polygon(at(((-0.29, -0.95), (-0.2, -0.95), (-0.22, -0.72), (-0.17, -0.58), (-0.27, -0.72))),
                              smooth=True, fill=GOLD_LIGHT, outline="", tags="dyn")                      # the shine
        canvas.create_oval(cx - 0.34 * s, bottom - 1.05 * s, cx + 0.34 * s, bottom - 0.95 * s, fill=GOLD_LIGHT, outline=GOLD_EDGE,
                           width=2, tags="dyn")
        canvas.create_oval(cx - 0.29 * s, bottom - 1.03 * s, cx + 0.29 * s, bottom - 0.97 * s, fill=GOLD_DARK, outline="", tags="dyn")
        # the star
        star = []
        for k in range(10):
            a = -math.pi / 2 + k * math.pi / 5
            r = 0.15 if k % 2 == 0 else 0.065
            star += [cx + math.cos(a) * r * s, bottom - 0.72 * s + math.sin(a) * r * s]
        canvas.create_polygon(star, fill="#fff7d0", outline=GOLD_EDGE, width=max(1, s * 0.006), tags="dyn")
        for index, (dx, dy, size) in enumerate(((-0.45, -1.08, 0.09), (0.5, -0.85, 0.07), (0.2, -1.2, 0.06))):
            self.sparkle(cx + dx * s, bottom + dy * s, size * s, index * 2.1, now)

    def _sunburst(self, cx, cy, w, h, now):
        reach = math.hypot(w, h)
        for k in range(12):
            a = now * 0.18 + k * math.pi / 8
            half = math.pi / 32
            self.canvas.create_polygon(cx, cy, cx + math.cos(a - half) * reach, cy + math.sin(a - half) * reach,
                                       cx + math.cos(a + half) * reach, cy + math.sin(a + half) * reach,
                                       fill=colour("#4a2a72", GOLD, 0.16), outline="", tags="dyn")
        self.glow(cx, cy, h * 0.55, GOLD, "#4a2a72", 0.5, 9)

    def _face(self, cx, cy, r, now):
        """A glossy sad face: shaded like a ball, glossy eyes, worried brows, a frown and a tear."""
        canvas = self.canvas
        canvas.create_oval(cx - r + r * 0.05, cy - r + r * 0.12, cx + r + r * 0.05, cy + r + r * 0.12, fill="#06101f",
                           outline="", tags="dyn")
        for index, (shade, scale, shift) in enumerate((("#d98a14", 1.0, 0), ("#f0a920", 0.96, -0.02), ("#f8c43a", 0.84, -0.07),
                                                       ("#ffd95a", 0.62, -0.15), ("#ffe58a", 0.36, -0.28))):
            rr = r * scale
            canvas.create_oval(cx - rr, cy - rr + r * shift, cx + rr, cy + rr + r * shift, fill=shade, outline="", tags="dyn")
        bob = math.sin(now * 2) * r * 0.01
        for side in (-1, 1):
            ex, ey = cx + side * 0.37 * r, cy - 0.08 * r + bob
            canvas.create_oval(ex - 0.1 * r, ey - 0.16 * r, ex + 0.1 * r, ey + 0.16 * r, fill="#3a2706", outline="", tags="dyn")
            canvas.create_oval(ex - 0.07 * r, ey - 0.12 * r, ex - 0.005 * r, ey - 0.03 * r, fill="#ffffff", outline="", tags="dyn")
            canvas.create_line(cx + side * 0.62 * r, cy - 0.34 * r, cx + side * 0.2 * r, cy - 0.5 * r, fill="#6b4310",
                               width=max(4, r * 0.075), capstyle="round", tags="dyn")
        mouth = [cx - 0.3 * r, cy + 0.5 * r, cx - 0.15 * r, cy + 0.38 * r, cx, cy + 0.34 * r, cx + 0.15 * r, cy + 0.38 * r,
                 cx + 0.3 * r, cy + 0.5 * r]
        canvas.create_line(*mouth, smooth=True, fill="#6b4310", width=max(5, r * 0.09), capstyle="round", tags="dyn")
        fall = (now * 0.5) % 1.0
        tx, ty = cx - 0.42 * r, cy + 0.08 * r + fall * 0.75 * r
        tear = colour("#5cc0ff", "#f0a920", fall ** 3)
        canvas.create_polygon(tx, ty - 0.17 * r, tx + 0.085 * r, ty, tx + 0.07 * r, ty + 0.08 * r, tx, ty + 0.1 * r,
                              tx - 0.07 * r, ty + 0.08 * r, tx - 0.085 * r, ty, smooth=True, fill=tear, outline="", tags="dyn")

    def _arm(self, bx, by, s, now, trophy=True):
        """The Dobot, drawn like its icon: a white arm with round purple-ringed joints on a flat base."""
        canvas = self.canvas
        sway = math.sin(now * 2) * 0.03
        shoulder = (bx, by - 0.2 * s)
        elbow = (bx + 0.24 * s, by - 0.66 * s)
        wrist = (bx - 0.18 * s + sway * s, by - 0.92 * s)
        # the base, with the dark slot it has on its icon
        self.rounded(bx - 0.46 * s, by - 0.12 * s, bx + 0.46 * s, by + 0.02 * s, 0.05 * s, fill="#e9eef5", outline="#8d99a8", width=3)
        canvas.create_oval(bx + 0.1 * s, by - 0.085 * s, bx + 0.32 * s, by - 0.03 * s, fill="#3b2a5c", outline="", tags="dyn")
        self.rounded(bx - 0.14 * s, by - 0.22 * s, bx + 0.14 * s, by - 0.12 * s, 0.03 * s, fill="#f6f8fb", outline="#8d99a8", width=3)
        for a, b in ((shoulder, elbow), (elbow, wrist)):
            canvas.create_line(*a, *b, fill="#8d99a8", width=max(12, 0.17 * s), capstyle="round", tags="dyn")
            canvas.create_line(*a, *b, fill="#f6f8fb", width=max(8, 0.125 * s), capstyle="round", tags="dyn")
            canvas.create_line(a[0] - 0.02 * s, a[1], b[0] - 0.02 * s, b[1], fill="#ffffff", width=max(2, 0.025 * s),
                               capstyle="round", tags="dyn")
        for x, y in (shoulder, elbow, wrist):
            r = 0.075 * s
            canvas.create_oval(x - r, y - r, x + r, y + r, fill="#ffffff", outline=PURPLE, width=max(3, 0.03 * s), tags="dyn")
            canvas.create_oval(x - r * 0.35, y - r * 0.35, x + r * 0.35, y + r * 0.35, fill=PURPLE, outline="", tags="dyn")
        cup_y = wrist[1] - 0.075 * s
        canvas.create_polygon(wrist[0] - 0.045 * s, cup_y + 0.04 * s, wrist[0] + 0.045 * s, cup_y + 0.04 * s, wrist[0] + 0.1 * s, cup_y - 0.05 * s,
                              wrist[0] - 0.1 * s, cup_y - 0.05 * s, fill="#4b5563", outline="#1f2937", width=2, tags="dyn")
        if trophy:
            self._trophy(wrist[0], cup_y - 0.05 * s, 0.46 * s, now)
        return wrist

    def _warning(self, cx, cy, size, now, tone="#ffd400"):
        """A warning triangle with an exclamation mark, pulsing."""
        pulse = 1 + 0.06 * math.sin(now * 6)
        s = size * pulse
        points = [cx, cy - s * 0.62, cx + s * 0.58, cy + s * 0.4, cx - s * 0.58, cy + s * 0.4]
        self.canvas.create_polygon(points, fill="#000000", outline="#000000", width=int(s * 0.16), joinstyle="round", tags="dyn")
        self.canvas.create_polygon(points, fill=tone, outline=tone, width=int(s * 0.09), joinstyle="round", tags="dyn")
        self.canvas.create_text(cx, cy + s * 0.07, text="!", fill="#101010", font=self.font(s * 0.55), tags="dyn")

    def _tick_badge(self, cx, cy, r, now):
        """A round white badge with a green tick."""
        r *= 1 + 0.04 * math.sin(now * 4)
        self.glow(cx, cy, r * 1.9, "#ffffff", "#1fb455", 0.35, 7)
        self.canvas.create_oval(cx - r, cy - r, cx + r, cy + r, fill="#ffffff", outline="#0b5f2a", width=max(3, r * 0.08), tags="dyn")
        self.canvas.create_line(cx - r * 0.45, cy + r * 0.02, cx - r * 0.12, cy + r * 0.38, cx + r * 0.5, cy - r * 0.34, fill="#1fb455",
                                width=max(5, r * 0.22), capstyle="round", joinstyle="round", tags="dyn")

    def _bar(self, x0, y0, x1, y1, fraction, now=None):
        """A glossy progress bar."""
        r = (y1 - y0) / 2
        self.rounded(x0, y0, x1, y1, r, fill="#0d1730", outline="#ffffff", width=3)
        inner = (x1 - x0 - 10) * min(1.0, max(0.0, fraction))
        if inner > r:
            self.rounded(x0 + 5, y0 + 5, x0 + 5 + inner, y1 - 5, r - 5, fill=TEAL, outline="")
            self.rounded(x0 + 5 + r * 0.3, y0 + 7, x0 + 5 + inner - r * 0.3, y0 + (y1 - y0) * 0.45, r * 0.4, fill=colour(TEAL, "#ffffff", 0.45),
                         outline="")
            if now is not None and fraction < 1.0:
                sx = x0 + 5 + (inner - 40) * ((now * 0.9) % 1.0)
                self.rounded(max(x0 + 5, sx), y0 + 7, min(x0 + 5 + inner, sx + 40), y1 - 7, r * 0.4, fill=colour(TEAL, "#ffffff", 0.6),
                             outline="")

    # ---- the pages
    def _show_start(self, view, w, h, now, dt):
        self._night_content(w, h, dt)
        self._logo(w / 2, h * 0.3, h * 0.24, now)
        self._spinner(w / 2, h * 0.56, h * 0.04, now, back=NIGHT_BOTTOM)
        self.text(w / 2, h * 0.68, view["message"].rstrip("…"), h * 0.07, "#ffffff", strong=True)
        self.text(w / 2, h * 0.78, view["hint"], h * 0.035, LILAC, bold=False)

    def _demo_board(self, cx, cy, size, now):
        """A tiny game that plays itself, round and round, to catch the eye."""
        canvas = self.canvas
        t = now % DEMO_END
        left, top, step = cx - size / 2, cy - size / 2, size / 3
        self.rounded(left - size * 0.12, top - size * 0.12, left + size * 1.12, top + size * 1.12, size * 0.1,
                     fill="#0f1c3a", outline=colour("#0f1c3a", LILAC, 0.6), width=3)
        line = max(3, size * 0.03)
        for k in (1, 2):
            canvas.create_line(left + k * step, top, left + k * step, top + size, fill=colour("#0f1c3a", LILAC, 0.6), width=line,
                               capstyle="round", tags="dyn")
            canvas.create_line(left, top + k * step, left + size, top + k * step, fill=colour("#0f1c3a", LILAC, 0.6), width=line,
                               capstyle="round", tags="dyn")
        for cell, mark, at in DEMO:
            if t >= at:
                row, column = divmod(cell, 3)
                fade = max(0.0, (t - (DEMO_END - 0.8)) / 0.8)
                self.piece(mark, left + (column + 0.5) * step, top + (row + 0.5) * step, step * 0.9,
                           scale=ease_out_back((t - at) / 0.4), fade=fade, back="#0f1c3a")
        if t >= DEMO_WIN_AT and t < DEMO_END - 0.8:
            row_a, col_a = divmod(DEMO_LINE[0], 3)
            row_b, col_b = divmod(DEMO_LINE[2], 3)
            progress = min(1.0, (t - DEMO_WIN_AT) / 0.5)
            ax, ay = left + (col_a + 0.5) * step, top + (row_a + 0.5) * step
            bx, by = left + (col_b + 0.5) * step, top + (row_b + 0.5) * step
            canvas.create_line(ax, ay, ax + (bx - ax) * progress, ay + (by - ay) * progress, fill=GOLD, width=step * 0.09,
                               capstyle="round", tags="dyn")

    def _show_attract(self, view, w, h, now, dt):
        self._night_content(w, h, dt)
        self._logo(w / 2, h * 0.17, h * 0.2, now)
        self.text(w / 2, h * 0.43, "TIC-TAC-TOE", h * 0.085, "#ffffff", strong=True)
        self.text(w / 2, h * 0.505, "Can you beat the Dobot?", h * 0.04, LTEAL)
        self._demo_board(w / 2, h * 0.67, h * 0.17, now)
        pulse = 0.5 + 0.5 * math.sin(now * 3)
        words = view["message"]
        half = self.measure(words, h * 0.045) / 2 + h * 0.06
        y = h * 0.855
        # ripples spreading out from the button, as if it had just been touched
        for k in range(2):
            phase = (now * 0.7 + k * 0.5) % 1.0
            grow = h * 0.07 * phase
            self.rounded(w / 2 - half - grow, y - h * 0.045 - grow, w / 2 + half + grow, y + h * 0.045 + grow, h * 0.05 + grow,
                         fill="", outline=colour(NIGHT_BOTTOM, TEAL, 0.6 * (1 - phase)), width=3)
        self.pill(w / 2 - half, y - h * 0.045, w / 2 + half, y + h * 0.045, colour(TEAL2, "#0a6f76", 0.3 + 0.2 * pulse))
        self.text(w / 2, y, words, h * 0.045, "#ffffff")
        # a cross and a nought hop on either side, asking to be picked up
        for side, mark, phase in ((-1, X, 0.0), (1, O, math.pi)):
            hop = abs(math.sin(now * 3 + phase))
            self.piece(mark, w / 2 + side * (half + h * 0.09), y - hop * h * 0.04, h * 0.1, back=NIGHT_BOTTOM)
            self.canvas.create_oval(w / 2 + side * (half + h * 0.09) - h * 0.03 * (1 - hop * 0.4), y + h * 0.045,
                                    w / 2 + side * (half + h * 0.09) + h * 0.03 * (1 - hop * 0.4), y + h * 0.055,
                                    fill=colour(NIGHT_BOTTOM, "#000000", 0.5), outline="", tags="dyn")
        self.text(w / 2, h * 0.945, view["hint"], h * 0.031, LILAC, bold=False)

    def _spinner(self, cx, cy, r, now, tone=TEAL, back="#0d1730"):
        """A ring with a bright arc chasing round it: the screen is busy, and it is working."""
        width = max(4, r * 0.24)
        self.canvas.create_oval(cx - r, cy - r, cx + r, cy + r, outline=colour(back, tone, 0.25), width=width, tags="dyn")
        self.canvas.create_arc(cx - r, cy - r, cx + r, cy + r, start=-(now * 280) % 360, extent=100, style="arc", outline=tone,
                               width=width, tags="dyn")

    def _show_mat(self, view, w, h, now, dt):
        """The Dobot is looking over the mat: waiting for a piece to be put back, or scanning it before the next player."""
        self._night_content(w, h, dt)
        waiting = view["mat_phase"] == "waiting" and view["problem"] and view["problem"] != "Looking closely at the mat…"
        title = "PLEASE CHECK THE MAT" if waiting else "CHECKING THE MAT"
        self.text(w / 2, h * 0.14, title, h * 0.09, "#ffffff", strong=True)
        self._arm(w * 0.27, h * 0.7, h * 0.34, now, trophy=False)
        self._spinner(w * 0.7, h * 0.44, h * 0.07, now, tone=GOLD if waiting else TEAL, back=NIGHT_BOTTOM)
        if waiting:
            self.text(w * 0.7, h * 0.62, view["problem"], h * 0.042, "#ffffff", width=w * 0.38)
            self.text(w * 0.7, h * 0.8, "The Dobot checks again by itself.", h * 0.032, LILAC, bold=False, width=w * 0.38)
        else:
            words = {"resting": "The Dobot is moving out of the way…", "scanning": "Scanning the mat…"}.get(
                view["mat_phase"], "The Dobot is looking at the mat…")
            self.text(w * 0.7, h * 0.62, words, h * 0.042, "#ffffff", width=w * 0.38)
            if view["scan"] is not None:
                self._bar(w * 0.52, h * 0.74, w * 0.88, h * 0.79, view["scan"], now)
        self.text(w / 2, h * 0.94, view["hint"], h * 0.03, LILAC, bold=False)

    def _show_player(self, view, w, h, now, dt):
        self._tick_badge(w * 0.5 - self.measure("YOUR TURN", h * 0.12) / 2 - h * 0.1, h * 0.1, h * 0.05, now)
        self.text(w / 2, h * 0.1, "YOUR TURN", h * 0.12, "#ffffff", strong=True, edge="#0b5f2a")
        self.text(w / 2, h * 0.205, view["hint"], h * 0.042, "#eaffee", edge="#0b5f2a")
        self._board(view, w / 2, h * 0.58, min(w * 0.5, h * 0.6), now)
        self._key_chip(view, w / 2, h * 0.935, h)

    def _show_dobot(self, view, w, h, now, dt):
        half = self.measure("DOBOT'S TURN", h * 0.12) / 2
        for side in (-1, 1):
            self._warning(w / 2 + side * (half + h * 0.1), h * 0.145, h * 0.12, now)
        self.text(w / 2, h * 0.145, "DOBOT'S TURN", h * 0.12, "#ffffff", strong=True, edge="#5a0a0f")
        words = "DO NOT GO NEAR THE BOARD"
        wide = self.measure(words, h * 0.05) / 2 + h * 0.04
        self.pill(w / 2 - wide, h * 0.235 - h * 0.04, w / 2 + wide, h * 0.235 + h * 0.04, "#ffd400", edge="#7a5a00", width=3)
        self.text(w / 2, h * 0.235, words, h * 0.05, "#2a1a00", shadow=False)
        self._board(view, w / 2, h * 0.58, min(w * 0.5, h * 0.5), now)
        self._working(view, w, h, now)

    def _working(self, view, w, h, now):
        """What the Dobot is up to, so nobody wonders whether it has stopped: three steps with a spinner on the current one."""
        steps = (("thinking", "Thinking"), ("moving", "Moving a piece"), ("checking", "Checking the board"))
        current = next((index for index, (name, _) in enumerate(steps) if name == view["phase"]), 0)
        y, r, size = h * 0.915, h * 0.03, h * 0.032
        dots = "." * (int(now * 2.5) % 4)
        widths = [r * 2.6 + self.measure(label + "...", size) for _, label in steps]
        gap = h * 0.05
        x = w / 2 - (sum(widths) + gap * (len(steps) - 1)) / 2
        for index, (_, label) in enumerate(steps):
            cx = x + r
            if index < current:
                self.canvas.create_oval(cx - r, y - r, cx + r, y + r, fill="#ffffff", outline="", tags="dyn")
                self.canvas.create_line(cx - r * 0.5, y, cx - r * 0.1, y + r * 0.45, cx + r * 0.55, y - r * 0.4, fill="#1fb455",
                                        width=max(3, r * 0.25), capstyle="round", joinstyle="round", tags="dyn")
            elif index == current:
                self._spinner(cx, y, r, now, tone="#ffffff", back="#7d0e14")
            else:
                self.canvas.create_oval(cx - r, y - r, cx + r, y + r, outline=colour("#7d0e14", "#ffffff", 0.35), width=3, tags="dyn")
            fill = "#ffffff" if index == current else colour("#7d0e14", "#ffffff", 0.55)
            self.text(cx + r * 1.6, y, label + (dots if index == current else ""), size, fill, anchor="w", shadow=False,
                      strong=index == current)
            x += widths[index] + gap

    def _countdown(self, view, w, h, now):
        remaining = view["remaining"]
        if remaining is None:
            return
        pulse = 0.5 + 0.5 * math.sin(now * 4)
        words = "Touch the screen to reset the board"
        half = self.measure(words, h * 0.043) / 2 + h * 0.2
        y = h * 0.885
        self.pill(w / 2 - half, y - h * 0.05, w / 2 + half, y + h * 0.05, colour("#14284a", TEAL, 0.25 + 0.2 * pulse), edge="#ffffff")
        self.text(w / 2 - h * 0.05, y, words, h * 0.043, "#ffffff", shadow=False)
        cx, r = w / 2 + half - h * 0.075, h * 0.036
        self.canvas.create_oval(cx - r, y - r, cx + r, y + r, outline="#2a4066", width=max(4, r * 0.28), tags="dyn")
        fraction = min(1.0, remaining / 5.0)
        self.canvas.create_arc(cx - r, y - r, cx + r, y + r, start=90, extent=359.9 * fraction, style="arc", outline=GOLD,
                               width=max(4, r * 0.28), tags="dyn")
        self.text(cx, y, str(view["countdown"]), r * 1.1, "#ffffff", shadow=False)

    def _show_over(self, view, w, h, now, dt):
        result = view["result"]
        if result == "player":
            self._sunburst(w / 2, h * 0.5, w, h, now)
            for piece in self.confetti:
                fall = ((now * piece["speed"] + piece["start"]) % 1.0)
                x = (piece["x"] + math.sin(now * 2 + piece["phase"]) * piece["sway"]) * w
                y = fall * (h + 40) - 20
                size = piece["size"] * h
                spin = now * 3 + piece["phase"]
                dx, dy = math.cos(spin) * size, math.sin(spin) * size * 0.5
                self.canvas.create_polygon(x - dx, y - dy, x + dy, y + dx, x + dx, y + dy, x - dy, y - dx,
                                           fill=piece["colour"], outline="", tags="dyn")
            bounce = abs(math.sin(now * 2.2)) * h * 0.012
            self._trophy(w / 2, h * 0.76 - bounce, h * 0.4, now)
            self.text(w / 2, h * 0.115, "YOU WIN!", h * 0.15, GOLD, strong=True, edge="#3a1a00")
            self.text(w / 2, h * 0.225, "Brilliant game!", h * 0.05, "#ffffff", edge="#2a1448")
        elif result == "dobot":
            for drop in self.rain:
                x = drop["x"] * w
                y = ((now * drop["speed"] + drop["start"]) % 1.0) * (h * 1.1) - h * 0.05
                self.canvas.create_line(x, y, x - h * 0.006, y + drop["length"] * h, fill="#2f4a7a", width=2, tags="dyn")
            self._face(w * 0.27, h * 0.5, h * 0.2, now)
            self._arm(w * 0.78, h * 0.83, h * 0.36, now)
            self.text(w / 2, h * 0.115, "DOBOT WINS", h * 0.14, "#ffffff", strong=True, edge="#0a1222")
            self.text(w / 2, h * 0.22, "Better luck next time!", h * 0.05, "#bcd0ee", edge="#0a1222")
        else:
            size = h * 0.3
            self.piece(X, w * 0.3, h * 0.5, size, scale=1 + 0.03 * math.sin(now * 3), back="#128a94")
            self.piece(O, w * 0.7, h * 0.5, size, scale=1 + 0.03 * math.sin(now * 3 + 1.5), back="#128a94")
            r = h * 0.07
            self.canvas.create_oval(w / 2 - r, h * 0.5 - r, w / 2 + r, h * 0.5 + r, fill="#ffffff", outline=LLILAC, width=4, tags="dyn")
            for dy in (-0.015, 0.015):
                self.canvas.create_line(w / 2 - r * 0.5, h * (0.5 + dy), w / 2 + r * 0.5, h * (0.5 + dy), fill=PURPLE,
                                        width=max(4, r * 0.18), capstyle="round", tags="dyn")
            self.text(w / 2, h * 0.115, "IT'S A DRAW!", h * 0.14, "#ffffff", strong=True, edge="#0a4a50")
            self.text(w / 2, h * 0.22, "Evenly matched. Well played!", h * 0.05, "#e6fdff", edge="#0a4a50")
        self._countdown(view, w, h, now)

    def _show_reset(self, view, w, h, now, dt):
        self._night_content(w, h, dt)
        done, total = view["progress"]
        self.text(w / 2, h * 0.1, "RESETTING THE BOARD", h * 0.09, "#ffffff", strong=True)
        self.text(w / 2, h * 0.19, "The Dobot is putting the pieces away", h * 0.04, LILAC)
        self._board({**view, "line": ()}, w * 0.4, h * 0.5, min(w * 0.34, h * 0.42), now, chosen_ghost=False)
        self._arm(w * 0.78, h * 0.72, h * 0.36, now, trophy=False)
        fraction = done / total if total else 0.0
        self._bar(w * 0.18, h * 0.8, w * 0.82, h * 0.86, fraction, now)
        self.text(w / 2, h * 0.925, f"{done} of {total} pieces" if total else "Nearly done…", h * 0.043, "#ffffff")

    def _show_fault(self, view, w, h, now, dt):
        self._warning(w / 2, h * 0.2, h * 0.2, now)
        self.text(w / 2, h * 0.43, view["message"].upper(), h * 0.085, "#ffffff", strong=True, edge="#3a0d10")
        self.text(w / 2, h * 0.58, view["hint"], h * 0.04, "#ffd1d1", width=w * 0.8)
        self.text(w / 2, h * 0.9, "Staff: hold the screen for 10 seconds for the menu", h * 0.032, "#e9a7a7", bold=False)

    def _show_away(self, view, w, h, now, dt):
        self._show_start(view, w, h, now, dt)

    # ---- the hold bar and the staff menu
    def _hold_bar(self, fraction, w, h):
        x0, x1, y0, y1 = w * 0.2, w * 0.8, h * 0.88, h * 0.94
        self.rounded(x0 - 24, y0 - h * 0.085, x1 + 24, y1 + 22, 26, fill="#101a2e", outline="#ffffff", width=3)
        self.text(w / 2, y0 - h * 0.04, "Keep holding for the staff menu…", h * 0.036, "#ffffff", shadow=False)
        self._bar(x0, y0, x1, y1, fraction)

    def _button(self, label, y, action, w, h, tone="#2b4a78"):
        x0, x1, y0, y1 = w * 0.25, w * 0.75, y, y + h * 0.085
        self.pill(x0, y0, x1, y1, tone)
        self.text((x0 + x1) / 2, (y0 + y1) / 2, label, h * 0.04, "#ffffff", shadow=False)
        self.buttons.append((x0, y0, x1, y1, action))

    def _menu(self, view, w, h):
        c = self.c
        self.rounded(w * 0.18, h * 0.06, w * 0.82, h * 0.94, h * 0.04, fill="#0e1830", outline=TEAL, width=4)
        if view["menu"] == "confirm":
            self.text(w / 2, h * 0.24, "Start the calibration again?", h * 0.06, "#ffffff", shadow=False)
            self.text(w / 2, h * 0.34, "The setup that is saved now is kept aside, so it can be used again.", h * 0.032,
                      LILAC, shadow=False, width=w * 0.56)
            self._button("Yes, start again", h * 0.5, c.menu_reset, w, h, "#7a1e22")
            self._button("No, go back", h * 0.64, lambda: setattr(c, "menu", "main"), w, h)
            return
        self.text(w / 2, h * 0.11, "Showcase menu", h * 0.055, "#ffffff", shadow=False)
        rows = [("Reset the board: Dobot tidies up", c.menu_tidy, "#1d7a52"),
                ("Setup: check it and adjust", c.menu_setup, "#2b4a78"),
                ("Reset: calibrate from the start", c.ask_reset, "#5b3a78"),
                (f"Difficulty: {view['level']}", c.cycle_level, "#2b4a78"),
                (f"Screen turned round: {'on' if view['turned'] else 'off'}", c.turn_screen, "#2b4a78")]
        if view["fault"]:
            rows.append(("Try again", c.retry, "#1d7a52"))
        if view["skip"]:
            rows.append(("Carry on without the mat check", c.menu_skip, "#1d7a52"))
        rows += [("Back to the showcase", c.close_menu, "#3a4a60"), ("Leave the showcase", c.leave, "#4b2a63")]
        for index, (label, action, tone) in enumerate(rows):
            self._button(label, h * (0.17 + 0.078 * index), action, w, h, tone)
