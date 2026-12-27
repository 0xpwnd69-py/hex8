#!/usr/bin/env python3
"""Assemble the built-in CHIP-8 demo ROMs and generate roms.js.

Usage: python tools/build_roms.py
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROM_DIR = ROOT / "roms"


class Asm:
    """Tiny two-pass CHIP-8 assembler."""

    def __init__(self, origin: int = 0x200) -> None:
        self.origin = origin
        self.items: list[tuple[str, object]] = []

    def label(self, name: str) -> None:
        self.items.append(("label", name))

    def _op(self, fn) -> None:
        self.items.append(("word", fn))

    def data(self, *values: int) -> None:
        self.items.append(("bytes", bytes(values)))

    @staticmethod
    def _target(target, labels):
        if isinstance(target, str):
            if target not in labels:
                raise KeyError(f"unknown label: {target}")
            return labels[target]
        return int(target)

    def _jump(self, base: int, target) -> None:
        self._op(lambda labels, pc, b=base, t=target: b | (self._target(t, labels) & 0xFFF))

    # -- instructions -------------------------------------------------
    def cls(self): self._op(lambda l, p: 0x00E0)
    def ret(self): self._op(lambda l, p: 0x00EE)
    def jp(self, target): self._jump(0x1000, target)
    def call(self, target): self._jump(0x2000, target)
    def se(self, x, nn): self._op(lambda l, p, x=x, nn=nn: 0x3000 | (x << 8) | (nn & 0xFF))
    def sne(self, x, nn): self._op(lambda l, p, x=x, nn=nn: 0x4000 | (x << 8) | (nn & 0xFF))
    def se_reg(self, x, y): self._op(lambda l, p, x=x, y=y: 0x5000 | (x << 8) | (y << 4))
    def ld(self, x, nn): self._op(lambda l, p, x=x, nn=nn: 0x6000 | (x << 8) | (nn & 0xFF))
    def add(self, x, nn): self._op(lambda l, p, x=x, nn=nn: 0x7000 | (x << 8) | (nn & 0xFF))

    def _alu(self, x, y, code):
        self._op(lambda l, p, x=x, y=y, c=code: 0x8000 | (x << 8) | (y << 4) | c)

    def ld_reg(self, x, y): self._alu(x, y, 0x0)
    def or_(self, x, y): self._alu(x, y, 0x1)
    def and_(self, x, y): self._alu(x, y, 0x2)
    def xor(self, x, y): self._alu(x, y, 0x3)
    def add_reg(self, x, y): self._alu(x, y, 0x4)
    def sub(self, x, y): self._alu(x, y, 0x5)
    def shr(self, x, y): self._alu(x, y, 0x6)
    def subn(self, x, y): self._alu(x, y, 0x7)
    def shl(self, x, y): self._alu(x, y, 0xE)

    def sne_reg(self, x, y): self._op(lambda l, p, x=x, y=y: 0x9000 | (x << 8) | (y << 4))
    def ld_i(self, target): self._jump(0xA000, target)
    def jp_v0(self, target): self._jump(0xB000, target)
    def rnd(self, x, nn): self._op(lambda l, p, x=x, nn=nn: 0xC000 | (x << 8) | (nn & 0xFF))
    def drw(self, x, y, n): self._op(lambda l, p, x=x, y=y, n=n: 0xD000 | (x << 8) | (y << 4) | (n & 0xF))
    def skp(self, x): self._op(lambda l, p, x=x: 0xE09E | (x << 8))
    def sknp(self, x): self._op(lambda l, p, x=x: 0xE0A1 | (x << 8))

    def _fx(self, x, code):
        self._op(lambda l, p, x=x, c=code: 0xF000 | (x << 8) | c)

    def ld_vx_dt(self, x): self._fx(x, 0x07)
    def ld_vx_k(self, x): self._fx(x, 0x0A)
    def ld_dt_vx(self, x): self._fx(x, 0x15)
    def ld_st_vx(self, x): self._fx(x, 0x18)
    def add_i(self, x): self._fx(x, 0x1E)
    def ld_f_vx(self, x): self._fx(x, 0x29)
    def ld_b_vx(self, x): self._fx(x, 0x33)
    def ld_i_vx(self, x): self._fx(x, 0x55)
    def ld_vx_i(self, x): self._fx(x, 0x65)

    def assemble(self) -> bytes:
        labels: dict[str, int] = {}
        pc = self.origin
        for kind, payload in self.items:
            if kind == "label":
                if payload in labels:
                    raise ValueError(f"duplicate label: {payload}")
                labels[payload] = pc
            elif kind == "word":
                pc += 2
            elif kind == "bytes":
                pc += len(payload)
        out = bytearray()
        pc = self.origin
        for kind, payload in self.items:
            if kind == "label":
                continue
            if kind == "word":
                word = payload(labels, pc) & 0xFFFF
                out += bytes([(word >> 8) & 0xFF, word & 0xFF])
                pc += 2
            else:
                out += payload
                pc += len(payload)
        if self.origin + len(out) > 4096:
            raise ValueError("ROM does not fit in 4 KiB of memory")
        return bytes(out)


def build_bounce() -> bytes:
    """An 8x8 ball bouncing inside a frame, paced by the delay timer."""
    a = Asm()
    a.cls()
    # Draw the frame: eight 8x8 border tiles on the top edge and eight on the bottom.
    a.ld(0, 0)
    a.ld(1, 0)
    a.ld_i("frame_tile")
    a.label("top_row")
    a.drw(0, 1, 8)
    a.add(0, 8)
    a.se(0, 64)
    a.jp("top_row")
    a.ld(0, 0)
    a.ld(1, 24)
    a.label("bottom_row")
    a.drw(0, 1, 8)
    a.add(0, 8)
    a.se(0, 64)
    a.jp("bottom_row")
    # Persistent state: V2=x, V3=y, V4=dx, V5=dy. V8/V9 keep the previous position.
    a.ld(2, 28)
    a.ld(3, 12)
    a.ld(4, 1)
    a.ld(5, 1)
    a.ld_i("ball")
    a.drw(2, 3, 8)          # kick-off ball; from here on every loop erases its old spot
    a.label("loop")
    a.ld_reg(8, 2)          # remember the old position
    a.ld_reg(9, 3)
    a.add_reg(2, 4)         # x += dx
    a.se(2, 0xFF)           # underflowed below 0?
    a.jp("check_right")
    a.ld(2, 0)
    a.ld(4, 1)
    a.jp("move_y")
    a.label("check_right")
    a.se(2, 57)             # overshot the right wall (x max is 56)?
    a.jp("move_y")
    a.ld(2, 56)
    a.ld(4, 0xFF)           # dx = -1
    a.label("move_y")
    a.add_reg(3, 5)         # y += dy
    a.se(3, 7)              # above the playfield?
    a.jp("check_bottom")
    a.ld(3, 8)
    a.ld(5, 1)
    a.jp("render")
    a.label("check_bottom")
    a.se(3, 17)             # below the playfield (y max is 16)?
    a.jp("render")
    a.ld(3, 16)
    a.ld(5, 0xFF)           # dy = -1
    a.label("render")
    # XOR the new sprite on, then XOR the old one off right away. The ball is
    # never missing for more than a single instruction, so there is no flicker.
    a.ld_i("ball")
    a.drw(2, 3, 8)          # draw at the new position
    a.drw(8, 9, 8)          # erase the old position
    # Pace the loop with the delay timer: 2 ticks = roughly two 60 Hz frames.
    a.ld(6, 2)
    a.ld_dt_vx(6)
    a.label("wait")
    a.ld_vx_dt(6)
    a.se(6, 0)
    a.jp("wait")
    a.jp("loop")
    a.label("frame_tile")
    a.data(0xFF, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0xFF)
    a.label("ball")
    a.data(0x3C, 0x7E, 0xFF, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C)
    return a.assemble()


def build_paint() -> bytes:
    """Interactive 8-pixel grid painter: move a cursor, stamp or erase tiles."""
    a = Asm()
    a.cls()
    a.ld(2, 24)             # cursor x
    a.ld(3, 8)              # cursor y
    a.ld(6, 0x18)           # y mask -> 0, 8, 16, 24
    a.ld(7, 0x38)           # x mask -> 0..56 step 8
    a.label("loop")
    a.ld_i("cursor")
    a.drw(2, 3, 8)          # draw cursor
    a.ld_vx_k(4)            # wait for a key press -> V4
    a.ld_i("cursor")
    a.drw(2, 3, 8)          # erase cursor again
    a.se(4, 2)              # 2 = up
    a.jp("not_up")
    a.add(3, 0xF8)
    a.and_(3, 6)
    a.jp("release")
    a.label("not_up")
    a.se(4, 8)              # 8 = down
    a.jp("not_down")
    a.add(3, 8)
    a.and_(3, 6)
    a.jp("release")
    a.label("not_down")
    a.se(4, 4)              # 4 = left
    a.jp("not_left")
    a.add(2, 0xF8)
    a.and_(2, 7)
    a.jp("release")
    a.label("not_left")
    a.se(4, 6)              # 6 = right
    a.jp("not_right")
    a.add(2, 8)
    a.and_(2, 7)
    a.jp("release")
    a.label("not_right")
    a.se(4, 5)              # 5 = stamp / un-stamp
    a.jp("not_stamp")
    a.ld_i("stamp")
    a.drw(2, 3, 8)
    a.jp("release")
    a.label("not_stamp")
    a.se(4, 0)              # 0 = clear the canvas
    a.jp("release")
    a.cls()
    # Do not consume the same held key twice: wait for it to be released.
    a.label("release")
    a.sknp(4)
    a.jp("release")
    a.jp("loop")
    a.label("cursor")
    a.data(0xFF, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0xFF)
    a.label("stamp")
    a.data(0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF)
    return a.assemble()


def sierpinski_tiles() -> list[int]:
    """32 tiles of 8x8 pixels, lit where (x & y) == 0."""
    tiles: list[int] = []
    for tile_row in range(4):
        for tile_col in range(8):
            for row in range(8):
                y = tile_row * 8 + row
                byte = 0
                for col in range(8):
                    x = tile_col * 8 + col
                    if (x & y) == 0:
                        byte |= 0x80 >> col
                tiles.append(byte)
    return tiles


def build_sierpinski() -> bytes:
    """Draw a 64x32 fractal tile by tile, then idle."""
    a = Asm()
    a.cls()
    a.ld(3, 8)
    a.ld(0, 0)              # x
    a.ld(1, 0)              # y
    a.ld(2, 4)              # rows remaining
    a.ld_i("tiles")
    a.label("loop")
    a.drw(0, 1, 8)
    a.add_i(3)              # I += 8 (next tile)
    a.add_reg(0, 3)         # x += 8
    a.se(0, 64)
    a.jp("loop")
    a.ld(0, 0)
    a.add_reg(1, 3)         # y += 8
    a.add(2, 0xFF)          # tiles -= 1
    a.se(2, 0)
    a.jp("loop")
    a.label("done")
    a.jp("done")
    a.label("tiles")
    a.data(*sierpinski_tiles())
    return a.assemble()


ROMS = [
    {
        "id": "bounce",
        "name": "Bouncing Ball",
        "kind": "Autoplay demo",
        "tagline": "An 8x8 ball ricochets around a timer-paced frame.",
        "keys": "Autoplay demo - it exercises XOR drawing, delay timers and boundary checks.",
        "build": build_bounce,
    },
    {
        "id": "paint",
        "name": "Keypad Paint",
        "kind": "Interactive",
        "tagline": "Move the cursor on an 8-pixel grid and stamp XOR tiles.",
        "keys": "2 up - 8 down - 4 left - 6 right - 5 stamp - 0 clear",
        "build": build_paint,
    },
    {
        "id": "sierpinski",
        "name": "Sierpinski",
        "kind": "Generative",
        "tagline": "A 64x32 XOR fractal revealed tile by tile.",
        "keys": "Autoplay demo - it exercises indexed drawing and countdown loops.",
        "build": build_sierpinski,
    },
]


def main() -> None:
    ROM_DIR.mkdir(parents=True, exist_ok=True)
    manifest = []
    for rom in ROMS:
        data = rom["build"]()
        path = ROM_DIR / f"{rom['id']}.ch8"
        path.write_bytes(data)
        manifest.append(
            {
                "id": rom["id"],
                "name": rom["name"],
                "kind": rom["kind"],
                "tagline": rom["tagline"],
                "keys": rom["keys"],
                "bytes": len(data),
                "base64": base64.b64encode(data).decode("ascii"),
            }
        )
        print(f"{path.relative_to(ROOT)}: {len(data)} bytes")
    js = "/* Generated by tools/build_roms.py - do not edit by hand. */\n"
    js += "window.HEX8_ROMS = " + json.dumps(manifest, indent=2) + ";\n"
    (ROOT / "roms.js").write_text(js, encoding="utf-8", newline="\n")
    print("roms.js: %d cartridges" % len(manifest))


if __name__ == "__main__":
    main()
