"""The picture the showcase puts on a full screen, for a touch screen.

Everything is drawn from what ``Showcase.view()`` says, with plain canvas shapes (no pictures), so it stays smooth on a
small computer. The look is the school's: teal, purple and lilac, pixel squares for the logo and circuit traces with
pulses of light running along them.
"""
import math
import random
import tkinter as tk
from time import monotonic

from .theme import colour, gradient
from .tictactoe import O, X

TEAL, TEAL2, PURPLE, LILAC = "#19c1ca", "#04bbc1", "#704988", "#cfc2e0"
NIGHT_TOP, NIGHT_BOTTOM = "#09101f", "#2b1747"
GOLD, GOLD_DARK = "#ffc83d", "#c98f1a"
FRAME_MS = 33

# The school's name in pixel squares: five columns by seven rows for each letter.
LETTERS = {
    "B": ("11110", "10001", "10001", "11110", "10001", "10001", "11110"),
    "N": ("10001", "11001", "10101", "10101", "10011", "10001", "10001"),
    "T": ("11111", "00100", "00100", "00100", "00100", "00100", "00100"),
    "S": ("01111", "10000", "10000", "01110", "00001", "00001", "11110"),
}
# the page behind each state: (top, bottom)
BACKGROUNDS = {
    "night": (NIGHT_TOP, NIGHT_BOTTOM), "red": ("#d4232b", "#8e1117"), "green": ("#1ca64a", "#0d6a2d"),
    "gold": ("#2a1448", "#704988"), "slate": ("#22314f", "#0c1424"), "teal": ("#0f6b73", "#19c1ca"),
    "fault": ("#3a0d10", "#14070a"),
}
SHOWS = {"start": "night", "attract": "night", "reset": "night", "player": "green", "dobot": "red", "fault": "fault",
         "away": "night"}


def background_for(view):
    if view["state"] == "over":
        return {"player": "gold", "dobot": "slate", "draw": "teal"}[view["result"]]
    return SHOWS[view["state"]]


