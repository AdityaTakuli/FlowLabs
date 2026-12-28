"""Draw FlowLabs' icons from one definition of the mark.

    python scripts/make_icons.py

writes ``packaging/icons/flowlabs.svg`` (the app icon), ``flowlabs.png`` (1024 px: CI makes the
macOS .icns from it), ``flowlabs-256.png`` (the Linux menu icon), ``flowlabs.ico`` (16 to 256 px
for Windows) and the favicon in ``apps/web/index.html``, drawn by headless Chrome or Chromium.

The mark is an F drawn as two streams, the short one ending in the signal dot. The app draws the
same paths in ``apps/web/src/components/TopBar.tsx`` (LogoMark).
"""

from __future__ import annotations

import io
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "packaging" / "icons"
SIGNAL = "#FF5A1F"
INK = "#F5F5F7"

# on a 64-unit grid
STEM = "M46 15H25a9 9 0 0 0-9 9v26"
ARM = "M16 33h17"
DOT = (43.5, 33, 5)


def mark(ink: str = INK, small: bool = False) -> str:
    """At 16 and 32 px the strokes are a little heavier and the dot sits further out, so the two
    stay apart."""
    cx, cy, r = DOT
    width = 8 if small else 7
    arm = "M16 33h14" if small else ARM
    if small:
        cx, r = cx + 2, r + 0.5
    return (
        f'<path d="{STEM}" stroke="{ink}" stroke-width="{width}" stroke-linecap="round" fill="none"/>'
        f'<path d="{arm}" stroke="{ink}" stroke-width="{width}" stroke-linecap="round"/>'
        f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{SIGNAL}"/>'
    )


def icon_svg(size: int = 1024, small: bool = False) -> str:
    """The app icon. Large sizes keep the margin macOS and Windows expect around a tile; small ones
    (16, 32) fill the square so the F stays readable."""
    inset = 0 if small else round(size * 0.098)  # 824 of 1024, Apple's icon grid
    tile = size - 2 * inset
    radius = round(tile * (0.2 if small else 0.225))
    scale = tile / 64 * (0.82 if small else 0.74)
    offset = inset + (tile - 64 * scale) / 2
    hairline = "" if small else (
        f'<rect x="{inset + 1}" y="{inset + 1}" width="{tile - 2}" height="{tile - 2}" rx="{radius - 1}" '
        f'fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>'
    )  # fmt: skip
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}">'
        '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#1f1f22"/><stop offset="1" stop-color="#000000"/></linearGradient></defs>'
        f'<rect x="{inset}" y="{inset}" width="{tile}" height="{tile}" rx="{radius}" fill="url(#g)"/>'
        f"{hairline}"
        f'<g transform="translate({offset:.2f} {offset:.2f}) scale({scale:.4f})">{mark(small=small)}</g>'
        "</svg>"
    )


def favicon() -> None:
    """Put the small icon into apps/web/index.html as an inline SVG favicon."""
    page = ROOT / "apps" / "web" / "index.html"
    html = page.read_text()
    svg = icon_svg(32, small=True).replace(' width="32" height="32" viewBox', " viewBox", 1)
    data = svg.replace('"', "'").replace("#", "%23")
    start = html.index('<link rel="icon" href="')
    end = html.index('" />', start) + len('" />')
    page.write_text(html[:start] + f'<link rel="icon" href="data:image/svg+xml,{data}" />' + html[end:])


def chrome() -> str:
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"):
        found = shutil.which(name)
        if found:
            return found
    sys.exit("make_icons: needs Google Chrome or Chromium to draw the icons")


def render(svg: str, size: int, browser: str) -> bytes:
    with tempfile.TemporaryDirectory() as folder:
        page = Path(folder) / "icon.html"
        out = Path(folder) / "icon.png"
        page.write_text(f"<!doctype html><style>html,body{{margin:0;background:transparent}}</style>{svg}")
        subprocess.run(
            [browser, "--headless", "--no-sandbox", "--hide-scrollbars", "--default-background-color=00000000",
             f"--window-size={size},{size}", f"--screenshot={out}", page.as_uri()],
            check=True, capture_output=True,
        )  # fmt: skip
        return out.read_bytes()


def main() -> None:
    from PIL import Image

    browser = chrome()
    ICONS.mkdir(parents=True, exist_ok=True)
    (ICONS / "flowlabs.svg").write_text(icon_svg() + "\n")
    big = Image.open(io.BytesIO(render(icon_svg(1024), 1024, browser))).convert("RGBA")
    big.save(ICONS / "flowlabs.png", optimize=True)
    big.resize((256, 256), Image.Resampling.LANCZOS).save(ICONS / "flowlabs-256.png", optimize=True)  # Linux menus
    sizes = [16, 32, 48, 64, 128, 256]
    frames = []
    for size in sizes:
        if size <= 32:  # drawn at its size, full bleed, not shrunk from the big one
            frames.append(Image.open(io.BytesIO(render(icon_svg(size, small=True), size, browser))).convert("RGBA"))
        else:
            frames.append(big.resize((size, size), Image.Resampling.LANCZOS))
    frames[-1].save(ICONS / "flowlabs.ico", sizes=[(s, s) for s in sizes], append_images=frames[:-1])
    favicon()
    made = ", ".join(str(p.relative_to(ROOT)) for p in sorted(ICONS.glob("flowlabs*")))
    print(f"wrote {made} and the favicon in apps/web/index.html")


if __name__ == "__main__":
    main()
