// The two programs on the slides: Hello world on the OLED screen, and the light monitor. They are real Python, using the
// libraries students would use on their own Pi: Seeed's grove.py for the light sensor (the same names PiPath's simulated
// `grove` has) and luma.oled for the screen. tests/js/pilight-programs.test.js runs every finished program in PiPath's
// simulator (real Pyodide), with the answers the slides expect.
//
// A `___` is a gap in a line, filled by typing. A line that is only `@name` is a slot: a whole line the visitor
// types (or watches being typed). Every word of the instructions is in copy.json; the comments in the programs are part
// of the programs.

import { CHIPS, DEFAULTS } from "./oled.js";

/** The line that makes the screen, for this screen's chip (sh1107, 128 x 128; or ssd1306, 128 x 64). */
const screenLine = (g) => `screen = ${g.chip}(i2c(port=1, address=0x3C), width=${g.w}, height=${g.h})`;

const HEAD = (g) => `from luma.core.interface.serial import i2c
from luma.core.render import canvas
from luma.oled.device import ${g.chip}
`;

// ------------------------------------------------------------------ Hello world: the three help levels

export const HELLO_LEVELS = ["advanced", "moderate", "beginner"];

export function helloCode(g = CHIPS.sh1107) {
  const top = Math.max(0, Math.trunc(g.h / 2) - 14);
  return {
    advanced: "# Goal: make the little screen say Hello world!\n\n",
    moderate: `${HEAD(g)}
${screenLine(g)}

# 1. start drawing on the screen
# 2. write your message in the middle of it
`,
    beginner: `${HEAD(g)}
${screenLine(g)}

with canvas(screen) as draw:                 # start drawing
    draw.___((0, ${top}), ___, fill="white")   # write the message
`,
  };
}

/** What the visitor types in Hello world's two gaps, in order: the word that writes, and the message (in quotes). */
export const HELLO_ANSWERS = ["text", '"Hello world!"'];
/** The same, as it goes on the screen the first time, with the closing quote forgotten (the clue). */
export const HELLO_FORGOT = '"Hello world!';

/** The finished Hello world, with the answers in (what a student's program ends up as). */
export function helloProgram(g, [method, message]) {
  return helloCode(g).beginner.replace("___", method).replace("___", message);
}

// ------------------------------------------------------------------ the light monitor (moderate: the plan, as comments)

export const LIGHT_LEVELS = ["advanced", "moderate"];

export function lightCode(g = CHIPS.sh1107) {
  const y = g.h >= 128 ? [40, 62] : [8, 30];
  return {
    advanced: "# Goal: show on the little screen whether the light is ON or OFF,\n# and how bright it is.\n\n",
    moderate: `from time import sleep
from grove.grove_light_sensor_v1_2 import GroveLightSensor
${HEAD(g)}
# 1. make the light sensor: it is in port A0
@sensor
${screenLine(g)}

while True:
    # 2. read the light: 0 is dark, 999 is bright
    @read
    # 3. is it bright? ON above your number, otherwise OFF
    @decide
        word = "ON"
    else:
        word = "OFF"
    with canvas(screen) as draw:
        draw.text((0, ${y[0]}), word, fill="white")
        draw.text((0, ${y[1]}), "Level " + str(level), fill="white")
    sleep(0.1)
`,
  };
}

/** What the visitor types in the light monitor's three lines. */
export const LIGHT_ANSWERS = ["sensor = GroveLightSensor(0)", "level = sensor.light", `if level > ${DEFAULTS.threshold}:`];

/** The finished light monitor. */
export function lightProgram(g, [sensor, read, decide]) {
  return lightCode(g).moderate.replace("@sensor", sensor).replace("@read", read).replace("@decide", decide);
}

/** The extra step: three words instead of two. (A complete program, shown whole.) */
export function levelsCode(g = CHIPS.sh1107) {
  const y = g.h >= 128 ? [40, 62] : [8, 30];
  return `from time import sleep
from grove.grove_light_sensor_v1_2 import GroveLightSensor
${HEAD(g)}
sensor = GroveLightSensor(0)         # the light sensor is in port A0
${screenLine(g)}

def describe(level):                 # turn the number into a word
    if level < ${DEFAULTS.dark}:
        return "DARK"
    elif level < ${DEFAULTS.bright}:
        return "DIM"
    else:
        return "BRIGHT"

while True:
    level = sensor.light
    word = describe(level)
    with canvas(screen) as draw:
        draw.text((0, ${y[0]}), word, fill="white")
        draw.text((0, ${y[1]}), "Level " + str(level), fill="white")
    sleep(0.1)
`;
}
