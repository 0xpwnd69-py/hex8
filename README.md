# hex8

**A tiny, dependency-free CHIP-8 emulator that runs entirely in your browser.**

[![CI](https://github.com/0xpwnd69-py/hex8/actions/workflows/ci.yml/badge.svg)](https://github.com/0xpwnd69-py/hex8/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-5ef2c8)](#why-hex8)
[![Live demo](https://img.shields.io/badge/demo-0xpwnd69--py.github.io%2Fhex8-22d3ee)](https://0xpwnd69-py.github.io/hex8/)

> **Play it now:** https://0xpwnd69-py.github.io/hex8/

![hex8 running the Sierpinski demo cartridge](assets/screenshot.png)

A complete CHIP-8 interpreter in a few hundred lines of plain JavaScript, set in a warm monochrome CRT on a paper-and-ink page, with a working keypad, sound, live CPU registers and a disassembly trace. Three hand-assembled demo cartridges are built in, and you can drop any `.ch8` ROM straight onto the screen.

## Why hex8?

- **Zero dependencies, zero build step.** No frameworks, no bundler, no npm install. Open `index.html` and it runs — offline, from `file://` if you like.
- **A real CPU, exposed.** 4 KiB RAM, 16 registers, 16-level stack, 64×32 XOR display, delay/sound timers and the full 35-opcode instruction set — all visible live in the CPU state panel.
- **No network calls, no telemetry.** Everything stays in the tab. ROMs you load never leave your machine.
- **Tested.** The core runs in Node and is covered by 29 unit tests (`node --test`), and CI verifies the demo ROMs rebuild byte-for-byte.
- **Comfortable.** Keyboard and multi-touch keypad, arrow-key aliases, pause/resume, four CPU speeds, volume mute, drag-and-drop ROM loading and an honest error screen if a ROM executes an invalid opcode.

## Cartridges

| # | Cartridge | Type | What it shows | Controls |
|---|---|---|---|---|
| 01 | **Bouncing Ball** | Autoplay demo | XOR sprite drawing, delay-timer pacing, wall/boundary checks | Autoplay |
| 02 | **Keypad Paint** | Interactive | `LD Vx, K` key wait, key polling, 8-pixel grid cursor, XOR stamping | `2` up · `8` down · `4` left · `6` right · `5` stamp · `0` clear |
| 03 | **Sierpinski** | Generative | Indexed `DRW`, `ADD I`, nested countdown loops — draws a 64×32 XOR fractal tile by tile | Autoplay |

All three are assembled from source by [`tools/build_roms.py`](tools/build_roms.py) (a tiny two-pass CHIP-8 assembler) and inlined into `roms.js` as base64, so the app needs no `fetch()` and works from `file://`.

## Using it

Open the app and press the hex keypad or use your keyboard. Keys map to the standard CHIP-8 16-key layout:

```text
 CHIP-8 keypad          Your keyboard
 1  2  3  C             1  2  3  4
 4  5  6  D      <->    Q  W  E  R
 7  8  9  E             A  S  D  F
 A  0  B  F             Z  X  C  V
```

- **Arrows** are aliases for `2 / 4 / 6 / 8` (handy for Keypad Paint).
- **Space** toggles pause/resume. **Reset** re-seats the current cartridge.
- **Speed** switches between 250, 600 (default), 1200 and 2500 instructions per second. Timers always tick at 60 Hz.
- **Sound** plays a square-wave beep whenever a ROM sets the sound timer. Browsers unlock audio on your first click or key press.
- **Load a ROM** with the button, or drag and drop a `.ch8` / `.c8` / `.rom` / `.bin` file (up to 3584 bytes) anywhere on the screen. Custom ROMs live only in the current tab.
- **Deep links:** `#bounce`, `#paint` and `#sierpinski` select a cartridge directly.

Invalid opcodes and stack overflows halt the CPU cleanly, show the address and instruction (`Unknown opcode 0xFFFF at 0x0200`), and turn the primary button into **Restart**. Nothing freezes silently.

## Technical notes

- **Memory:** 4096 bytes, ROM loaded at `0x200`, 4×5 hex font at `0x50`.
- **Display:** 64×32 monochrome XOR sprites; sprites clip at the right and bottom edges; start coordinates wrap modulo the screen size.
- **Timers:** delay and sound timers tick at 60 Hz. While a ROM waits in `FX0A` (get key), timers keep running and the key is latched exactly once.
- **Shifts and logic:** `8XY6` / `8XYE` shift `VX` in place and set `VF` to the bit shifted out. `8XY1/2/3` leave `VF` cleared.
- **`FX55` / `FX65`** store/load through `VX` and advance `I` by `X + 1`.
- **Cycle pacing:** a fixed accumulator runs instructions at the selected Hz rate and discards excess backlog (max 0.1 s frame step) so a backgrounded tab never fast-forwards on return.
- **Rendering:** the 64×32 framebuffer is blitted to a 512×256 canvas with smoothing disabled; scanlines, vignette and a faint glass reflection are pure CSS on top. Pixels are warm bone (`#f0e2bd`) on dark glass (`#14120d`).

## Development

```bash
node --test                          # 29 core tests (Node 18+)
python tools/build_roms.py           # reassemble demo ROMs -> roms/*.ch8 + roms.js
python -m http.server 4180           # then open http://127.0.0.1:4180/
```

The UI is plain HTML/CSS/JS with no tooling:

```text
hex8/
├── index.html            # page shell
├── styles.css            # paper-and-ink layout, CRT bezel and glass
├── main.js               # canvas rendering, pacing loop, input, audio, rail UI
├── chip8.js              # CPU core (browser global + CommonJS export)
├── roms.js               # generated: demo ROMs as base64
├── roms/*.ch8            # assembled demo ROM binaries
├── tools/build_roms.py   # mini assembler + ROM builder
├── test/chip8.test.mjs   # node:test suite for the core
└── .github/workflows/ci.yml
```

`chip8.js` is UMD-style, so you can use the core anywhere:

```js
const Chip8 = require('./chip8.js');   // or window.Chip8 in a browser
const cpu = Chip8.createChip8();
Chip8.loadRom(cpu, new Uint8Array(fs.readFileSync('roms/bounce.ch8')));
Chip8.step(cpu);                       // executes one instruction
Chip8.tickTimers(cpu);                 // call at 60 Hz
Chip8.setKey(cpu, 5, true);            // press hex key 5
```

## Scope

hex8 targets classic CHIP-8. The 0NNN RCA `SYS` instruction is ignored (as on modern interpreters); SCHIP/Super-CHIP extensions (64×128 display, `00CN`/`00FB`/`FX30` etc.) are intentionally out of scope, and there are no save states or rewind. A ROM that relies on the undocumented 1802 quirks of a specific machine may behave differently here.

## License

MIT © [0xPwnd](https://github.com/0xpwnd69-py) — see [LICENSE](LICENSE).
