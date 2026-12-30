"""Generates TaskDock's clean light/white Windows 11 logo assets.

Color palette strictly adheres to the approved TaskDock visual theme:
- Clean light/white tile surface (#FFFFFF / #EFF6FF)
- Crisp slate border (#CBD5E1)
- Calm cobalt-blue primary accent (#2563EB / #1D4ED8 / #3B82F6)
- Zero dark theme colors and zero red tones.

Outputs:
- build/icon.ico  (multi-resolution: 16, 24, 32, 48, 64, 128, 256)
- build/icon.png  (512x512 master PNG)
"""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"

# Approved clean light/white + calm cobalt blue palette (zero dark, zero red)
WHITE = (255, 255, 255, 255)
CANVAS_TINT = (239, 246, 255, 255)       # #EFF6FF
BORDER_SLATE = (203, 213, 225, 255)      # #CBD5E1
COBALT = (37, 99, 235, 255)              # #2563EB
COBALT_DEEP = (29, 78, 216, 255)         # #1D4ED8
SKY_BLUE = (96, 165, 250, 255)           # #60A5FA
SOFT_BLUE = (219, 234, 254, 255)         # #DBEAFE


def draw_icon(size: int) -> Image.Image:
    """Render TaskDock icon at 4x supersampling and downsample cleanly."""
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(round(s * 0.06))
    outer_r = int(round(s * 0.22))
    border_w = max(scale, int(round(s * 0.028)))

    # 1. Clean white rounded Windows 11 app tile with crisp slate border
    draw.rounded_rectangle(
        [pad, pad, s - pad - 1, s - pad - 1],
        radius=outer_r,
        fill=WHITE,
        outline=BORDER_SLATE,
        width=border_w,
    )

    # 2. Subtle inner soft-blue top card area
    inner_pad = pad + int(round(s * 0.09))
    dock_top = int(round(s * 0.66))
    dock_bottom = s - pad - int(round(s * 0.10))
    dock_r = int(round(s * 0.09))

    # 3. Three docked workspace resource cards above the dock bar
    cards_top = inner_pad + int(round(s * 0.04))
    cards_bottom = dock_top - int(round(s * 0.07))
    gap = int(round(s * 0.045))
    avail_w = (s - 2 * inner_pad) - 2 * gap
    card_w = avail_w // 3
    card_r = max(scale, int(round(s * 0.06)))

    card_fills = [SOFT_BLUE, COBALT, SKY_BLUE]
    for idx in range(3):
        x0 = inner_pad + idx * (card_w + gap)
        x1 = x0 + card_w
        # Slight staggered heights evoke folders / links / docs docked cleanly
        top_offset = int(round(s * (0.04 if idx != 1 else 0.0)))
        draw.rounded_rectangle(
            [x0, cards_top + top_offset, x1, cards_bottom],
            radius=card_r,
            fill=card_fills[idx],
        )

        # Crisp white accent line on the center primary cobalt card
        if idx == 1 and size >= 24:
            bar_pad_x = int(round(card_w * 0.24))
            bar_h = max(scale, int(round(s * 0.032)))
            bar_y = cards_top + int(round((cards_bottom - cards_top) * 0.36))
            draw.rounded_rectangle(
                [x0 + bar_pad_x, bar_y, x1 - bar_pad_x, bar_y + bar_h],
                radius=bar_h // 2,
                fill=WHITE,
            )
            bar_y2 = bar_y + int(round(s * 0.075))
            draw.rounded_rectangle(
                [x0 + bar_pad_x, bar_y2, x1 - int(round(card_w * 0.38)), bar_y2 + bar_h],
                radius=bar_h // 2,
                fill=CANVAS_TINT,
            )

    # 4. Prominent cobalt-blue dock tray along the bottom
    draw.rounded_rectangle(
        [inner_pad, dock_top, s - inner_pad, dock_bottom],
        radius=dock_r,
        fill=COBALT_DEEP,
    )

    # 5. Clean white launch-dock indicator pill centered inside the dock bar
    pill_w = int(round((s - 2 * inner_pad) * 0.42))
    pill_h = max(scale, int(round((dock_bottom - dock_top) * 0.30)))
    pill_x0 = (s - pill_w) // 2
    pill_y0 = dock_top + ((dock_bottom - dock_top) - pill_h) // 2
    draw.rounded_rectangle(
        [pill_x0, pill_y0, pill_x0 + pill_w, pill_y0 + pill_h],
        radius=pill_h // 2,
        fill=WHITE,
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)

    master_png = draw_icon(512)
    master_png.save(BUILD_DIR / "icon.png", format="PNG")

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    rendered = [draw_icon(sz) for sz in ico_sizes]
    # Save largest frame as primary with explicit append_images so every size is custom-rendered
    rendered[-1].save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        append_images=rendered[:-1],
    )
    print(f"Generated {BUILD_DIR / 'icon.png'} and {BUILD_DIR / 'icon.ico'} ({ico_sizes})")


if __name__ == "__main__":
    main()
