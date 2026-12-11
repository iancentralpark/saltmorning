#!/usr/bin/env python3
"""Split the locked Blaze sheet into clothing slots.

The sheet itself is the motion template: every frame stays put.
Blue robe pixels become the paintable region. The upper part of that
region is the top slot (sleeves included); the lower part is the bottom
slot. Face, hair, skin, gold trim, and the outline stay on the base.
"""
import json
import os
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
SHEET = os.path.join(ROOT, "..", "..", "img", "magic", "sprite", "hero_wizard.webp")
CELL_W, CELL_H, COLS = 216, 288, 5
# Robe bbox split: this fraction from the top of the robe is the shirt slot.
TOP_FRACTION = 0.62
IVORY = (244, 236, 220)
COLLAR = (36, 52, 120)
NAVY = (28, 48, 110)


def is_orange(r, g, b):
    return r > 140 and b < 120 and r > g + 20 and r > b + 40


def is_blue(r, g, b):
    return b > 40 and b > r + 8 and r < 160 and g < 170 and b + 25 > g and not is_orange(r, g, b)


def is_gold(r, g, b):
    return r > 160 and g > 95 and b < 140 and r > b + 30


def is_skin(r, g, b):
    return r > 185 and g > 140 and b > 105 and r > b - 5 and g > b - 25


def is_outline(r, g, b):
    return r + g + b < 90


def shade(rgb, r, g, b):
    lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
    k = max(0.32, min(1.65, lum / 0.30))
    return tuple(min(255, int(c * k)) for c in rgb) + (255,)


def main():
    im = Image.open(SHEET).convert("RGBA")
    w, h = im.size
    pix = im.load()
    rows = h // CELL_H
    frames = COLS * rows

    # Robe vertical extent per frame, then slot masks.
    extent = []
    robe = []
    for i in range(frames):
        x0 = (i % COLS) * CELL_W
        y0 = (i // COLS) * CELL_H
        ys = []
        cells = []
        for y in range(y0, y0 + CELL_H):
            for x in range(x0, x0 + CELL_W):
                r, g, b, a = pix[x, y]
                if a < 20 or not is_blue(r, g, b):
                    continue
                ys.append(y)
                cells.append((x, y, r, g, b))
        # Pull in the anti-aliased fringe so the old blue edge does not show around a new garment.
        extra = []
        seen = {(c[0], c[1]) for c in cells}
        for x, y, r, g, b in cells:
            for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if (nx, ny) in seen or nx < x0 or ny < y0 or nx >= x0 + CELL_W or ny >= y0 + CELL_H:
                    continue
                rr, gg, bb, aa = pix[nx, ny]
                if aa < 20 or is_skin(rr, gg, bb) or is_orange(rr, gg, bb) or is_gold(rr, gg, bb) or is_outline(rr, gg, bb):
                    continue
                if bb + 10 < rr:
                    continue
                seen.add((nx, ny))
                extra.append((nx, ny, rr, gg, bb))
                ys.append(ny)
        cells.extend(extra)
        extent.append((min(ys), max(ys)) if ys else (y0, y0 + CELL_H))
        robe.append(cells)

    mask_top = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask_bottom = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    top = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bottom = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mt, mb, tp, bt = mask_top.load(), mask_bottom.load(), top.load(), bottom.load()

    for i, cells in enumerate(robe):
        y_min, y_max = extent[i]
        split = y_min + (y_max - y_min) * TOP_FRACTION
        collar_band = y_min + (split - y_min) * 0.22
        xs = [c[0] for c in cells if c[1] < split]
        if xs:
            cx = (min(xs) + max(xs)) / 2
            half = (max(xs) - min(xs)) * 0.18
        else:
            cx, half = 0, 0
        for x, y, r, g, b in cells:
            if y < split:
                mt[x, y] = (255, 255, 255, 255)
                color = COLLAR if y < collar_band and abs(x - cx) < half else IVORY
                tp[x, y] = shade(color, r, g, b)
            else:
                mb[x, y] = (255, 255, 255, 255)
                bt[x, y] = shade(NAVY, r, g, b)

    mask_top.save(os.path.join(ROOT, "mask_top.png"))
    mask_bottom.save(os.path.join(ROOT, "mask_bottom.png"))
    top.save(os.path.join(ROOT, "top_ivory.png"))
    bottom.save(os.path.join(ROOT, "bottom_navy.png"))

    motion = {
        "name": "blaze-lock-1",
        "note": "Motion is frozen to the Blaze sheet. Clothes only repaint the robe region.",
        "sheet": "/img/magic/sprite/hero_wizard.webp",
        "cell": [CELL_W, CELL_H],
        "cols": COLS,
        "frames": frames,
        "feet": [108, 279],
        "clips": {
            "idle": [0],
            "walk": [1, 2, 3, 4, 5, 6],
            "cast": [7, 8, 9, 10],
            "hurt": [11, 12],
            "ko": [13, 14, 15, 16],
            "happy": [17, 18, 19]
        },
        "slots": ["top", "bottom"]
    }
    with open(os.path.join(ROOT, "motion.json"), "w") as f:
        json.dump(motion, f, indent=1)
    print("frames", frames, "robe pixels", sum(len(c) for c in robe))


if __name__ == "__main__":
    main()