class ShowcaseScreen:
    def __init__(self, controller):
        self.c = controller
        self.studio = controller.p.studio
        self.rng = random.Random(7)
        self.win = tk.Toplevel(self.studio.root, bg=NIGHT_TOP)
        self.win.title("Tic-tac-toe showcase")
        self.win.protocol("WM_DELETE_WINDOW", lambda: None)          # it is left only from the staff menu
        self.canvas = tk.Canvas(self.win, bg=NIGHT_TOP, highlightthickness=0)
        try:
            self.canvas.configure(cursor="none")
        except tk.TclError:
            pass
        self.canvas.pack(fill="both", expand=True)
        self.canvas.bind("<ButtonPress-1>", self._press)
        self.canvas.bind("<ButtonRelease-1>", self._release)
        self.win.bind("<Escape>", lambda _event: self.c.open_menu())
        self.size = (0, 0)
        self.key = None
        self.buttons = []
        self.floaters, self.paths, self.confetti = [], [], []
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

    def hide(self):
        self.shown = False
        if self.frame_id is not None:
            self.win.after_cancel(self.frame_id)
            self.frame_id = None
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

    # ---- touches
    def _press(self, event):
        if self.c.menu:
            for x0, y0, x1, y1, action in self.buttons:
                if x0 <= event.x <= x1 and y0 <= event.y <= y1:
                    action()
                    return
            return
        self.c.press()

    def _release(self, _event):
        self.c.release()

    # ---- drawing
    def _frame(self):
        self.frame_id = None
        if not self.shown:
            return
        try:
            self.draw()
        finally:
            if self.shown:
                self.frame_id = self.win.after(FRAME_MS, self._frame)

    def font(self, pixels, bold=True):
        return self.studio.theme.family, -max(8, int(pixels)), "bold" if bold else "normal"

    def text(self, x, y, words, pixels, fill, anchor="center", bold=True, shadow=True, width=None):
        canvas = self.canvas
        options = {"font": self.font(pixels, bold), "anchor": anchor, "tags": "dyn"}
        if width:
            options.update(width=width, justify="center" if anchor == "center" else "left")
        if shadow:
            canvas.create_text(x + pixels * 0.04, y + pixels * 0.05, text=words, fill="#000000",
                               **options)
        canvas.create_text(x, y, text=words, fill=fill, **options)

    def draw(self):
        canvas = self.canvas
        w, h = canvas.winfo_width(), canvas.winfo_height()
        if w < 60 or h < 60:
            return
        view = self.c.view()
        now = monotonic()
        dt = min(0.1, now - self.last)
        self.last = now
        look = background_for(view)
        key = (look, w, h)
        if key != self.key:
            self._paint(look, w, h)
            self.key = key
        canvas.delete("dyn")
        self.buttons = []
        getattr(self, f"_show_{view['state']}")(view, w, h, now, dt)
        if look in ("night",):
            pass
        elif look == "red":
            pulse = 0.5 + 0.5 * math.sin(now * 5)
            frame = colour("#ff5a50", "#ffffff", 0.2 * pulse)
            canvas.create_rectangle(8, 8, w - 8, h - 8, outline=frame, width=max(6, h // 90), tags="dyn")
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
        elif look == "gold" or look == "teal":
            self.confetti = [{"x": self.rng.random(), "speed": self.rng.uniform(0.07, 0.22), "phase": self.rng.uniform(0, 6.3),
                              "sway": self.rng.uniform(0.01, 0.03), "size": self.rng.uniform(0.008, 0.017),
                              "colour": self.rng.choice((GOLD, TEAL, LILAC, "#ffffff", "#ff7aa8")),
                              "start": self.rng.random()} for _ in range(70)] if look == "gold" else []

    def _make_paths(self, w, h):
        """Circuit traces: runs of horizontal and vertical lines with chamfered corners, each with a pulse of light on it."""
        rng, paths = random.Random(11), []
        grid = max(30, h // 22)
        for _ in range(24):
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
                 "size": self.rng.uniform(0.05, 0.14), "angle": self.rng.uniform(0, 6.3),
                 "spin": self.rng.uniform(-0.3, 0.3), "tone": self.rng.choice((TEAL, PURPLE, LILAC))}
                for _ in range(15)]

    # ---- pieces of the pictures
    def _point_on(self, path, distance):
        distance %= path["total"]
        for index in range(1, len(path["lengths"])):
            if distance <= path["lengths"][index]:
                span = path["lengths"][index] - path["lengths"][index - 1] or 1
                fraction = (distance - path["lengths"][index - 1]) / span
                (ax, ay), (bx, by) = path["points"][index - 1], path["points"][index]
                return ax + (bx - ax) * fraction, ay + (by - ay) * fraction
        return path["points"][-1]

    def _pulses(self, dt, h):
        for path in self.paths:
            for index, distance in enumerate(path["pulses"]):
                path["pulses"][index] = (distance + path["speed"] * dt) % path["total"]
                for tail, fade in ((0, 1.0), (0.012 * h, 0.6), (0.026 * h, 0.3)):
                    x, y = self._point_on(path, path["pulses"][index] - tail)
                    r = max(3, h * 0.006) * (1.0 if tail == 0 else 0.75)
                    self.canvas.create_oval(x - r, y - r, x + r, y + r, fill=colour(NIGHT_BOTTOM, path["tone"], fade),
                                            outline="", tags="dyn")

    def _drift(self, dt, w, h):
        for f in self.floaters:
            f["x"] += f["vx"] * dt
            f["y"] += f["vy"] * dt
            f["angle"] += f["spin"] * dt
            if f["y"] < -0.2:
                f["y"], f["x"] = 1.2, self.rng.random()
            f["x"] %= 1.0
            self._mark(f["mark"], f["x"] * w, f["y"] * h, f["size"] * h, f["angle"],
                       colour(NIGHT_BOTTOM, f["tone"], 0.45), max(3, f["size"] * h * 0.18))

    def _mark(self, mark, x, y, size, angle, fill, width):
        canvas = self.canvas
        if mark == X:
            for turn in (angle + math.pi / 4, angle - math.pi / 4):
                dx, dy = math.cos(turn) * size / 2, math.sin(turn) * size / 2
                canvas.create_line(x - dx, y - dy, x + dx, y + dy, fill=fill, width=width, capstyle="round", tags="dyn")
        else:
            canvas.create_oval(x - size / 2, y - size / 2, x + size / 2, y + size / 2, outline=fill, width=width, tags="dyn")

    def _logo(self, cx, top, width, now):
        """B N T S in pixel squares that shimmer."""
        canvas = self.canvas
        columns = len("BNTS") * 6 - 1
        cell = width / columns
        left = cx - width / 2
        for letter_index, letter in enumerate("BNTS"):
            for row, line in enumerate(LETTERS[letter]):
                for column, bit in enumerate(line):
                    if bit != "1":
                        continue
                    x = left + (letter_index * 6 + column) * cell
                    y = top + row * cell
                    glow = 0.5 + 0.5 * math.sin(now * 2.2 + (letter_index * 5 + column) * 0.7 + row * 0.9)
                    base = (TEAL, PURPLE, TEAL2, LILAC)[(column + row + letter_index) % 4]
                    canvas.create_rectangle(x + cell * 0.08, y + cell * 0.08, x + cell * 0.92, y + cell * 0.92,
                                            fill=colour(base, "#ffffff", 0.22 * glow), outline="", tags="dyn")

    def _board(self, view, cx, cy, size, now):
        canvas = self.canvas
        left, top, step = cx - size / 2, cy - size / 2, size / 3
        canvas.create_rectangle(left - 10, top - 10, left + size + 10, top + size + 10, fill="#142340",
                                outline="#ffffff", width=3, tags="dyn")
        for index in range(9):
            row, column = divmod(index, 3)
            x, y = left + column * step, top + row * step
            win = index in view["line"]
            chosen = view["chosen"] == index
            fill = "#2d6b6b" if win else "#1d3358"
            canvas.create_rectangle(x + 4, y + 4, x + step - 4, y + step - 4, fill=fill, outline="#3b5a86", tags="dyn")
            mark = view["board"][index]
            if mark:
                tone = "#ffd97d" if mark == X else "#8decdf"
                self._mark(mark, x + step / 2, y + step / 2, step * 0.55, 0, tone, max(5, step * 0.1))
            elif chosen and view["dobot"]:
                pulse = 0.5 + 0.5 * math.sin(now * 6)
                self._mark(view["dobot"], x + step / 2, y + step / 2, step * 0.5, 0,
                           colour("#1d3358", "#ffffff", 0.35 + 0.35 * pulse), max(4, step * 0.08))

    def _trophy(self, cx, bottom, size):
        canvas = self.canvas
        s = size
        canvas.create_rectangle(cx - 0.24 * s, bottom - 0.08 * s, cx + 0.24 * s, bottom, fill=GOLD_DARK, outline="#7a5208",
                                width=2, tags="dyn")
        canvas.create_rectangle(cx - 0.06 * s, bottom - 0.32 * s, cx + 0.06 * s, bottom - 0.08 * s, fill=GOLD,
                                outline="#7a5208", width=2, tags="dyn")
        bowl = [(-0.30, -0.98), (0.30, -0.98), (0.28, -0.66), (0.2, -0.47), (0.07, -0.34), (-0.07, -0.34), (-0.2, -0.47),
                (-0.28, -0.66)]
        canvas.create_polygon([(cx + dx * s, bottom + dy * s) for dx, dy in bowl], fill=GOLD, outline="#7a5208", width=2,
                              tags="dyn")
        for side, start in ((-1, 90), (1, -90)):
            canvas.create_arc(cx + side * 0.46 * s - 0.15 * s, bottom - 0.92 * s, cx + side * 0.46 * s + 0.15 * s,
                              bottom - 0.52 * s, start=start, extent=180, style="arc", outline=GOLD, width=max(3, 0.05 * s),
                              tags="dyn")
        canvas.create_polygon([(cx + dx * s, bottom + dy * s) for dx, dy in
                               ((-0.2, -0.92), (-0.1, -0.92), (-0.14, -0.6), (-0.2, -0.62))], fill="#fff0b5", outline="",
                              tags="dyn")
        star = [(cx + math.cos(a) * r * s, bottom - 0.68 * s + math.sin(a) * r * s) for a, r in
                ((-math.pi / 2 + k * math.pi / 5, 0.1 if k % 2 == 0 else 0.045) for k in range(10))]
        canvas.create_polygon(star, fill="#fff7cf", outline=GOLD_DARK, tags="dyn")

    def _sad_face(self, cx, cy, radius, now):
        canvas = self.canvas
        r = radius
        canvas.create_oval(cx - r, cy - r, cx + r, cy + r, fill="#f2c13c", outline="#a8791b", width=max(3, r * 0.04),
                           tags="dyn")
        for side in (-1, 1):
            canvas.create_oval(cx + side * 0.36 * r - 0.07 * r, cy - 0.15 * r - 0.1 * r, cx + side * 0.36 * r + 0.07 * r,
                               cy - 0.15 * r + 0.1 * r, fill="#2b1d05", outline="", tags="dyn")
            canvas.create_line(cx + side * 0.6 * r, cy - 0.32 * r, cx + side * 0.2 * r, cy - 0.5 * r, fill="#2b1d05",
                               width=max(3, r * 0.06), capstyle="round", tags="dyn")
        canvas.create_arc(cx - 0.42 * r, cy + 0.28 * r, cx + 0.42 * r, cy + 0.9 * r, start=30, extent=120, style="arc",
                          outline="#2b1d05", width=max(4, r * 0.07), tags="dyn")
        fall = (now * 0.6) % 1.0
        tx, ty = cx - 0.4 * r, cy - 0.02 * r + fall * 0.8 * r
        canvas.create_polygon(tx, ty - 0.14 * r, tx + 0.07 * r, ty, tx, ty + 0.07 * r, tx - 0.07 * r, ty, fill="#7ecbff",
                              outline="#3a8fd0", tags="dyn")

    def _arm(self, bx, by, size, now):
        """The Dobot, holding a trophy up."""
        canvas = self.canvas
        s = size
        sway = math.sin(now * 2) * 0.03
        joint = (bx, by - 0.16 * s)
        elbow = (bx + 0.2 * s, by - 0.62 * s)
        wrist = (bx - 0.2 * s + sway * s, by - 0.95 * s)
        canvas.create_rectangle(bx - 0.34 * s, by - 0.1 * s, bx + 0.34 * s, by, fill="#dfe6ee", outline="#8d99a8",
                                width=3, tags="dyn")
        canvas.create_rectangle(bx - 0.17 * s, by - 0.18 * s, bx + 0.17 * s, by - 0.1 * s, fill="#c6d0dc", outline="#8d99a8",
                                width=3, tags="dyn")
        for a, b in ((joint, elbow), (elbow, wrist)):
            canvas.create_line(*a, *b, fill="#8d99a8", width=max(8, 0.13 * s), capstyle="round", tags="dyn")
            canvas.create_line(*a, *b, fill="#eef2f7", width=max(5, 0.09 * s), capstyle="round", tags="dyn")
        for x, y in (joint, elbow, wrist):
            canvas.create_oval(x - 0.065 * s, y - 0.065 * s, x + 0.065 * s, y + 0.065 * s, fill="#19c1ca", outline="#0b7f86",
                               width=3, tags="dyn")
        cup_y = wrist[1] - 0.07 * s
        canvas.create_polygon(wrist[0] - 0.05 * s, cup_y, wrist[0] + 0.05 * s, cup_y, wrist[0] + 0.1 * s, cup_y - 0.05 * s,
                              wrist[0] - 0.1 * s, cup_y - 0.05 * s, fill="#4b5563", outline="#1f2937", tags="dyn")
        self._trophy(wrist[0], cup_y - 0.05 * s, 0.42 * s)
        canvas.create_oval(bx + 0.2 * s, by - 0.08 * s, bx + 0.26 * s, by - 0.02 * s, fill="#3ddc84", outline="", tags="dyn")

    def _bar(self, x0, y0, x1, y1, fraction, fill, back="#00000055"):
        canvas = self.canvas
        canvas.create_rectangle(x0, y0, x1, y1, fill="#101a2e", outline="#ffffff", width=2, tags="dyn")
        inner = (x1 - x0 - 8) * min(1.0, max(0.0, fraction))
        if inner > 1:
            canvas.create_rectangle(x0 + 4, y0 + 4, x0 + 4 + inner, y1 - 4, fill=fill, outline="", tags="dyn")

    # ---- the pages
    def _night_content(self, w, h, now, dt):
        self._pulses(dt, h)
        self._drift(dt, w, h)

    def _show_start(self, view, w, h, now, dt):
        self._night_content(w, h, now, dt)
        self._logo(w / 2, h * 0.2, w * 0.42, now)
        dots = "." * (int(now * 2) % 4)
        self.text(w / 2, h * 0.62, view["message"].rstrip("…") + dots, h * 0.07, "#ffffff")
        self.text(w / 2, h * 0.72, view["hint"], h * 0.035, LILAC)

    def _show_attract(self, view, w, h, now, dt):
        self._night_content(w, h, now, dt)
        self._logo(w / 2, h * 0.075, w * 0.42, now)
        self.text(w / 2, h * 0.43, "TIC-TAC-TOE", h * 0.13, "#ffffff")
        self.text(w / 2, h * 0.54, "Play against the Dobot", h * 0.05, LILAC)
        pulse = 0.5 + 0.5 * math.sin(now * 3)
        self.text(w / 2, h * 0.74, view["message"], h * (0.062 + 0.004 * pulse), colour(TEAL, "#ffffff", 0.45 + 0.4 * pulse),
                  width=w * 0.9)
        self.text(w / 2, h * 0.85, view["hint"], h * 0.034, LILAC)
        self.text(w / 2, h * 0.95, "Banyule Nillumbik Tech School", h * 0.028, colour(NIGHT_BOTTOM, LILAC, 0.7), bold=False,
                  shadow=False)

    def _show_player(self, view, w, h, now, dt):
        self.text(w / 2, h * 0.11, "YOUR TURN", h * 0.12, "#ffffff")
        self.text(w / 2, h * 0.21, view["hint"], h * 0.045, "#e8ffe9")
        self._board(view, w / 2, h * 0.6, min(w * 0.5, h * 0.62), now)
        self.text(w / 2, h * 0.95, f"You are {view['human'] or '…'}   ·   Dobot is {view['dobot'] or '…'}", h * 0.035,
                  "#e8ffe9")

    def _show_dobot(self, view, w, h, now, dt):
        self.text(w / 2, h * 0.14, "DOBOT'S TURN", h * 0.12, "#ffffff")
        self.text(w / 2, h * 0.24, "DO NOT GO NEAR THE BOARD", h * 0.062, "#ffe14d")
        self._board(view, w / 2, h * 0.6, min(w * 0.5, h * 0.58), now)

    def _countdown_lines(self, view, w, h):
        remaining = view["countdown"]
        if remaining is None:
            return
        self.text(w / 2, h * 0.84, "Touch the screen to reset the board", h * 0.05, "#ffffff")
        self.text(w / 2, h * 0.92, f"Resetting by itself in {remaining}", h * 0.04, "#ffe9b0")

    def _show_over(self, view, w, h, now, dt):
        result = view["result"]
        if result == "player":
            for piece in self.confetti:
                fall = ((now * piece["speed"] + piece["start"]) % 1.0)
                x = (piece["x"] + math.sin(now * 2 + piece["phase"]) * piece["sway"]) * w
                y = fall * (h + 40) - 20
                size = piece["size"] * h
                spin = now * 3 + piece["phase"]
                dx, dy = math.cos(spin) * size, math.sin(spin) * size * 0.5
                self.canvas.create_polygon(x - dx, y - dy, x + dy, y + dx, x + dx, y + dy, x - dy, y - dx,
                                           fill=piece["colour"], outline="", tags="dyn")
            self._trophy(w / 2, h * 0.74, h * 0.42)
            self.text(w / 2, h * 0.12, "YOU WIN!", h * 0.15, GOLD)
            self.text(w / 2, h * 0.23, "Brilliant game!", h * 0.05, "#ffffff")
        elif result == "dobot":
            self._sad_face(w * 0.27, h * 0.5, h * 0.23, now)
            self._arm(w * 0.8, h * 0.8, h * 0.4, now)
            self.text(w / 2, h * 0.12, "DOBOT WINS", h * 0.14, "#ffffff")
            self.text(w / 2, h * 0.23, "Better luck next time!", h * 0.05, "#bcd0ee")
        else:
            size = h * 0.3
            self._mark(X, w * 0.34, h * 0.5, size, 0, "#ffd97d", size * 0.12)
            self._mark(O, w * 0.66, h * 0.5, size, 0, "#e6fffb", size * 0.12)
            self.text(w / 2, h * 0.5, "=", h * 0.16, "#ffffff")
            self.text(w / 2, h * 0.12, "IT'S A DRAW!", h * 0.14, "#ffffff")
            self.text(w / 2, h * 0.23, "Evenly matched. Well played!", h * 0.05, "#d8fbff")
        self._countdown_lines(view, w, h)

    def _show_reset(self, view, w, h, now, dt):
        self._night_content(w, h, now, dt)
        done, total = view["progress"]
        self.text(w / 2, h * 0.12, "RESETTING THE BOARD", h * 0.095, "#ffffff")
        self.text(w / 2, h * 0.21, "The Dobot is putting the pieces away", h * 0.04, LILAC)
        self._board(view, w / 2, h * 0.5, min(w * 0.36, h * 0.42), now)
        x0, x1 = w * 0.2, w * 0.8
        fraction = done / total if total else 0.0
        self._bar(x0, h * 0.8, x1, h * 0.86, fraction, TEAL)
        sweep = (now * 0.8) % 1.0
        if fraction < 1.0:
            sx = x0 + 4 + (x1 - x0 - 8) * sweep
            self.canvas.create_rectangle(sx, h * 0.8 + 4, min(sx + 40, x1 - 4), h * 0.86 - 4, fill=colour(TEAL, "#ffffff", 0.5), outline="", tags="dyn")
        self.text(w / 2, h * 0.92, f"{done} of {total} pieces" if total else "", h * 0.045, "#ffffff")

    def _show_fault(self, view, w, h, now, dt):
        self.text(w / 2, h * 0.3, view["message"].upper(), h * 0.09, "#ffffff")
        self.text(w / 2, h * 0.48, view["hint"], h * 0.04, "#ffd1d1", width=w * 0.8)
        self.text(w / 2, h * 0.9, "Staff: hold the screen for 10 seconds for the menu", h * 0.032, "#e9a7a7", bold=False)

    def _show_away(self, view, w, h, now, dt):
        self._show_start(view, w, h, now, dt)

    # ---- the hold bar and the staff menu
    def _hold_bar(self, fraction, w, h):
        canvas = self.canvas
        x0, x1, y0, y1 = w * 0.2, w * 0.8, h * 0.88, h * 0.94
        canvas.create_rectangle(x0 - 20, y0 - h * 0.075, x1 + 20, y1 + 18, fill="#101a2e", outline="#ffffff", width=3,
                                tags="dyn")
        self.text(w / 2, y0 - h * 0.035, "Keep holding for the staff menu…", h * 0.036, "#ffffff", shadow=False)
        self._bar(x0, y0, x1, y1, fraction, TEAL)

    def _button(self, label, y, action, w, h, tone="#2b4a78"):
        x0, x1, y0, y1 = w * 0.25, w * 0.75, y, y + h * 0.085
        self.canvas.create_rectangle(x0, y0, x1, y1, fill=tone, outline="#ffffff", width=3, tags="dyn")
        self.text((x0 + x1) / 2, (y0 + y1) / 2, label, h * 0.04, "#ffffff", shadow=False)
        self.buttons.append((x0, y0, x1, y1, action))

    def _menu(self, view, w, h):
        canvas = self.canvas
        canvas.create_rectangle(w * 0.18, h * 0.08, w * 0.82, h * 0.94, fill="#0e1830", outline=TEAL, width=4, tags="dyn")
        c = self.c
        if view["menu"] == "confirm":
            self.text(w / 2, h * 0.24, "Start the calibration again?", h * 0.06, "#ffffff", shadow=False)
            self.text(w / 2, h * 0.34, "The setup that is saved now is kept aside, so it can be used again.", h * 0.032,
                      LILAC, shadow=False, width=w * 0.56)
            self._button("Yes, start again", h * 0.5, c.menu_reset, w, h, "#7a1e22")
            self._button("No, go back", h * 0.64, lambda: setattr(c, "menu", "main"), w, h)
            return
        self.text(w / 2, h * 0.13, "Showcase menu", h * 0.06, "#ffffff", shadow=False)
        rows = [("Setup: check it and adjust", c.menu_setup, "#2b4a78"),
                ("Reset: calibrate from the start", c.ask_reset, "#5b3a78"),
                (f"Difficulty: {view['level']}", c.cycle_level, "#2b4a78")]
        if view["fault"]:
            rows.append(("Try again", c.retry, "#1d7a52"))
        rows += [("Back to the showcase", c.close_menu, "#3a4a60"), ("Leave the showcase", c.leave, "#4b2a63")]
        for index, (label, action, tone) in enumerate(rows):
            self._button(label, h * (0.2 + 0.108 * index), action, w, h, tone)
