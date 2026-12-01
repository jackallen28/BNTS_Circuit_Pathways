"""Write the artwork for the base mat: printables/tictactoe/mat-base.svg (the sheet the 3D mat is made from).

The base mat sits around the front of the Dobot's base. A U-shaped notch in its back edge (the top of the sheet,
y = 0, cut by the 3D generator) takes the base, and the bottom of the U touches the base's front face, centred, so the
grid is always the same distance from the arm. Everything comes from BASE_MAT in
dobot_studio/tictactoe.py, so the sheet cannot drift from what the camera and the arm expect.

Needs opencv-contrib (a Dobot Studio dependency) for the marker patterns.
Run from apps/dobot-studio with PYTHONPATH=.: python tools/make_base_svg.py
"""
from pathlib import Path

from dobot_studio.tictactoe import BASE_GRID, BASE_HEIGHT, BASE_MAT, BASE_MIDDLE, BASE_NOTCH, BASE_WIDTH, SMALL_PITCH
from tools.make_a4_svg import BLACK, PARK_RING, grid, markers, number

FILE = Path("printables/tictactoe/mat-base.svg")
REST_RING = 7.0            # the ring the arm waits on during a game (mm radius)
EDGE_GAP = 2.0             # the centre line starts 2 mm out from the bottom of the U, so ink never reaches the rim
GUIDE = 1.2                # centre line and ring width (mm), well above what the printer can make


def guides():
    """The centre line from the base's front face to the arm's resting ring, and the ring itself."""
    x, y = BASE_MAT.rest
    stroke = f'fill="none" stroke="{BLACK}"'
    return [f'<line x1="{number(BASE_MIDDLE)}" y1="{BASE_NOTCH + EDGE_GAP}" x2="{number(x)}" y2="{number(y - REST_RING)}" {stroke} stroke-width="{GUIDE}" />',
            f'<circle cx="{number(x)}" cy="{number(y)}" r="{REST_RING}" {stroke} stroke-width="{GUIDE}" />']


def main():
    def group(name, items):
        return f'  <g id="{name}">\n' + "".join(f"    {item}\n" for item in items) + "  </g>\n"

    svg = ("<?xml version='1.0' encoding='utf-8'?>\n"
           f'<svg xmlns="http://www.w3.org/2000/svg" width="{BASE_WIDTH}mm" height="{BASE_HEIGHT}mm" '
           f'viewBox="0 0 {BASE_WIDTH} {BASE_HEIGHT}" role="img" aria-labelledby="title description" '
           'font-family="Arial, sans-serif">\n'
           '  <title id="title">Dobot Studio base tic-tac-toe mat</title>\n'
           '  <desc id="description">A mat that sits around the front of the Dobot base: a centre line to the '
           "arm's resting ring, then nine solid black circles, separate X and O reserves and four camera "
           "markers.</desc>\n"
           + group("base-guides", guides())
           + group("board-grid", grid(BASE_MAT, (SMALL_PITCH, SMALL_PITCH), (BASE_MIDDLE, BASE_GRID)))
           + group("camera-markers", markers(BASE_MAT))
           + "</svg>\n")
    FILE.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    main()
