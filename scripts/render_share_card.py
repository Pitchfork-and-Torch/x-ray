"""Render docs/share-card.html into the public share images.

The footer version is read from the VERSION file at the repo root.
"""
import shutil
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HTML = ROOT / "docs" / "share-card.html"
VERSION_FILE = ROOT / "VERSION"
PNG = ROOT / "public" / "og.png"
JPG = ROOT / "public" / "og.jpg"
SHARE_PNG = ROOT / "public" / "share-card.png"
SHARE_JPG = ROOT / "public" / "share-card.jpg"
FONT = Path.home() / "spectradesk-web" / "public" / "fonts" / "fontshare"


def read_version() -> str:
    version = VERSION_FILE.read_text(encoding="utf-8").strip()
    parts = version.split(".")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        raise SystemExit("VERSION must be three numbers separated by dots")
    return version


def font_css() -> str:
    specs = [
        ("Clash Display", 300, FONT / "clash-display" / "woff2" / "ClashDisplay-Light.woff2"),
        ("Clash Display", 500, FONT / "clash-display" / "woff2" / "ClashDisplay-Medium.woff2"),
        ("Clash Display", 600, FONT / "clash-display" / "woff2" / "ClashDisplay-Semibold.woff2"),
        ("Satoshi", 500, FONT / "satoshi" / "woff2" / "Satoshi-Medium.woff2"),
        ("Satoshi", 700, FONT / "satoshi" / "woff2" / "Satoshi-Bold.woff2"),
    ]
    faces = []
    for family, weight, path in specs:
        if not path.is_file():
            continue
        faces.append(
            "@font-face{font-family:'"
            + family
            + "';src:url('"
            + path.as_uri()
            + "') format('woff2');font-weight:"
            + str(weight)
            + ";font-display:block;}"
        )
    return "".join(faces)


def main() -> None:
    version = read_version()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(
            viewport={"width": 1200, "height": 630},
            device_scale_factor=1,
        )
        page.goto(HTML.as_uri(), wait_until="networkidle")
        css = font_css()
        if css:
            page.add_style_tag(content=css)
        page.locator("#card-version").evaluate(
            "(el, version) => { el.textContent = version; }",
            version,
        )
        page.evaluate("() => document.fonts.ready")
        page.locator(".canvas").screenshot(path=str(PNG), type="png")
        browser.close()

    image = Image.open(PNG).convert("RGB")
    if image.size != (1200, 630):
        raise SystemExit("share card must be 1200 by 630, got %s" % (image.size,))
    image.save(PNG, "PNG", optimize=True)
    image.save(JPG, "JPEG", quality=90, optimize=True, progressive=True)
    shutil.copyfile(PNG, SHARE_PNG)
    shutil.copyfile(JPG, SHARE_JPG)
    print("version", version)
    for path in (PNG, JPG, SHARE_PNG, SHARE_JPG):
        print("wrote %s (%s bytes)" % (path.name, path.stat().st_size))


if __name__ == "__main__":
    main()
