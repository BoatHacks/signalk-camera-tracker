#!/usr/bin/env python3
"""Draw public/icon.png: a PTZ dome camera inside target brackets, flat colours."""
from PIL import Image, ImageDraw

NAVY, GOLD, WHITE = "#002058", "#FDBB15", "#FFFFFF"
SIZE, S = 512, 4

img = Image.new("RGB", (SIZE * S, SIZE * S), NAVY)
d = ImageDraw.Draw(img)


def rect(x0, y0, x1, y1, colour):
    d.rectangle([x0 * S, y0 * S, x1 * S, y1 * S], fill=colour)


def circle(cx, cy, r, colour):
    d.ellipse([(cx - r) * S, (cy - r) * S, (cx + r) * S, (cy + r) * S], fill=colour)


for x, sx in ((48, 1), (464, -1)):
    for y, sy in ((48, 1), (464, -1)):
        for w, h in ((96, 28), (28, 96)):  # the two arms of a bracket
            x1, y1 = x + w * sx, y + h * sy
            rect(min(x, x1), min(y, y1), max(x, x1), max(y, y1), WHITE)

rect(156, 104, 356, 152, GOLD)  # mount
rect(196, 150, 316, 200, GOLD)  # neck
circle(256, 288, 128, GOLD)  # dome
circle(256, 300, 72, NAVY)  # lens
circle(256, 300, 30, WHITE)

img.resize((SIZE, SIZE), Image.LANCZOS).save("public/icon.png", optimize=True)
