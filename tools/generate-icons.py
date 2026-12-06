"""Render the Exam Intelligence app icon without round corners or a border.

The icon is deliberately full-bleed so phone launchers can apply their own
mask without showing a light seam around the artwork.
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
IMAGES = PUBLIC / "images"
BRAND = IMAGES / "brand"
SS = 4  # supersampling factor for clean edges


def gradient(size: int) -> Image.Image:
    yy, xx = np.mgrid[0:size, 0:size]
    t = (xx + yy) / (2 * (size - 1))
    stops = [
        (0.0, (11, 31, 58)),
        (0.52, (47, 107, 255)),
        (1.0, (20, 184, 166)),
    ]
    out = np.zeros((size, size, 3), dtype=np.float64)
    for i in range(len(stops) - 1):
        start, c0 = stops[i]
        end, c1 = stops[i + 1]
        mask = (t >= start) & (t <= end)
        local = (t[mask] - start) / (end - start)
        for channel in range(3):
            out[..., channel][mask] = c0[channel] + (c1[channel] - c0[channel]) * local
    out = np.clip(out, 0, 255).astype(np.uint8)
    return Image.fromarray(out, "RGB")


def rounded_rect(draw, box, radius, fill):
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def render(size: int, maskable: bool = False) -> Image.Image:
    canvas = size * SS
    img = gradient(canvas).convert("RGBA")
    draw = ImageDraw.Draw(img)
    scale = canvas / 120.0
    factor = 0.84 if maskable else 1.0

    def sx(value):
        return (60 + (value - 60) * factor) * scale

    def sw(value):
        return value * factor * scale

    # Draw each rounded bar using transformed coordinates.
    bars = [
        (28, 38, 12, 46),
        (28, 38, 36, 12),
        (28, 55, 27, 12),
        (28, 72, 36, 12),
        (80, 49, 12, 35),
    ]
    white = (255, 255, 255, 255)
    for x, y, w, h in bars:
        rounded_rect(
            draw,
            [sx(x), sx(y), sx(x + w), sx(y + h)],
            sw(6),
            white,
        )

    cx = sx(86) if not maskable else sx(81.9)
    cy = sx(34) if not maskable else sx(38.2)
    r = sw(6.2) if not maskable else sw(5.2)
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(140, 245, 218, 255))

    return img.resize((size, size), Image.LANCZOS)


def save_png(path: Path, image: Image.Image):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="PNG", optimize=True)


def save_ico(path: Path, image: Image.Image):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])


def main():
    regular = {
        512: render(512),
        256: render(256),
        192: render(192),
        180: render(180),
        64: render(64),
        48: render(48),
        32: render(32),
        16: render(16),
    }
    maskable = render(512, maskable=True)

    save_png(IMAGES / "app-icon-512.png", regular[512])
    save_png(IMAGES / "app-icon-192.png", regular[192])
    save_png(IMAGES / "app-icon-maskable-512.png", maskable)
    save_png(IMAGES / "apple-touch-icon.png", regular[180])
    save_ico(IMAGES / "app-icon.ico", regular[256])

    save_png(BRAND / "app-icon-512.png", regular[512])
    save_png(BRAND / "app-icon-256.png", regular[256])
    save_png(BRAND / "app-icon-192.png", regular[192])
    save_png(BRAND / "app-icon-maskable-512.png", maskable)
    save_png(BRAND / "apple-touch-icon.png", regular[180])
    save_png(BRAND / "favicon-32.png", regular[32])
    save_png(BRAND / "favicon-16.png", regular[16])
    save_ico(BRAND / "app-icon.ico", regular[256])

    save_ico(PUBLIC / "favicon.ico", regular[256])

    print("Generated app icons:")
    for path in [
        IMAGES / "app-icon-512.png",
        IMAGES / "app-icon-192.png",
        IMAGES / "app-icon-maskable-512.png",
        IMAGES / "apple-touch-icon.png",
        IMAGES / "app-icon.ico",
        PUBLIC / "favicon.ico",
    ]:
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
