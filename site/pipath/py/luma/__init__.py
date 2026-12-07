"""The simulator's stand-in for the luma.oled library (the Grove OLED screen on the Raspberry Pi's I2C bus).

On a real Pi, `pip install luma.oled` gives the real one; these have the same names, so the same program runs on both.
Nothing is drawn on the page here: what a program writes is kept in cpsim.core.oled (a list, one entry for each picture,
each a list of the words in it), so the tests and the Light Monitor showcase can check what it would show."""
