#!/usr/bin/env python3
"""Regenerate the extension's icons.

Committed alongside the PNGs so the mark is reproducible rather than a binary nobody can
change. Stroke geometry only — no font, no image library, no dependency to install.

    python3 leadzolo-extension/icons/make-icons.py
"""
import math
import struct
import zlib
from pathlib import Path

BACKGROUND = (0x1D, 0x7A, 0x4C)  # --ok green, so it never reads as the Zillow extension's blue W
FOREGROUND = (0xFF, 0xFF, 0xFF)
# An "L" for LeadZolo, as two strokes in a unit square.
POINTS = [(0.30, 0.16), (0.30, 0.80), (0.78, 0.80)]
STROKE = 0.13  # of the icon's width


def _distance_to_segment(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    if dx == 0 and dy == 0:
        t = 0.0
    else:
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _chunk(tag, data):
    return (struct.pack('>I', len(data)) + tag + data
            + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))


def render(size):
    half_stroke = size * STROKE / 2
    points = [(x * size, y * size) for x, y in POINTS]
    rows = []
    for y in range(size):
        row = bytearray([0])  # PNG filter type 0
        for x in range(size):
            px, py = x + 0.5, y + 0.5
            on = any(
                _distance_to_segment(px, py, *points[i], *points[i + 1]) <= half_stroke
                for i in range(len(points) - 1)
            )
            row += bytes(FOREGROUND if on else BACKGROUND)
        rows.append(bytes(row))
    return (b'\x89PNG\r\n\x1a\n'
            + _chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
            + _chunk(b'IDAT', zlib.compress(b''.join(rows), 9))
            + _chunk(b'IEND', b''))


if __name__ == '__main__':
    here = Path(__file__).resolve().parent
    for size in (16, 48, 128):
        (here / f'icon{size}.png').write_bytes(render(size))
        print(f'wrote icon{size}.png')
