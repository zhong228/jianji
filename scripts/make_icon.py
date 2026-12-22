"""Generate antialiased app icon, tray icon and multi-size ICO without third-party libs."""
import math
import os
import struct
import sys
import zlib

ACCENT_TOP = (219, 89, 62)
ACCENT_BOTTOM = (173, 53, 38)
SUPERSAMPLE = 4

ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]


def clamp(value, low, high):
    return max(low, min(high, value))


def clamp255(value):
    return int(round(clamp(value, 0, 255)))


def in_rounded_rect(px, py, x0, y0, x1, y1, radius):
    if px < x0 or px > x1 or py < y0 or py > y1:
        return False
    cx = clamp(px, x0 + radius, x1 - radius)
    cy = clamp(py, y0 + radius, y1 - radius)
    return (px - cx) ** 2 + (py - cy) ** 2 <= radius ** 2


def in_circle(px, py, cx, cy, radius):
    return (px - cx) ** 2 + (py - cy) ** 2 <= radius ** 2


def sample_color(nx, ny):
    """Normalized coordinates 0..1, returns RGBA."""
    if not in_rounded_rect(nx, ny, 0.055, 0.055, 0.945, 0.945, 0.215):
        return (0, 0, 0, 0)

    shade = (ny - 0.055) / 0.89
    base = [
        ACCENT_TOP[i] * (1 - shade) + ACCENT_BOTTOM[i] * shade
        for i in range(3)
    ]
    highlight = max(0.0, 1.0 - math.hypot(nx - 0.28, ny - 0.24) / 0.62)
    rgb = [clamp255(base[i] + 24 * highlight) for i in range(3)]

    glyph = (
        in_rounded_rect(nx, ny, 0.375, 0.235, 0.455, 0.735, 0.04)
        or in_rounded_rect(nx, ny, 0.375, 0.655, 0.65, 0.735, 0.04)
        or in_circle(nx, ny, 0.665, 0.345, 0.042)
    )
    if glyph:
        rgb = [255, 255, 255]
    return (rgb[0], rgb[1], rgb[2], 255)


def render(size):
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            total = [0, 0, 0, 0]
            for sy in range(SUPERSAMPLE):
                for sx in range(SUPERSAMPLE):
                    nx = (x + (sx + 0.5) / SUPERSAMPLE) / size
                    ny = (y + (sy + 0.5) / SUPERSAMPLE) / size
                    r, g, b, a = sample_color(nx, ny)
                    total[0] += r * a
                    total[1] += g * a
                    total[2] += b * a
                    total[3] += a
            count = SUPERSAMPLE * SUPERSAMPLE
            alpha = total[3] / count
            if alpha <= 0:
                row.extend((0, 0, 0, 0))
                continue
            rgb = [
                clamp255(total[i] / max(total[3], 1))
                for i in range(3)
            ]
            row.extend((rgb[0], rgb[1], rgb[2], clamp255(alpha)))
        rows.append(bytes(row))
    return rows


def png_bytes(rows, size):
    raw = bytearray()
    for row in rows:
        raw.append(0)
        raw.extend(row)

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def write_ico(path, images):
    header = struct.pack("<HHH", 0, 1, len(images))
    directory = bytearray()
    payload = bytearray()
    offset = 6 + 16 * len(images)
    for size, data in images:
        dimension = 0 if size == 256 else size
        directory.extend(
            struct.pack("<BBBBHHII", dimension, dimension, 0, 0, 1, 32, len(data), offset)
        )
        payload.extend(data)
        offset += len(data)
    with open(path, "wb") as fh:
        fh.write(header + bytes(directory) + bytes(payload))


def main():
    build_dir = sys.argv[1] if len(sys.argv) > 1 else "build"
    os.makedirs(build_dir, exist_ok=True)

    images = []
    for size in ICO_SIZES:
        images.append((size, png_bytes(render(size), size)))

    icon_png = png_bytes(render(512), 512)
    with open(os.path.join(build_dir, "icon.png"), "wb") as fh:
        fh.write(icon_png)
    with open(os.path.join(build_dir, "tray.png"), "wb") as fh:
        fh.write(png_bytes(render(32), 32))
    write_ico(os.path.join(build_dir, "icon.ico"), images)

    print(os.path.join(build_dir, "icon.png"))
    print(os.path.join(build_dir, "tray.png"))
    print(os.path.join(build_dir, "icon.ico"))


if __name__ == "__main__":
    main()
