# Courses: how to make one

A **course** is a single `.json` file that a teacher makes. A student adds it on their own Pi (**Add course > Add a course
file...**), and it appears in **My courses**. There is nothing to install and no server to update: put the file on a USB
stick.

Circuit Pathways comes with five courses, the BNTS Smart Bin days (from the *Smart Bin Master Run Sheets*):

| Course (id) | For | Level | What it is |
|---|---|---|---|
| Smart Bin: micro:bit (`smart-bin-microbit`) | micro:bit | Beginner | Guides, with MakeCode: the servo lid, then challenges A (push-button), B (hand sensing), C (fill level), D (combine, radio) |
| Smart Bin: Arduino Workshop (`smart-bin-arduino`) | Arduino and ESP boards | Moderate | Skill up (button, sensor, servo), build, then a) button, b) hand, c) fill level, d) combine and extend |
| Smart Bin: ESP WiFi (scaffolded) (`smart-bin-esp-guided`) | ESP boards | Moderate | Own WiFi and a phone web app: LEDs, then servo and sensor test sketches, then remote open/close, hand sensing and fill level in the app |
| Smart Bin: ESP WiFi (inquiry) (`smart-bin-esp-inquiry`) | ESP boards | Advanced | A driving question, a system diagram, a test log, goals instead of blanks, a checkpoint |
| Smart Bin: Raspberry Pi and machine learning (`smart-bin-pi-ml`) | Raspberry Pi | Advanced | Python basics, control the lid, how a computer learns, the camera as numbers, then a camera that decides |

## The shape of a course file

```json
{
  "format": "circuitpathways-course",
  "version": 1,
  "id": "smart-bin-arduino",
  "title": "Smart Bin: Arduino Workshop",
  "subtitle": "Blocks or text code",
  "author": "Banyule Nillumbik Tech School",
  "level": "moderate",
  "hardware": ["arduino", "esp"],
  "minutes": 270,
  "summary": "One or two sentences a student reads before adding it.",
  "learning_intention": "Shown at the top of the course.",
  "kit": ["What a student needs"],
  "sections": [ { "id": "skill-up", "title": "Skill up", "minutes": 75, "blurb": "...", "items": ["closed-loop", "try-servo"] } ],
  "items": {
    "closed-loop": { "kind": "guide",   "title": "...", "summary": "...", "guide":   { "steps": [ { "title": "...", "text": "...", "tip": "...", "check": "I did it" } ] } },
    "try-servo":   { "kind": "project", "title": "...", "summary": "...", "project": { ... an ArduinoPath project ... } }
  }
}
```

- `hardware` says which microcontrollers it is for: any of `microbit`, `arduino` (Uno, Nano, Mega), `esp` (ESP32,
  ESP32-C3, NodeMCU, Wemos D1 mini), `pi`. A student is only offered the courses for the board they picked.
- `level`: `beginner`, `moderate` or `advanced` (the help level the course starts the student on).
- Every task is in exactly one stage (`sections`), in order.
- A **guide** is steps to follow, for any kit (a micro:bit, a test log, packing up). Text is a safe Markdown (paragraphs,
  **bold**, *italics*, `code`, lists, code blocks). A step can have a `tip`, a `check` (a box the student ticks), and the
  guide a list of `links` (https only; the student sees the address).
- A **project** is an ArduinoPath project: the Wiring Wizard, the code editor, the simulator, checks and the Coach. Its
  `id` must be `<course id>-<task id>`. It is exactly the format of `content/arduinopath/projects/*.json`
  (`content/arduinopath/schema/project.schema.json`); every step needs a `demo` (the model answer) that passes its own
  checks.
- A **lesson** is a PiPath lesson (Python). Its `id` must be the course id with underscores, then `_`, then the task id
  (`smart_bin_pi_ml_basics`); task ids for lessons are lower-case letters and numbers only. The format is that of
  `content/pipath/lessons/*.toml` as JSON.

## Writing one without typing JSON

The five bundled courses are written as **TOML** in `content/courses-src/`, which is much easier to read and edit
(multi-line code needs no escaping), and `tools/build_courses.py` turns them into the JSON in `content/courses/`:

```bash
python3 tools/build_courses.py          # write content/courses/*.json
python3 tools/build_courses.py --check  # CI: fail if the JSON is out of date
```

Shortcuts (see the top of that file): `{{snip:name}}` (shared code), `modules = ["servo", "sonar"]` (a breadboard circuit and
its Wiring Wizard steps from the library, `content/courses-src/_library.toml`), `fill = ["90"]` (the demo is the starter with
its `___` blanks filled), `guide_ref = "pack_up"` (a shared guide) and `"release"` for a pretend button being let go.
Copy a source file next to the others, change it, and build.

## Checking a course

Before giving a file to students:

```bash
circuitpathways course check my-course.json
```

It reads the file exactly the way a Pi does and says what is wrong in plain words ("the project's id should be
`my-course-try-servo`"). A Pi refuses a course file it can't use, with the same message.

For the courses in this repository, `npm test` runs every project step's model answer in the simulator on every board it
suits (`tests/js/courses.test.js`) and every Python lesson step in real Pyodide (`tests/js/pipath/courses.test.js`), and `go
test ./...` checks every circuit on every board, and the shape of every course file.

## Notes on the smart bin courses

- The pins the micro:bit course assumes (servo `P0`, ultrasonic Trig `P1` and Echo `P2`, push-button `P8`) and the wiring
  of the sensor's 5V are written in `content/courses-src/smart-bin-microbit.toml`. **Check them against the real bins** and
  change them there.
- One ultrasonic sensor can only look one way. The courses say so, and *d)* works out "full" by counting openings rather
  than pretending one sensor does both jobs. A second sensor is an obvious extension.
- The Pi course's camera work is a small nearest-neighbour classifier written by the students, with no AI library and no
  internet. In the simulator the camera is a pretend one (`Ball`, `Box`, `Cone`, `Face`, `Nothing`).
