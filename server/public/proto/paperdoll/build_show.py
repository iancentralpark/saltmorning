#!/usr/bin/env python3
"""Turn one bald-boy sprite sheet into a body, outfits, and hair.

The sheet is the motion. Gray bodysuit pixels are repainted into clothes
so every outfit stays on the same pose. Hair is painted on the scalp of
each frame, so a hairstyle follows the head without a second character.
"""
import json
import os
from PIL import Image
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
SHEET = os.path.join(ROOT, "bald_motion_raw.png")
COLS, ROWS = 4, 2

RED = (196, 64, 72)
NAVY = (36, 58, 122)
MINT = (126, 196, 168)
HAIR_SHORT = (42, 36, 34)
HAIR_SPIKE = (214, 122, 48)


def is_bg(r, g, b):
    return r < 22 and g < 22 and b < 22


def is_outline(r, g, b):
    return r + g + b < 110 and not is_bg(r, g, b)


def is_skin(r, g, b):
    return r > 175 and g > 125 and b > 95 and r > g + 12 and r > b + 18 and g > b - 10


def is_boot(r, g, b):
    return r > 70 and r < 190 and g > 35 and g < 140 and b < 100 and r > g + 15 and r > b + 25 and not is_skin(r, g, b)


def is_suit(r, g, b):
    if is_bg(r, g, b) or is_outline(r, g, b) or is_skin(r, g, b) or is_boot(r, g, b):
        return False
    return abs(int(r) - int(g)) < 32 and abs(int(g) - int(b)) < 32 and 70 < r < 235


def shade(rgb, r, g, b):
    lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
    k = max(0.28, min(1.7, lum / 0.55))
    return tuple(min(255, int(c * k)) for c in rgb)


