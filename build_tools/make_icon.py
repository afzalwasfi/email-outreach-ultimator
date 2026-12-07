"""Draws the Email Outreach Ultimator icon (red + black) and writes icon.png / icon.ico."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

S = 1024
RED = (225, 14, 32, 255)
RED_DARK = (150, 6, 18, 255)
BLACK = (10, 10, 12, 255)


def draw() -> Image.Image:
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # black rounded tile with a red rim
    d.rounded_rectangle((24, 24, S - 24, S - 24), radius=210, fill=RED)
    d.rounded_rectangle((60, 60, S - 60, S - 60), radius=180, fill=BLACK)

    # red glow behind envelope
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((210, 230, 830, 830), fill=(225, 14, 32, 110))
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    img.alpha_composite(glow)
    d = ImageDraw.Draw(img)

    # envelope
    x0, y0, x1, y1 = 230, 330, 800, 720
    d.rounded_rectangle((x0, y0, x1, y1), radius=46, fill=RED)
    # flap (black V)
    w = 34
    mid = ((x0 + x1) // 2, 545)
    d.line([(x0 + 40, y0 + 30), mid, (x1 - 40, y0 + 30)], fill=BLACK, width=w, joint="curve")
    # lower folds
    d.line([(x0 + 40, y1 - 34), (430, 560)], fill=RED_DARK, width=18)
    d.line([(x1 - 40, y1 - 34), (600, 560)], fill=RED_DARK, width=18)

    # speed streaks (outreach / "ultimate" motion) on the left
    for i, (yy, ln) in enumerate([(410, 70), (500, 100), (590, 60)]):
        d.rounded_rectangle((x0 - 40 - ln, yy - 14, x0 - 40, yy + 14), radius=14, fill=RED)

    # arrow badge bottom-right
    cx, cy, r = 770, 740, 150
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=BLACK)
    d.ellipse((cx - r + 22, cy - r + 22, cx + r - 22, cy + r - 22), fill=RED)
    d.polygon([(cx - 62, cy - 58), (cx + 72, cy), (cx - 62, cy + 58), (cx - 30, cy)], fill=BLACK)
    return img


def main(out_dir: str) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    img = draw()
    img.resize((512, 512), Image.LANCZOS).save(out / "icon.png")
    img.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("icon written to", out)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "assets")
