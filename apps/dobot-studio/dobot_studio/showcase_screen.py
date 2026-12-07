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
from .showcase import HOLD_MENU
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


def background_for(view):
    if view["state"] == "over":
        return {"player": "gold", "dobot": "slate", "draw": "teal"}[view["result"]]
    return SHOWS[view["state"]]


def ease_out_back(t):
    """0 to 1 with a little overshoot, for a piece popping onto the board."""
    t = min(1.0, max(0.0, t)) - 1
    return 1 + 2.70158 * t ** 3 + 1.70158 * t ** 2


class TurnableCanvas:
    """A canvas that draws a picture turned on the glass: 0, 90, 180 or 270 degrees clockwise.

    The pages are drawn in the picture's own (logical) size, ``w`` by ``h``. Every shape is put where that point lands
    on the glass, text is turned with it and arcs are swung round, so the picture is exactly the normal one, rotated.
    On a portrait stand (90 or 270) the logical picture is as tall as the glass is wide.
    """

    def __init__(self, canvas):
        self.raw = canvas
        self.rotation, self.w, self.h = 0, 1, 1

    def __getattr__(self, name):
        return getattr(self.raw, name)

    @property
    def turned(self):
        return bool(self.rotation)

    @property
    def portrait(self):
        return self.rotation in (90, 270)

    def logical_size(self, glass_w, glass_h):
        return (glass_h, glass_w) if self.portrait else (glass_w, glass_h)

    def to_glass(self, x, y):
        if self.rotation == 90:
            return self.h - y, x
        if self.rotation == 180:
            return self.w - x, self.h - y
        if self.rotation == 270:
            return y, self.w - x
        return x, y

    def to_picture(self, x, y):
        """Where a touch on the glass is in the picture (the way back from ``to_glass``)."""
        if self.rotation == 90:
            return y, self.h - x
        if self.rotation == 180:
            return self.w - x, self.h - y
        if self.rotation == 270:
            return self.w - y, x
        return x, y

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
        if not self.rotation:
            return flat
        out = []
        for index in range(0, len(flat) - 1, 2):
            out.extend(self.to_glass(flat[index], flat[index + 1]))
        return out

    def create_line(self, *args, **options):
        return self.raw.create_line(*self._at(args), **options)

    def create_oval(self, *args, **options):
        return self.raw.create_oval(*self._at(args), **options)

    def create_rectangle(self, *args, **options):
        return self.raw.create_rectangle(*self._at(args), **options)

    def create_polygon(self, *args, **options):
        return self.raw.create_polygon(*self._at(args), **options)

    def create_arc(self, *args, **options):
        if self.rotation:
            options["start"] = (options.get("start", 0) - self.rotation) % 360       # (Tk measures angles anticlockwise)
        return self.raw.create_arc(*self._at(args), **options)

    def create_text(self, *args, **options):
        if self.rotation:
            options["angle"] = (options.get("angle", 0) - self.rotation) % 360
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
        self.raw.bind("<B1-Motion>", self._drag)       # a finger that slides a little is still holding
        self.raw.bind("<ButtonPress-3>", lambda _event: self.c.open_menu())     # a touch screen's long press may arrive as this
        for target in (self.win, self.raw):
            target.bind("<Escape>", lambda _event: self.c.escape())      # the keyboard's way out, for staff
        self.key = None
        self.touch = None
        self.buttons = []
        self.floaters, self.paths, self.confetti, self.rain = [], [], [], []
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
    def _drag(self, event):
        if not self.c.menu:
            self.touch = self.canvas.to_picture(event.x, event.y)
            self.c.press()                                    # (a repeat while down changes nothing; after a flicker it resumes)

    def _press(self, event):
        x, y = self.canvas.to_picture(event.x, event.y)       # the picture may be turned on the glass: so is a touch
        if self.c.menu:
            if not self.c.menu_touchable():
                return                                        # the finger that opened the menu is still down
            for x0, y0, x1, y1, action in self.buttons:
                if x0 <= x <= x1 and y0 <= y <= y1:
                    action()
                    return
            return
        self.touch = (x, y)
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
        """Words with a drop shadow, or (strong) a dark edge all round so they read on any colour.

        Words that would run off the picture are made smaller to fit it (a portrait picture is not as wide)."""
        if not width:
            wide = self.measure(words, pixels, bold)
            limit = self.canvas.w * 0.94
            if wide > limit:
                pixels = max(10, pixels * limit / wide)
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
        glass_w, glass_h = canvas.winfo_width(), canvas.winfo_height()
        if glass_w < 60 or glass_h < 60:
            return
        self.c.watch_hold()
        view = self.c.view()
        canvas.rotation = view["rotation"]
        w, h = canvas.logical_size(glass_w, glass_h)
        canvas.w, canvas.h = w, h
        now = monotonic()
        dt = min(0.1, now - self.last)
        self.last = now
        look = background_for(view)
        key = (look, w, h, canvas.rotation)
        if key != self.key:
            self._paint(look, w, h)
            self.key = key
        canvas.delete("dyn")
        self.buttons = []
        getattr(self, f"_show_{view['state']}")(view, w, h, now, dt)
        if look == "red":
            pulse = 0.5 + 0.5 * math.sin(now * 5)
            canvas.create_rectangle(8, 8, w - 8, h - 8, outline=colour("#ff6a60", "#ffffff", 0.3 * pulse),
                                    width=max(6, h // 90), tags="dyn")
        self._touch_ring(w, h)
        if view["hold"] is not None:
            self._hold_bar(view["hold"], w, h)
        if view["menu"]:
            self._menu(view, w, h)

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

    # ---- the pages. They are drawn for a landscape or a portrait picture: sizes go by the shorter side (u), places by fractions
    def _spinner(self, cx, cy, r, now, tone=TEAL, back="#0d1730"):
        """A ring with a bright arc chasing round it: the screen is busy, and it is working."""
        width = max(4, r * 0.24)
        self.canvas.create_oval(cx - r, cy - r, cx + r, cy + r, outline=colour(back, tone, 0.25), width=width, tags="dyn")
        self.canvas.create_arc(cx - r, cy - r, cx + r, cy + r, start=-(now * 280) % 360, extent=100, style="arc", outline=tone,
                               width=width, tags="dyn")

    def _hourglass(self, cx, cy, size, now, tone="#ffd400", glass="#ffffff", back="#7d0e14"):
        """An hourglass. The sand runs from the top to the bottom, and then it turns over and starts again.

        It is the only picture of 'the Dobot is working' on the red screen, in place of a game board that players
        mistook for something to play on."""
        run, turn = 4.2, 0.9
        t = now % (run + turn)
        draining = t < run
        fraction = t / run if draining else 1.0
        angle = 0.0 if draining else math.pi * (1 - (1 - (t - run) / turn) ** 3)           # eased turn, 0 to 180 degrees
        half, width = size / 2, size * 0.17                      # half the height of the glass part, and half its width
        sin, cos = math.sin(angle), math.cos(angle)

        def put(*points):
            out = []
            for x, y in points:
                out += [cx + x * cos - y * sin, cy + x * sin + y * cos]
            return out

        canvas = self.canvas
        lip = size * 0.07
        # the frame: a cap at each end and two posts
        for side in (-1, 1):
            canvas.create_polygon(put((-width * 1.35, side * half), (width * 1.35, side * half),
                                      (width * 1.35, side * (half + lip)), (-width * 1.35, side * (half + lip))),
                                  fill=tone, outline=colour(tone, "#000000", 0.45), width=max(2, size * 0.012), tags="dyn")
        # the glass
        shade = colour(back, glass, 0.18)
        for side in (-1, 1):
            canvas.create_polygon(put((-width, side * half), (width, side * half), (0, 0)), fill=shade, outline="", tags="dyn")
        # the sand
        sand = colour(tone, "#ffffff", 0.15)
        top, bottom = 1 - fraction, fraction
        if top > 0.002:
            height = half * math.sqrt(top)
            canvas.create_polygon(put((0, 0), (-width * height / half, -height), (width * height / half, -height)), fill=sand,
                                  outline="", tags="dyn")
        if bottom > 0.002:
            height = half * (1 - math.sqrt(1 - bottom))
            lower = half - height
            canvas.create_polygon(put((-width * lower / half, lower), (width * lower / half, lower), (width, half), (-width, half)),
                                  fill=sand, outline="", tags="dyn")
        if draining and fraction < 0.985:
            canvas.create_line(put((0, 0), (0, half - half * (1 - math.sqrt(1 - bottom)))), fill=sand, width=max(2, size * 0.014),
                               tags="dyn")
        # the outline of the glass, and its shine
        for side in (-1, 1):
            canvas.create_polygon(put((-width, side * half), (width, side * half), (0, 0)), fill="", outline=glass,
                                  width=max(3, size * 0.022), joinstyle="round", tags="dyn")
            canvas.create_line(put((-width * 0.62, side * half * 0.92), (-width * 0.2, side * half * 0.3)),
                               fill=colour(shade, "#ffffff", 0.7), width=max(2, size * 0.014), capstyle="round", tags="dyn")

    def _show_start(self, view, w, h, now, dt):
        u = min(w, h)
        self._night_content(w, h, dt)
        self._logo(w / 2, h * 0.3, u * 0.24, now)
        self._spinner(w / 2, h * 0.56, u * 0.04, now, back=NIGHT_BOTTOM)
        self.text(w / 2, h * 0.68, view["message"].rstrip("…"), u * 0.07, "#ffffff", strong=True)
        self.text(w / 2, h * 0.78, view["hint"], u * 0.035, LILAC, bold=False)

    def _show_attract(self, view, w, h, now, dt):
        u = min(w, h)
        self._night_content(w, h, dt)
        tall = h > w
        self._logo(w / 2, h * (0.2 if tall else 0.19), u * (0.23 if tall else 0.2), now)
        self.text(w / 2, h * (0.4 if tall else 0.43), "TIC-TAC-TOE", u * 0.1, "#ffffff", strong=True)
        self.text(w / 2, h * (0.46 if tall else 0.51), "Can you beat the Dobot?", u * 0.05, LTEAL)
        # a cross and a nought hop in the middle, asking to be picked up
        y = h * (0.62 if tall else 0.7)
        big = u * (0.26 if tall else 0.17)
        for side, mark, phase in ((-1, X, 0.0), (1, O, math.pi)):
            hop = abs(math.sin(now * 3 + phase))
            x = w / 2 + side * u * (0.22 if tall else 0.24)
            self.piece(mark, x, y - hop * big * 0.25, big, back=NIGHT_BOTTOM)
            r = big * 0.27 * (1 - hop * 0.4)
            self.canvas.create_oval(x - r, y + big * 0.58, x + r, y + big * 0.66, fill=colour(NIGHT_BOTTOM, "#000000", 0.5), outline="",
                                    tags="dyn")
        pulse = 0.5 + 0.5 * math.sin(now * 3)
        words = view["message"]
        size = self.fit(words, u * 0.048, w * 0.8)
        half = self.measure(words, size) / 2 + u * 0.06
        y = h * (0.84 if tall else 0.86)
        for k in range(2):                 # ripples spreading out, as if it had just been touched
            phase = (now * 0.7 + k * 0.5) % 1.0
            grow = u * 0.07 * phase
            self.rounded(w / 2 - half - grow, y - u * 0.05 - grow, w / 2 + half + grow, y + u * 0.05 + grow, u * 0.05 + grow,
                         fill="", outline=colour(NIGHT_BOTTOM, TEAL, 0.6 * (1 - phase)), width=3)
        self.pill(w / 2 - half, y - u * 0.05, w / 2 + half, y + u * 0.05, colour(TEAL2, "#0a6f76", 0.3 + 0.2 * pulse))
        self.text(w / 2, y, words, size, "#ffffff")
        self.text(w / 2, h * 0.945, view["hint"], u * 0.032, LILAC, bold=False)

    def fit(self, words, pixels, limit, bold=True):
        """The size to draw words at so that they are no wider than limit."""
        wide = self.measure(words, pixels, bold)
        return pixels if wide <= limit else pixels * limit / wide

    def _show_mat(self, view, w, h, now, dt):
        """The Dobot is looking over the mat: waiting for a piece to be put back, or scanning it before the next player."""
        u, tall = min(w, h), h > w
        self._night_content(w, h, dt)
        waiting = view["mat_phase"] == "waiting" and view["problem"] and view["problem"] != "Looking closely at the mat…"
        self.text(w / 2, h * 0.11, "PLEASE CHECK" if waiting else "CHECKING", u * 0.11, "#ffffff", strong=True)
        self.text(w / 2, h * (0.19 if tall else 0.2), "THE MAT", u * 0.11, "#ffffff", strong=True)
        cx = w / 2 if tall else w * 0.7
        self._spinner(cx, h * (0.38 if tall else 0.46), u * 0.1, now, tone=GOLD if waiting else TEAL, back=NIGHT_BOTTOM)
        if waiting:
            self.text(cx, h * (0.54 if tall else 0.65), view["problem"], u * 0.052, "#ffffff", width=min(w * 0.88, u * 0.9))
            self.text(cx, h * (0.68 if tall else 0.82), "The Dobot checks again by itself.", u * 0.034, LILAC, bold=False,
                      width=min(w * 0.88, u * 0.9))
        else:
            words = {"resting": "The Dobot is moving out of the way…", "scanning": "Scanning the mat…"}.get(
                view["mat_phase"], "The Dobot is looking at the mat…")
            self.text(cx, h * (0.54 if tall else 0.65), words, u * 0.05, "#ffffff", width=min(w * 0.88, u * 0.9))
            if view["scan"] is not None:
                self._bar(cx - u * 0.4, h * (0.64 if tall else 0.75), cx + u * 0.4, h * (0.64 if tall else 0.75) + u * 0.06,
                          view["scan"], now)
        if tall:
            self._arm(w * 0.5, h * 0.97, u * 0.34, now, trophy=False)
        else:
            self._arm(w * 0.27, h * 0.7, h * 0.34, now, trophy=False)

    def _show_player(self, view, w, h, now, dt):
        u, tall = min(w, h), h > w
        self.text(w / 2, h * (0.12 if tall else 0.12), "YOUR TURN", u * 0.15, "#ffffff", strong=True, edge="#0b5f2a")
        self._tick_badge(w / 2, h * (0.4 if tall else 0.5), u * (0.2 if tall else 0.15), now)
        self.text(w / 2, h * (0.66 if tall else 0.8), view["hint"], u * 0.052, "#eaffee", edge="#0b5f2a", width=w * 0.86)
        self._key_chip(view, w / 2, h * 0.92, u)

    def _show_dobot(self, view, w, h, now, dt):
        u, tall = min(w, h), h > w
        title = "DOBOT'S TURN"
        if tall:
            for x in (w * 0.16, w * 0.84):
                self._warning(x, h * 0.075, u * 0.13, now)
        else:
            half = self.measure(title, u * 0.13) / 2
            for side in (-1, 1):
                self._warning(w / 2 + side * (half + u * 0.1), h * 0.145, u * 0.12, now)
        self.text(w / 2, h * (0.16 if tall else 0.145), title, u * 0.13, "#ffffff", strong=True, edge="#5a0a0f")
        words = "DO NOT GO NEAR THE BOARD"
        size = self.fit(words, u * 0.05, w * 0.84)
        wide = self.measure(words, size) / 2 + u * 0.04
        y = h * (0.25 if tall else 0.235)
        self.pill(w / 2 - wide, y - u * 0.045, w / 2 + wide, y + u * 0.045, "#ffd400", edge="#7a5a00", width=3)
        self.text(w / 2, y, words, size, "#2a1a00", shadow=False)
        self._hourglass(w / 2, h * (0.5 if tall else 0.6), u * (0.55 if tall else 0.4), now)
        self._working(view, w, h, now)

    def _working(self, view, w, h, now):
        """What the Dobot is up to, so nobody wonders whether it has stopped: three steps with a spinner on the current one."""
        u, tall = min(w, h), h > w
        steps = (("thinking", "Thinking"), ("moving", "Moving a piece"), ("checking", "Checking the board"))
        current = next((index for index, (name, _) in enumerate(steps) if name == view["phase"]), 0)
        r, size = u * 0.03, u * 0.036
        dots = "." * (int(now * 2.5) % 4)
        widths = [r * 2.6 + self.measure(label + "...", size) for _, label in steps]
        gap = u * 0.05
        if tall:
            ys = [h * 0.79 + k * u * 0.105 for k in range(3)]
            xs = [w / 2 - max(widths) / 2] * 3
        else:
            x = w / 2 - (sum(widths) + gap * 2) / 2
            ys, xs = [h * 0.915] * 3, []
            for width in widths:
                xs.append(x)
                x += width + gap
        for index, (_, label) in enumerate(steps):
            cx, y = xs[index] + r, ys[index]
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

    def _countdown(self, view, w, h, now):
        remaining = view["remaining"]
        if remaining is None:
            return
        u = min(w, h)
        pulse = 0.5 + 0.5 * math.sin(now * 4)
        words = "Touch the screen to reset the board"
        size = self.fit(words, u * 0.043, w * 0.62)
        half = min(w * 0.47, self.measure(words, size) / 2 + u * 0.2)
        y = h * 0.885
        self.pill(w / 2 - half, y - u * 0.055, w / 2 + half, y + u * 0.055, colour("#14284a", TEAL, 0.25 + 0.2 * pulse), edge="#ffffff")
        self.text(w / 2 - u * 0.05, y, words, size, "#ffffff", shadow=False)
        cx, r = w / 2 + half - u * 0.085, u * 0.04
        self.canvas.create_oval(cx - r, y - r, cx + r, y + r, outline="#2a4066", width=max(4, r * 0.28), tags="dyn")
        fraction = min(1.0, remaining / 5.0)
        self.canvas.create_arc(cx - r, y - r, cx + r, y + r, start=90, extent=359.9 * fraction, style="arc", outline=GOLD,
                               width=max(4, r * 0.28), tags="dyn")
        self.text(cx, y, str(view["countdown"]), r * 1.1, "#ffffff", shadow=False)

    def _show_over(self, view, w, h, now, dt):
        u, tall = min(w, h), h > w
        result = view["result"]
        if result == "player":
            self._sunburst(w / 2, h * 0.5, w, h, now)
            for piece in self.confetti:
                fall = ((now * piece["speed"] + piece["start"]) % 1.0)
                x = (piece["x"] + math.sin(now * 2 + piece["phase"]) * piece["sway"]) * w
                y = fall * (h + 40) - 20
                size = piece["size"] * u
                spin = now * 3 + piece["phase"]
                dx, dy = math.cos(spin) * size, math.sin(spin) * size * 0.5
                self.canvas.create_polygon(x - dx, y - dy, x + dy, y + dx, x + dx, y + dy, x - dy, y - dx,
                                           fill=piece["colour"], outline="", tags="dyn")
            bounce = abs(math.sin(now * 2.2)) * u * 0.012
            self._trophy(w / 2, h * (0.7 if tall else 0.78) - bounce, u * (0.62 if tall else 0.4), now)
            self.text(w / 2, h * 0.115, "YOU WIN!", u * 0.17, GOLD, strong=True, edge="#3a1a00")
            self.text(w / 2, h * (0.2 if tall else 0.225), "Brilliant game!", u * 0.06, "#ffffff", edge="#2a1448")
        elif result == "dobot":
            for drop in self.rain:
                x = drop["x"] * w
                y = ((now * drop["speed"] + drop["start"]) % 1.0) * (h * 1.1) - h * 0.05
                self.canvas.create_line(x, y, x - u * 0.006, y + drop["length"] * u, fill="#2f4a7a", width=2, tags="dyn")
            if tall:
                self._face(w * 0.5, h * 0.4, u * 0.27, now)
                self._arm(w * 0.5, h * 0.92, u * 0.5, now)
            else:
                self._face(w * 0.27, h * 0.5, h * 0.2, now)
                self._arm(w * 0.78, h * 0.83, h * 0.36, now)
            self.text(w / 2, h * 0.115, "DOBOT WINS", u * 0.15, "#ffffff", strong=True, edge="#0a1222")
            self.text(w / 2, h * (0.2 if tall else 0.22), "Better luck next time!", u * 0.055, "#bcd0ee", edge="#0a1222")
        else:
            size = u * (0.34 if tall else 0.3)
            if tall:
                spots = ((w / 2, h * 0.34), (w / 2, h * 0.62))
                badge = (w / 2, h * 0.48)
            else:
                spots = ((w * 0.3, h * 0.5), (w * 0.7, h * 0.5))
                badge = (w / 2, h * 0.5)
            self.piece(X, *spots[0], size, scale=1 + 0.03 * math.sin(now * 3), back="#128a94")
            self.piece(O, *spots[1], size, scale=1 + 0.03 * math.sin(now * 3 + 1.5), back="#128a94")
            r = u * 0.07
            self.canvas.create_oval(badge[0] - r, badge[1] - r, badge[0] + r, badge[1] + r, fill="#ffffff", outline=LLILAC, width=4,
                                    tags="dyn")
            for dy in (-0.015, 0.015):
                self.canvas.create_line(badge[0] - r * 0.5, badge[1] + u * dy, badge[0] + r * 0.5, badge[1] + u * dy, fill=PURPLE,
                                        width=max(4, r * 0.18), capstyle="round", tags="dyn")
            self.text(w / 2, h * 0.115, "IT'S A DRAW!", u * 0.15, "#ffffff", strong=True, edge="#0a4a50")
            self.text(w / 2, h * (0.2 if tall else 0.22), "Evenly matched. Well played!", u * 0.055, "#e6fdff", edge="#0a4a50")
        self._countdown(view, w, h, now)

    def _show_reset(self, view, w, h, now, dt):
        u, tall = min(w, h), h > w
        self._night_content(w, h, dt)
        done, total = view["progress"]
        self.text(w / 2, h * 0.09, "RESETTING", u * 0.1, "#ffffff", strong=True)
        self.text(w / 2, h * (0.16 if tall else 0.17), "THE BOARD", u * 0.1, "#ffffff", strong=True)
        self.text(w / 2, h * (0.23 if tall else 0.26), "The Dobot is putting the pieces away", u * 0.04, LILAC)
        if tall:
            self._hourglass(w / 2, h * 0.46, u * 0.5, now, tone=TEAL, back=NIGHT_BOTTOM)
            self._arm(w * 0.5, h * 0.985, u * 0.28, now, trophy=False)
        else:
            self._hourglass(w * 0.32, h * 0.53, u * 0.38, now, tone=TEAL, back=NIGHT_BOTTOM)
            self._arm(w * 0.74, h * 0.72, h * 0.34, now, trophy=False)
        fraction = done / total if total else 0.0
        top = h * (0.66 if tall else 0.8)
        self._bar(w * 0.12, top, w * 0.88, top + u * 0.06, fraction, now)
        self.text(w / 2, top + u * 0.12, f"{done} of {total} pieces" if total else "Nearly done…", u * 0.045, "#ffffff")

    def _show_fault(self, view, w, h, now, dt):
        u = min(w, h)
        self._warning(w / 2, h * 0.2, u * 0.2, now)
        self.text(w / 2, h * 0.4, view["message"].upper(), u * 0.085, "#ffffff", strong=True, edge="#3a0d10", width=w * 0.9)
        self.text(w / 2, h * 0.58, view["hint"], u * 0.045, "#ffd1d1", width=w * 0.84)
        self.text(w / 2, h * 0.9, "Staff: hold the screen for 5 seconds for the menu", u * 0.032, "#e9a7a7", bold=False)

    def _show_away(self, view, w, h, now, dt):
        self._show_start(view, w, h, now, dt)

    # ---- the hold bar and the staff menu
    def _touch_ring(self, w, h):
        """A ring around the finger that fills as the screen is held, so staff can see that the screen hears the touch."""
        held = self.c.held_for()
        if held is None or held < 0.35 or self.touch is None:
            return
        u = min(w, h)
        x, y = self.touch
        r = u * 0.07
        fraction = min(1.0, held / HOLD_MENU)
        self.canvas.create_oval(x - r, y - r, x + r, y + r, outline="#ffffff", width=3, tags="dyn")
        self.canvas.create_arc(x - r, y - r, x + r, y + r, start=90, extent=-359 * fraction, style="arc",
                               outline=TEAL, width=max(6, int(u * 0.012)), tags="dyn")

    def _hold_bar(self, fraction, w, h):
        u = min(w, h)
        x0, x1, y0, y1 = w * 0.12, w * 0.88, h * 0.88, h * 0.88 + u * 0.06
        self.rounded(x0 - 24, y0 - u * 0.1, x1 + 24, y1 + 22, 26, fill="#101a2e", outline="#ffffff", width=3)
        self.text(w / 2, y0 - u * 0.045, "Keep holding for the staff menu…", u * 0.04, "#ffffff", shadow=False)
        self._bar(x0, y0, x1, y1, fraction)

    def _button(self, label, y, action, w, h, tone="#2b4a78"):
        u = min(w, h)
        margin = 0.25 if w > h else 0.1
        x0, x1, y0, y1 = w * margin, w * (1 - margin), y, y + u * (0.07 if w > h else 0.098)
        self.pill(x0, y0, x1, y1, tone)
        self.text((x0 + x1) / 2, (y0 + y1) / 2, label, u * 0.04, "#ffffff", shadow=False)
        self.buttons.append((x0, y0, x1, y1, action))

    def _menu(self, view, w, h):
        c = self.c
        u, tall = min(w, h), h > w
        edge = 0.05 if tall else 0.18
        self.rounded(w * edge, h * 0.04, w * (1 - edge), h * 0.96, u * 0.04, fill="#0e1830", outline=TEAL, width=4)
        if view["menu"] == "confirm":
            self.text(w / 2, h * 0.22, "Start the calibration again?", u * 0.06, "#ffffff", shadow=False)
            self.text(w / 2, h * 0.32, "The setup that is saved now is kept aside, so it can be used again.", u * 0.034,
                      LILAC, shadow=False, width=w * 0.7)
            self._button("Yes, start again", h * 0.5, c.menu_reset, w, h, "#7a1e22")
            self._button("No, go back", h * 0.62, lambda: setattr(c, "menu", "main"), w, h)
            return
        self.text(w / 2, h * 0.09, "Showcase menu", u * 0.055, "#ffffff", shadow=False)
        rows = [("Reset the board: Dobot tidies up", c.menu_tidy, "#1d7a52"),
                ("Setup: check it and adjust", c.menu_setup, "#2b4a78"),
                ("Reset: calibrate from the start", c.ask_reset, "#5b3a78"),
                (f"Difficulty: {view['level']}", c.cycle_level, "#2b4a78"),
                (f"Turn the screen: now {self.ROTATION_WORDS.get(view['rotation'], view['rotation'])}", c.turn_screen, "#2b4a78")]
        if view["fault"]:
            rows.append(("Try again", c.retry, "#1d7a52"))
        if view["skip"]:
            rows.append(("Carry on without the mat check", c.menu_skip, "#1d7a52"))
        rows += [("Back to the showcase", c.close_menu, "#3a4a60"), ("Leave the showcase", c.leave, "#4b2a63")]
        step = 0.075 if tall else 0.08
        for index, (label, action, tone) in enumerate(rows):
            self._button(label, h * ((0.15 if tall else 0.16) + step * index), action, w, h, tone)

    ROTATION_WORDS = {0: "landscape", 90: "portrait, right", 180: "landscape, upside down", 270: "portrait, left"}