def main():
    im = Image.open(SHEET).convert("RGB")
    w, h = im.size
    cw, ch = w // COLS, h // ROWS
    arr = np.array(im)
    r = arr[:, :, 0].astype(np.int16)
    g = arr[:, :, 1].astype(np.int16)
    b = arr[:, :, 2].astype(np.int16)
    bg = (r < 22) & (g < 22) & (b < 22)
    outline = ((r + g + b) < 110) & ~bg
    skin_m = (r > 175) & (g > 125) & (b > 95) & (r > g + 12) & (r > b + 18) & (g > b - 10)
    boot = (r > 70) & (r < 190) & (g > 35) & (g < 140) & (b < 100) & (r > g + 15) & (r > b + 25) & ~skin_m
    suit_m = (~bg & ~outline & ~skin_m & ~boot &
              (np.abs(r - g) < 36) & (np.abs(g - b) < 36) & (r > 60))
    opaque_m = ~bg
    body = np.zeros((h, w, 4), np.uint8)
    body[opaque_m, 0] = arr[opaque_m, 0]
    body[opaque_m, 1] = arr[opaque_m, 1]
    body[opaque_m, 2] = arr[opaque_m, 2]
    body[opaque_m, 3] = 255
    top = np.zeros_like(body)
    bottom = np.zeros_like(body)
    mint = np.zeros_like(body)
    hair_a = np.zeros_like(body)
    hair_b = np.zeros_like(body)
    feet = []

    lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
    scale = np.clip(lum / 0.55, 0.28, 1.7)

    def paint(mask, color, dest):
        ys, xs = np.where(mask)
        if len(ys) == 0:
            return
        k = scale[ys, xs][:, None]
        rgb = np.clip(np.array(color) * k, 0, 255).astype(np.uint8)
        dest[ys, xs, 0] = rgb[:, 0]
        dest[ys, xs, 1] = rgb[:, 1]
        dest[ys, xs, 2] = rgb[:, 2]
        dest[ys, xs, 3] = 255

    for row in range(ROWS):
        for col in range(COLS):
            x0, y0 = col * cw, row * ch
            suit = suit_m[y0:y0 + ch, x0:x0 + cw]
            skin = skin_m[y0:y0 + ch, x0:x0 + cw]
            opaque = opaque_m[y0:y0 + ch, x0:x0 + cw]
            ys, xs = np.where(opaque)
            if len(ys) == 0:
                feet.append([cw // 2, ch - 8])
                continue
            feet.append([int(np.median(xs)), int(ys.max())])
            by, bx = np.where(opaque)
            span = int(by.max() - by.min())
            neck = neck_row(opaque, int(by.min()), span)
            waist = neck + int((int(by.max()) - neck) * 0.48)
            cloth = suit.copy()
            head = head_component(skin, neck)
            hy, hx = np.where(head)
            if len(hx):
                cloth[int(hy.min()):neck, max(0, int(hx.min()) - 2):int(hx.max()) + 3] = False
            sy, sx = np.where(cloth)
            if len(sy):
                upper = np.zeros_like(cloth)
                lower = np.zeros_like(cloth)
                upper[sy, sx] = sy < waist
                lower[sy, sx] = sy >= waist
                full_u = np.zeros((h, w), bool)
                full_l = np.zeros((h, w), bool)
                full_s = np.zeros((h, w), bool)
                full_u[y0:y0 + ch, x0:x0 + cw] = upper
                full_l[y0:y0 + ch, x0:x0 + cw] = lower
                full_s[y0:y0 + ch, x0:x0 + cw] = cloth
                paint(full_u, RED, top)
                paint(full_l, NAVY, bottom)
                paint(full_s, MINT, mint)
            cell = arr[y0:y0 + ch, x0:x0 + cw]
            paint_hair(head, hair_a[y0:y0 + ch, x0:x0 + cw], HAIR_SHORT, "short", neck)
            paint_hair(head, hair_b[y0:y0 + ch, x0:x0 + cw], HAIR_SPIKE, "spike", neck)

    Image.fromarray(body).save(os.path.join(ROOT, "show_body.png"))
    Image.fromarray(top).save(os.path.join(ROOT, "show_top.png"))
    Image.fromarray(bottom).save(os.path.join(ROOT, "show_bottom.png"))
    Image.fromarray(mint).save(os.path.join(ROOT, "show_mint.png"))
    Image.fromarray(hair_a).save(os.path.join(ROOT, "show_hair_short.png"))
    Image.fromarray(hair_b).save(os.path.join(ROOT, "show_hair_spike.png"))
    # Feet from the idle cell, which is frame 0.
    motion = {
        "name": "bald-show-1",
        "sheet": "show_body.png",
        "cell": [cw, ch],
        "cols": COLS,
        "frames": COLS * ROWS,
        "feet": feet[0],
        "clips": {
            "idle": [0],
            "walk": [1, 2, 4, 2],
            "happy": [5],
            "cast": [6],
            "hurt": [7],
        },
    }
    json.dump(motion, open(os.path.join(ROOT, "show.json"), "w"), indent=1)
    print("cell", cw, ch, "feet0", feet[0], "all", feet)


def dilate(mask, rad):
    out = mask.copy()
    for dy in range(-rad, rad + 1):
        for dx in range(-rad, rad + 1):
            if dx * dx + dy * dy > rad * rad:
                continue
            out |= np.roll(np.roll(mask, dy, 0), dx, 1)
    return out


def neck_row(opaque, top, span):
    best_y, best_w = top + int(span * 0.42), 10 ** 9
    y0 = top + int(span * 0.28)
    y1 = top + int(span * 0.50)
    for y in range(y0, y1):
        xs = np.where(opaque[y])[0]
        if len(xs) < 8:
            continue
        width = int(xs.max() - xs.min())
        if width < best_w:
            best_w = width
            best_y = y
    return best_y


def head_component(skin, neck):
    region = skin.copy()
    region[neck:] = False
    ys, xs = np.where(region)
    seen = np.zeros_like(region)
    if len(ys) == 0:
        return seen
    i = int(ys.argmin())
    stack = [(int(ys[i]), int(xs[i]))]
    h, w = region.shape
    while stack:
        y, x = stack.pop()
        if y < 0 or x < 0 or y >= h or x >= w or seen[y, x] or not region[y, x]:
            continue
        seen[y, x] = True
        stack.extend(((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)))
    return seen


def paint_hair(head, dest, color, kind, neck):
    hy, hx = np.where(head)
    if len(hy) < 20:
        return
    top = int(hy.min())
    left, right = int(hx.min()), int(hx.max())
    cx = (left + right) / 2
    half = max(8, (right - left) / 2)
    hh = max(8, neck - top)
    hairline = top + int(hh * (0.34 if kind == "short" else 0.30))
    rise = int(hh * (0.16 if kind == "short" else 0.08))
    ch, cw = head.shape
    contour = {}
    for y, x in zip(hy, hx):
        contour[x] = min(contour.get(x, y), y)
    for x in range(max(0, left - 2), min(cw, right + 3)):
        nx = (x - cx) / (half + 3)
        if abs(nx) > 1:
            continue
        dome = int(rise * (1 - nx * nx) ** 0.5)
        scalp = contour.get(x, hairline)
        y_hi = max(0, scalp - dome)
        arch = hairline + int(hh * 0.05 * (1 - nx * nx)) - int(hh * 0.10 * abs(nx))
        y_lo = min(ch - 1, max(scalp, arch))
        if kind == "short":
            y_lo = min(y_lo, arch)
        for y in range(y_hi, y_lo + 1):
            dest[y, x] = (*color, 255)
    if kind != "spike":
        return
    tufts = 7
    for i in range(tufts):
        tx = int(left + (right - left) * (i + 0.5) / tufts)
        base = contour.get(tx, top + 4)
        height = int(hh * (0.28 if i % 2 == 0 else 0.18))
        width = max(4, int(half * 0.16))
        for dy in range(height):
            half_w = max(1, int(width * (1 - dy / height)))
            yy = base - int(hh * 0.05) - dy
            if yy < 0:
                break
            for xx in range(tx - half_w, tx + half_w + 1):
                if 0 <= xx < cw:
                    dest[yy, xx] = (*color, 255)


if __name__ == "__main__":
    main()
