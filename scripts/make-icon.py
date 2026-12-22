# Regenerate brand/deckhand.ico (16/32/48/256) from the "fetch platter" geometry.
# Geometry lives in 48-unit design space (keep in sync with brand/deckhand.svg);
# everything is drawn 4x supersampled and LANCZOS-downsampled per size so the
# 16px tile stays crisp. Run: uv run --with pillow python scripts/make-icon.py
from PIL import Image, ImageDraw

INK = (11, 13, 16, 255)
AMBER = (245, 165, 36, 255)
SS = 4
SIZES = [(16, 16), (32, 32), (48, 48), (256, 256)]


def render(px: int) -> Image.Image:
    # 16px hint variant: ring and arrowhead get ~40% fatter and the shaft drops;
    # at that size thin strokes dissolve and the glyph reads as a plain target.
    small = px <= 16
    ring_r, ring_sw = (12.5, 4.4) if small else (13, 3.2)
    hub_r = 4.2 if small else 4.0
    w = px * SS
    u = lambda v: v * (w / 48.0)
    im = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    cx, cy = 24, 26
    if small:
        # 16px variant: thin ring strokes dissolve into a broken circle at 16px,
        # so flip to solid fills: amber disc, ink arrow-notch carved from the top,
        # ink hub. Solid shapes survive the downscale; hairline rings do not.
        # Inset ~1px so nothing sits on the tile border at 16px.
        d.ellipse([u(3), u(3), u(45), u(45)], fill=INK)
        d.ellipse([u(cx - 15), u(11), u(cx + 15), u(41)], fill=AMBER)
        d.polygon([u(14.5), u(10), u(33.5), u(10), u(24), u(21.8)], fill=INK)
        d.ellipse([u(cx - 3.4), u(cy - 3.4), u(cx + 3.4), u(cy + 3.4)], fill=INK)
    else:
        d.ellipse([u(2), u(2), u(46), u(46)], fill=INK)                  # badge disc
        d.ellipse([u(cx - ring_r - ring_sw / 2), u(cy - ring_r - ring_sw / 2),
                   u(cx + ring_r + ring_sw / 2), u(cy + ring_r + ring_sw / 2)],
                  outline=AMBER, width=max(1, round(u(ring_sw))))
        d.ellipse([u(cx - hub_r), u(cy - hub_r), u(cx + hub_r), u(cy + hub_r)], fill=AMBER)  # hub
        d.rounded_rectangle([u(22.2), u(5), u(25.8), u(13)], radius=u(1.8), fill=AMBER)  # arrow shaft
        d.polygon([u(17), u(11), u(31), u(11), u(24), u(19.5)], fill=AMBER)              # arrow head
    return im.resize((px, px), Image.LANCZOS)


def main() -> None:
    big = render(256)
    big.save("brand/deckhand-256.png")
    big.save("brand/deckhand.ico", format="ICO", sizes=SIZES)
    # QA sheet: all sizes on dark and light tiles, two rows so nothing clips
    pad, gap, top = 16, 24, 26
    pairs = [(px, render(px)) for px, _ in SIZES]
    width = sum(2 * (px + pad) + gap for px, _ in pairs) + top
    sheet = Image.new("RGBA", (width, top + 256 + pad + gap + 144 + pad + top), (0, 0, 0, 0))
    for i, (px, img) in enumerate(pairs):
        x = top + sum(2 * (p + pad) + gap for p, _ in pairs[:i])
        for j, bg in enumerate(((11, 13, 16, 255), (242, 243, 245, 255))):
            tile = Image.new("RGBA", (px + pad, px + pad), bg)
            tile.alpha_composite(img, (pad // 2, pad // 2))
            sheet.alpha_composite(tile, (x + j * (px + pad + gap // 2), top))
    # small sizes repeated at 3x nearest-neighbour in a second row for inspection
    y2 = top + (256 + pad) + gap
    x = top
    for px, img in [p for p in pairs if p[0] <= 48]:
        zoom = img.resize((px * 3, px * 3), Image.NEAREST)
        for bg in ((11, 13, 16, 255), (242, 243, 245, 255)):
            tile = Image.new("RGBA", (px * 3 + pad, px * 3 + pad), bg)
            tile.alpha_composite(zoom, (pad // 2, pad // 2))
            sheet.alpha_composite(tile, (x, y2))
            x += px * 3 + pad + gap // 2
        x += gap
    sheet = sheet.crop((0, 0, width, y2 + 48 * 3 + pad + top))
    print("wrote brand/deckhand.ico, brand/deckhand-256.png, brand/deckhand-sheet.png")


if __name__ == "__main__":
    main()
