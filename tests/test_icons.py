"""The app icons are drawn by scripts/make_icons.py: check what it wrote is all there and current."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "packaging" / "icons"


def _script():
    spec = importlib.util.spec_from_file_location("make_icons", ROOT / "scripts" / "make_icons.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_svg_and_favicon_match_the_script():
    icons = _script()
    assert (ICONS / "flowlabs.svg").read_text().strip() == icons.icon_svg()
    small = icons.icon_svg(32, small=True).replace(' width="32" height="32" viewBox', " viewBox", 1)
    favicon = "data:image/svg+xml," + small.replace('"', "'").replace("#", "%23")
    assert f'<link rel="icon" href="{favicon}" />' in (ROOT / "apps" / "web" / "index.html").read_text()


def test_small_icons_are_drawn_heavier():
    icons = _script()
    assert 'stroke-width="8"' in icons.icon_svg(16, small=True)
    assert 'stroke-width="7"' in icons.icon_svg()


def test_every_size_is_there():
    image = pytest.importorskip("PIL.Image")
    png = image.open(ICONS / "flowlabs.png")
    assert png.size == (1024, 1024) and png.mode == "RGBA"
    assert png.getpixel((4, 4))[3] == 0  # a margin around the tile, as macOS expects
    assert image.open(ICONS / "flowlabs-256.png").size == (256, 256)
    ico = image.open(ICONS / "flowlabs.ico")
    assert {(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)} <= set(ico.info["sizes"])
