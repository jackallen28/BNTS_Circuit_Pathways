"""luma.core.interface.serial: the I2C link to the screen."""


class i2c:
    """The screen's I2C link: port 1 is the Pi's own bus (GPIO 2 and 3), and the Grove OLED is at address 0x3C."""

    def __init__(self, bus=None, port=1, address=0x3C, **kwargs):
        self._port = int(port)
        self._addr = int(address)
        if self._port != 1:
            raise OSError(2, f"No such file or directory: '/dev/i2c-{self._port}'")
