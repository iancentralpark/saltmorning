#!/usr/bin/env python3
"""Cut Blaze and Luna heads from the live sprites and paint one shared 3/4 base body.

The body is one skeleton, drawn facing left. The page flips it to face right.
Suit pieces are duplicated in a second color so an outfit can replace them
without moving the bones.
"""
import json
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.abspath(__file__))
SPRITE = os.path.join(ROOT, "..", "..", "img", "magic", "sprite")
SX = 4

OUTLINE = (52, 30, 26, 255)
SKIN = (252, 214, 176, 255)
SKIN_HI = (255, 236, 214, 255)
SKIN_SH = (228, 170, 126, 255)
SUIT = (214, 206, 196, 255)
SUIT_HI = (236, 230, 222, 255)
SUIT_SH = (168, 158, 146, 255)
SHOE = (96, 78, 68, 255)
SHOE_HI = (130, 108, 96, 255)
HOOD = (46, 98, 210, 255)
HOOD_HI = (118, 162, 236, 255)
HOOD_SH = (26, 62, 148, 255)
HOOD_TRIM = (244, 196, 72, 255)


def canvas(w, h):
    return Image.new("RGBA", (w * SX, h * SX), (0, 0, 0, 0))


def down(im):
    return im.resize((im.size[0] // SX, im.size[1] // SX), Image.Resampling.LANCZOS)


def capsule(draw, box, fill, hi, sh, sw=7):
    x, y, w, h = [v * SX for v in box]
    r = w / 2
    draw.rounded_rectangle([x, y, x + w, y + h], radius=r, fill=OUTLINE)
    i = sw * SX / 4
    draw.rounded_rectangle([x + i, y + i, x + w - i, y + h - i], radius=max(1, r - i), fill=fill)
    # soft side shade, then a small highlight
    draw.ellipse([x + w * 0.45, y + h * 0.15, x + w * 0.92, y + h * 0.88], fill=sh)
    draw.rounded_rectangle(
        [x + i, y + i, x + w - i, y + h - i],
        radius=max(1, r - i),
        outline=None,
    )
    # redraw fill core so the shade only tints the right edge
    core = i + SX
    draw.rounded_rectangle(
        [x + core, y + core, x + w * 0.72, y + h - core],
        radius=max(1, r * 0.45),
        fill=fill,
    )
    draw.ellipse([x + w * 0.18, y + h * 0.08, x + w * 0.55, y + h * 0.42], fill=hi)


def shoe(draw, box):
    x, y, w, h = [v * SX for v in box]
    draw.rounded_rectangle([x, y, x + w, y + h], radius=h * 0.45, fill=OUTLINE)
    i = 2 * SX
    draw.rounded_rectangle([x + i, y + i, x + w - i, y + h - i], radius=h * 0.38, fill=SHOE)
    draw.ellipse([x + w * 0.15, y + h * 0.15, x + w * 0.55, y + h * 0.7], fill=SHOE_HI)


def torso_shape(draw, suit, hi, sh):
    # neck stub, chest, slight 3/4 (near shoulder sits lower on the right)
    outline = OUTLINE
    body = [18 * SX, 28 * SX, 148 * SX, 132 * SX]
    draw.rounded_rectangle(body, radius=46 * SX, fill=outline)
    i = 2.2 * SX
    inner = [body[0] + i, body[1] + i, body[2] - i, body[3] - i]
    draw.rounded_rectangle(inner, radius=40 * SX, fill=suit)
    draw.ellipse([90 * SX, 48 * SX, 140 * SX, 120 * SX], fill=sh)
    draw.rounded_rectangle(
        [body[0] + i, body[1] + i, 108 * SX, body[3] - i],
        radius=36 * SX,
        fill=suit,
    )
    draw.ellipse([36 * SX, 40 * SX, 92 * SX, 78 * SX], fill=hi)
    # neck
    nx, ny, nw, nh = 58 * SX, 4 * SX, 40 * SX, 36 * SX
    draw.rounded_rectangle([nx, ny, nx + nw, ny + nh], radius=16 * SX, fill=outline)
    draw.rounded_rectangle(
        [nx + i, ny + i, nx + nw - i, ny + nh + 4 * SX],
        radius=12 * SX,
        fill=SKIN,
    )
    draw.ellipse([nx + 8 * SX, ny + 6 * SX, nx + 22 * SX, ny + 20 * SX], fill=SKIN_HI)


def hood_shape(draw):
    # cowl behind the neck, open at the face
    draw.pieslice([8 * SX, 8 * SX, 150 * SX, 150 * SX], 200, 340, fill=OUTLINE)
    draw.pieslice([16 * SX, 16 * SX, 142 * SX, 142 * SX], 200, 340, fill=HOOD)
    draw.arc([20 * SX, 18 * SX, 136 * SX, 136 * SX], 210, 330, fill=HOOD_TRIM, width=6 * SX)
    draw.ellipse([28 * SX, 24 * SX, 70 * SX, 58 * SX], fill=HOOD_HI)


def paint_set(folder, suit, hi, sh, with_hood):
    os.makedirs(folder, exist_ok=True)
    specs = {}

    def save(name, im, pivot):
        out = down(im)
        path = os.path.join(folder, name + ".png")
        out.save(path)
        specs[name] = {"file": os.path.relpath(path, ROOT).replace("\\", "/"), "pivot": pivot, "w": out.size[0], "h": out.size[1]}

    im = canvas(160, 150)
    torso_shape(ImageDraw.Draw(im), suit, hi, sh)
    save("torso", im, [80, 138])

    # far (smaller, screen-left) and near arms. Pivot sits just inside the top.
    for name, box in (
        ("farUpper", (0, 0, 34, 78)),
        ("farLower", (0, 0, 30, 68)),
        ("nearUpper", (0, 0, 42, 86)),
        ("nearLower", (0, 0, 36, 74)),
    ):
        im = canvas(box[2] + 4, box[3] + 4)
        capsule(ImageDraw.Draw(im), (2, 2, box[2], box[3]), suit, hi, sh)
        save(name, im, [box[2] // 2 + 2, 8])

    for name, box in (("farHand", (0, 0, 30, 32)), ("nearHand", (0, 0, 36, 38))):
        im = canvas(box[2] + 4, box[3] + 4)
        capsule(ImageDraw.Draw(im), (2, 2, box[2], box[3]), SKIN, SKIN_HI, SKIN_SH, sw=6)
        save(name, im, [box[2] // 2 + 2, 8])

    for name, box in (
        ("farThigh", (0, 0, 40, 72)),
        ("farShin", (0, 0, 34, 64)),
        ("nearThigh", (0, 0, 48, 80)),
        ("nearShin", (0, 0, 40, 70)),
    ):
        im = canvas(box[2] + 4, box[3] + 4)
        capsule(ImageDraw.Draw(im), (2, 2, box[2], box[3]), suit, hi, sh)
        save(name, im, [box[2] // 2 + 2, 8])

    for name, box in (("farFoot", (0, 0, 52, 26)), ("nearFoot", (0, 0, 60, 30))):
        im = canvas(box[2] + 4, box[3] + 4)
        shoe(ImageDraw.Draw(im), (2, 2, box[2], box[3]))
        save(name, im, [16, 8])

    if with_hood:
        im = canvas(160, 160)
        hood_shape(ImageDraw.Draw(im))
        save("hood", im, [80, 130])
    return specs


def crop_head(src, box, drop_blue_from):
    im = src.crop(box).convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(drop_blue_from, h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 20:
                continue
            if b > r + 18 and b > 70:
                px[x, y] = (0, 0, 0, 0)
    bbox = im.getbbox()
    return im.crop(bbox)


def crop_luna(src):
    im = src.convert("RGBA")
    w, h = im.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sp, dp = im.load(), out.load()
    for y in range(h):
        for x in range(w):
            r, g, b, a = sp[x, y]
            if a < 40:
                continue
            if y < 162:
                dp[x, y] = (r, g, b, a)
                continue
            # below the chin, keep only the side hair (purple), not the dress center
            side = x < 84 or x > 158
            purple = b > 90 and b > r + 10 and g < 120
            if side and purple and y < 236:
                dp[x, y] = (r, g, b, a)
    # peel the robe collar that sits under the chin
    for y in range(130, 175):
        for x in range(70, 150):
            r, g, b, a = dp[x, y]
            if a < 20:
                continue
            if b > r + 15 and r < 140 and not (r > 220 and g > 180):
                # keep skin and the star; drop flat robe purple in the neck hole
                if r < 180:
                    dp[x, y] = (0, 0, 0, 0)
    bbox = out.getbbox()
    return out.crop(bbox)


def frame(path, index, fw=216, fh=288, cols=5):
    im = Image.open(path).convert("RGBA")
    x, y = (index % cols) * fw, (index // cols) * fh
    return im.crop((x, y, x + fw, y + fh))


def main():
    blaze = frame(os.path.join(SPRITE, "hero_wizard.webp"), 0)
    luna = frame(os.path.join(SPRITE, "hero_witch.webp"), 0)
    heads = os.path.join(ROOT, "heads")
    os.makedirs(heads, exist_ok=True)
    bh = crop_head(blaze, (0, 0, 216, 156), 128)
    lh = crop_luna(luna)
    bh.save(os.path.join(heads, "blaze.png"))
    lh.save(os.path.join(heads, "luna.png"))

    base = paint_set(os.path.join(ROOT, "parts", "base"), SUIT, SUIT_HI, SUIT_SH, False)
    hood = paint_set(os.path.join(ROOT, "parts", "hoodie"), HOOD, HOOD_HI, HOOD_SH, True)
    # hands, feet stay the base pieces for every outfit
    for name in ("farHand", "nearHand", "farFoot", "nearFoot"):
        hood[name] = base[name]

    rig = {
        "facing": "left",
        "outfits": {"base": base, "hoodie": hood},
        "heads": {
            "blaze": {"file": "heads/blaze.png", "w": bh.size[0], "h": bh.size[1]},
            "luna": {"file": "heads/luna.png", "w": lh.size[0], "h": lh.size[1]},
        },
        # Joints are in screen pixels, +y down, character facing left.
        # Pivot of each part is where it attaches to its parent joint.
        "bones": [
            {"id": "torso", "parent": None, "x": 0, "y": -150, "part": "torso", "z": 4},
            {"id": "hood", "parent": "torso", "x": 2, "y": -128, "part": "hood", "z": 6},
            {"id": "head", "parent": "torso", "x": 0, "y": -132, "part": "head", "z": 8},
            {"id": "farUpper", "parent": "torso", "x": -50, "y": -108, "part": "farUpper", "z": 2},
            {"id": "farLower", "parent": "farUpper", "x": 0, "y": 70, "part": "farLower", "z": 2},
            {"id": "farHand", "parent": "farLower", "x": 0, "y": 60, "part": "farHand", "z": 2},
            {"id": "nearUpper", "parent": "torso", "x": 54, "y": -102, "part": "nearUpper", "z": 7},
            {"id": "nearLower", "parent": "nearUpper", "x": 2, "y": 78, "part": "nearLower", "z": 7},
            {"id": "nearHand", "parent": "nearLower", "x": 0, "y": 66, "part": "nearHand", "z": 7},
            {"id": "farThigh", "parent": "torso", "x": -16, "y": -6, "part": "farThigh", "z": 3},
            {"id": "farShin", "parent": "farThigh", "x": 0, "y": 64, "part": "farShin", "z": 3},
            {"id": "farFoot", "parent": "farShin", "x": -8, "y": 56, "part": "farFoot", "z": 3},
            {"id": "nearThigh", "parent": "torso", "x": 22, "y": 0, "part": "nearThigh", "z": 5},
            {"id": "nearShin", "parent": "nearThigh", "x": 2, "y": 72, "part": "nearShin", "z": 5},
            {"id": "nearFoot", "parent": "nearShin", "x": -6, "y": 62, "part": "nearFoot", "z": 5},
        ],
    }
    with open(os.path.join(ROOT, "rig.json"), "w") as f:
        json.dump(rig, f, indent=1)
    print("blaze head", bh.size, "luna head", lh.size)


if __name__ == "__main__":
    main()
