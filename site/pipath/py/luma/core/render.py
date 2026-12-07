"""luma.core.render: draw a picture, then show it, with `with canvas(screen) as draw:`."""
from cpsim import core


class _Draw:
    """What `draw` is inside `with canvas(...)`: the words and shapes are kept, so they can be checked."""

    def __init__(self):
        self.words = []

    def text(self, xy, text, fill=None, font=None, **kwargs):
        self.words.append(str(text))

    def rectangle(self, xy, outline=None, fill=None, width=1):
        pass

    def line(self, xy, fill=None, width=1):
        pass

    def point(self, xy, fill=None):
        pass


class canvas:
    def __init__(self, device, background=None, dither=False):
        self.device = device

    def __enter__(self):
        self._draw = _Draw()
        return self._draw

    def __exit__(self, exc_type, exc, tb):
        if exc_type is None:
            core.oled.append(list(self._draw.words))
        return False
