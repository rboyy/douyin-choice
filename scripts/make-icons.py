#!/usr/bin/env python3
"""Render the extension PNG icons from an original vector-style design."""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
S = 512


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def gradient(size, c1, c2):
    img = Image.new("RGBA", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            px[x, y] = (*lerp(c1, c2, t), 255)
    return img


def bar(w, h, color, radius):
    layer = Image.new("RGBA", (w + 4, h + 4), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle((2, 2, w + 1, h + 1), radius=radius, fill=color)
    return layer


def render():
    bg = gradient(S, (228, 87, 60), (240, 160, 90))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=118, fill=255)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.paste(bg, (0, 0), mask)

    # three leaning cards (mirrors the on-page brand mark)
    specs = [
        # center_x, top, width, height, angle, alpha
        (148, 170, 78, 236, 16, 150),
        (238, 138, 82, 268, 7, 205),
        (330, 112, 86, 292, 0, 255),
    ]
    for cx, top, w, h, angle, alpha in specs:
        art = bar(w, h, (255, 247, 240, alpha), 34)
        art = art.rotate(angle, resample=Image.BICUBIC, expand=True)
        # pivot: bottom-center of the unrotated bar stays near y=top+h
        x = cx - art.width // 2
        y = top + h - art.height + 14
        canvas.alpha_composite(art, (x, y))

    for size in (128, 48, 32, 16):
        icon = canvas.resize((size, size), Image.LANCZOS)
        if size <= 32:
            # keep small sizes legible
            icon = canvas.resize((size, size), Image.LANCZOS)
        icon.save(OUT / f"icon-{size}.png")


if __name__ == "__main__":
    render()
