"""Generate Android launcher icons from public/logo.png (MTF群岛).

Legacy square icons + circular round icons + adaptive-icon foreground layers.
Run: py -3 tools/make_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT.parent / "public" / "logo.png"
RES = ROOT / "app" / "src" / "main" / "res"

LEGACY = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOREGROUND = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
FOREGROUND_SCALE = 0.60  # safe zone: 66/108 dp


def circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def main() -> None:
    logo = Image.open(LOGO).convert("RGBA")
    # 1x1 preview: most common opaque colour = the tile background
    opaque = [(r, g, b) for r, g, b, a in logo.getdata() if a > 250]
    bg = max(set(opaque), key=opaque.count)
    print("logo", logo.size, "background", bg)

    for density, size in LEGACY.items():
        out = RES / f"mipmap-{density}"
        out.mkdir(parents=True, exist_ok=True)

        square = logo.resize((size, size), Image.LANCZOS)
        square.save(out / "ic_launcher.png", optimize=True)

        round_icon = square.copy()
        round_icon.putalpha(circle_mask(size))
        round_icon.save(out / "ic_launcher_round.png", optimize=True)

    for density, size in FOREGROUND.items():
        out = RES / f"drawable-{density}"
        out.mkdir(parents=True, exist_ok=True)
        canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        inner = int(size * FOREGROUND_SCALE)
        art = logo.resize((inner, inner), Image.LANCZOS)
        offset = (size - inner) // 2
        canvas.alpha_composite(art, (offset, offset))
        canvas.save(out / "ic_launcher_foreground.png", optimize=True)

    color = "#%02X%02X%02X" % bg
    (RES / "values" / "ic_launcher_colors.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<resources>\n"
        f'    <color name="ic_launcher_background">{color}</color>\n'
        "</resources>\n",
        encoding="utf-8",
    )

    anydpi = RES / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    adaptive = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background" />\n'
        '    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n'
        "</adaptive-icon>\n"
    )
    (anydpi / "ic_launcher.xml").write_text(adaptive, encoding="utf-8")
    (anydpi / "ic_launcher_round.xml").write_text(adaptive, encoding="utf-8")
    print("done ->", RES)


if __name__ == "__main__":
    main()
