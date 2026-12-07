"""luma.oled.device: the screen chips. The Grove OLED 1.12" is an SH1107 (128 x 128); the 0.96" one is an SSD1306 or SSD1315 (128 x 64)."""


class _Screen:
    modes = ()
    default = (128, 64)

    def __init__(self, serial_interface=None, width=None, height=None, rotate=0, **kwargs):
        width, height = (width or self.default[0], height or self.default[1])
        if (width, height) not in self.modes:
            raise ValueError(f"Unsupported display mode: {width} x {height}")
        self.width, self.height = width, height
        self.size = (width, height)
        self.serial_interface = serial_interface

    def contrast(self, level):
        pass

    def clear(self):
        pass

    def show(self):
        pass

    def hide(self):
        pass


class ssd1306(_Screen):
    modes = ((128, 64), (128, 32), (96, 16), (64, 48), (64, 32))
    default = (128, 64)


class sh1107(_Screen):
    modes = ((64, 128), (80, 128), (128, 128))
    default = (64, 128)
