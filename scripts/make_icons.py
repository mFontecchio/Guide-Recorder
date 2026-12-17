"""Generate the extension icons (a record dot over a numbered step card)."""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
SCALE = 8  # draw large then downsample for smooth edges


def draw(size: int) -> Image.Image:
    s = size * SCALE
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    r = s * 0.2
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=r, fill=(37, 99, 235, 255))
    # Step "card" lines
    pad = s * 0.2
    lw = s * 0.09
    for i, frac in enumerate((0.62, 0.48, 0.55)):
        y = s * 0.3 + i * s * 0.17
        d.rounded_rectangle([pad, y, pad + (s - 2 * pad) * frac, y + lw], radius=lw / 2, fill=(255, 255, 255, 235))
    # Record dot
    cr = s * 0.17
    cx, cy = s * 0.72, s * 0.7
    d.ellipse([cx - cr - s * 0.04, cy - cr - s * 0.04, cx + cr + s * 0.04, cy + cr + s * 0.04], fill=(255, 255, 255, 255))
    d.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=(217, 45, 32, 255))
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for size in (16, 32, 48, 128):
        draw(size).save(OUT / f"icon-{size}.png")
        print(f"wrote icon-{size}.png")


if __name__ == "__main__":
    main()
