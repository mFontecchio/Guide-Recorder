"""Build Chrome Web Store images from screenshots captured on a live site.

Run `node scripts/capture-store-screenshots.mjs` first (writes tests/e2e/output/store-raw-*.png),
then:  python scripts/store_assets.py
Writes store-assets/: screenshot-1-recording.png, screenshot-2-review.png (1280x800)
and promo-small.png (440x280).
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "tests" / "e2e" / "output"
OUT = ROOT / "store-assets"
INK = (15, 23, 42)
ACCENT = (249, 115, 22)


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    for name in (("segoeuib.ttf" if bold else "segoeui.ttf"), ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def fit(img: Image.Image, w: int, h: int) -> Image.Image:
    img = img.convert("RGB")
    if img.size == (w, h):
        return img
    canvas = Image.new("RGB", (w, h), (248, 250, 252))
    img.thumbnail((w, h), Image.LANCZOS)
    canvas.paste(img, (0, 0))
    return canvas


def main() -> None:
    OUT.mkdir(exist_ok=True)
    site = Image.open(RAW / "store-raw-site.png").convert("RGB")
    panel = Image.open(RAW / "store-raw-panel.png").convert("RGB")
    shot = Image.new("RGB", (1280, 800), (226, 232, 240))
    shot.paste(site.crop((0, 0, 878, 800)), (0, 0))
    shot.paste(panel.crop((0, 0, 400, 800)), (880, 0))
    shot.save(OUT / "screenshot-1-recording.png")

    review_src = RAW / "store-raw-review.png"
    if not review_src.exists():
        review_src = RAW / "review.png"
    fit(Image.open(review_src), 1280, 800).save(OUT / "screenshot-2-review.png")

    tile = Image.new("RGB", (440, 280), INK)
    d = ImageDraw.Draw(tile)
    d.rectangle([0, 0, 8, 280], fill=ACCENT)
    icon = Image.open(ROOT / "extension" / "icons" / "icon-128.png").convert("RGBA").resize((96, 96), Image.LANCZOS)
    tile.paste(icon, (36, 40), icon)
    d.text((36, 156), "Guide Recorder", font=font(34, bold=True), fill=(255, 255, 255))
    d.text((36, 204), "Click through a task once.", font=font(18), fill=(203, 213, 225))
    d.text((36, 230), "Get a step-by-step guide with screenshots.", font=font(18), fill=(203, 213, 225))
    tile.save(OUT / "promo-small.png")

    for f in sorted(OUT.glob("*.png")):
        print(f"wrote {f.relative_to(ROOT)} {Image.open(f).size}")


if __name__ == "__main__":
    main()
