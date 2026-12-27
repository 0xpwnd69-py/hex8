/* hex8 — a tiny, dependency-free CHIP-8 CPU core. Works in browsers and Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Chip8 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SCREEN_WIDTH = 64;
  const SCREEN_HEIGHT = 32;
  const MEMORY_SIZE = 4096;
  const ROM_START = 0x200;
  const MAX_ROM_SIZE = MEMORY_SIZE - ROM_START;
  const FONT_START = 0x50;
  const STACK_SIZE = 16;
  const TRACE_LENGTH = 8;

  // Standard 4x5 hexadecimal font (0-F), 5 bytes per glyph.
  const FONTS = new Uint8Array([
    0xF0, 0x90, 0x90, 0x90, 0xF0, // 0
    0x20, 0x60, 0x20, 0x20, 0x70, // 1
    0xF0, 0x10, 0xF0, 0x80, 0xF0, // 2
    0xF0, 0x10, 0xF0, 0x10, 0xF0, // 3
    0x90, 0x90, 0xF0, 0x10, 0x10, // 4
    0xF0, 0x80, 0xF0, 0x10, 0xF0, // 5
    0xF0, 0x80, 0xF0, 0x90, 0xF0, // 6
    0xF0, 0x10, 0x20, 0x40, 0x40, // 7
    0xF0, 0x90, 0xF0, 0x90, 0xF0, // 8
    0xF0, 0x90, 0xF0, 0x10, 0xF0, // 9
    0xF0, 0x90, 0xF0, 0x90, 0x90, // A
    0xE0, 0x90, 0xE0, 0x90, 0xE0, // B
    0xF0, 0x80, 0x80, 0x80, 0xF0, // C
    0xE0, 0x90, 0x90, 0x90, 0xE0, // D
    0xF0, 0x80, 0xF0, 0x80, 0xF0, // E
    0xF0, 0x80, 0xF0, 0x80, 0x80  // F
  ]);

  function defaultRng() {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      return crypto.getRandomValues(new Uint8Array(1))[0];
    }
    return Math.floor(Math.random() * 256) & 0xFF;
  }

  function reset(cpu) {
    cpu.memory.fill(0);
    cpu.memory.set(FONTS, FONT_START);
    cpu.v.fill(0);
    cpu.stack.fill(0);
    cpu.display.fill(0);
    cpu.keys.fill(0);
    cpu.i = 0;
    cpu.pc = ROM_START;
    cpu.sp = 0;
    cpu.delayTimer = 0;
    cpu.soundTimer = 0;
    cpu.waitingForKey = false;
    cpu.waitRegister = 0;
    cpu.halted = false;
    cpu.error = null;
    cpu.steps = 0;
    cpu.lastPc = ROM_START;
    cpu.lastOpcode = 0;
    cpu.trace.length = 0;
    return cpu;
  }

  function createChip8(options) {
    const opts = options || {};
    const cpu = {
      memory: new Uint8Array(MEMORY_SIZE),
      v: new Uint8Array(16),
      i: 0,
      pc: ROM_START,
      sp: 0,
      stack: new Uint16Array(STACK_SIZE),
      delayTimer: 0,
      soundTimer: 0,
      display: new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT),
      keys: new Uint8Array(16),
      waitingForKey: false,
      waitRegister: 0,
      halted: false,
      error: null,
      steps: 0,
      lastPc: ROM_START,
      lastOpcode: 0,
      trace: [],
      rng: typeof opts.rng === 'function' ? opts.rng : defaultRng
    };
    reset(cpu);
    return cpu;
  }

  function toBytes(rom) {
    if (rom instanceof Uint8Array) return rom;
    if (rom instanceof ArrayBuffer) return new Uint8Array(rom);
    if (ArrayBuffer.isView(rom)) return new Uint8Array(rom.buffer, rom.byteOffset, rom.byteLength);
    if (Array.isArray(rom)) return Uint8Array.from(rom);
    throw new TypeError('ROM must be a Uint8Array, ArrayBuffer, typed array or array of bytes');
  }

  function loadRom(cpu, rom) {
    const bytes = toBytes(rom);
    if (bytes.length === 0) throw new RangeError('ROM is empty');
    if (bytes.length > MAX_ROM_SIZE) {
      throw new RangeError('ROM is too large (' + bytes.length + ' bytes, maximum ' + MAX_ROM_SIZE + ')');
    }
    reset(cpu);
    cpu.memory.set(bytes, ROM_START);
    return cpu;
  }

  function hex(value, digits) {
    return '0x' + (value & 0xFFFF).toString(16).toUpperCase().padStart(digits || 4, '0');
  }

  function describeOpcode(op) {
    op = op & 0xFFFF;
    const family = op >> 12;
    const x = (op & 0x0F00) >> 8;
    const y = (op & 0x00F0) >> 4;
    const n = op & 0x000F;
    const nn = op & 0x00FF;
    const nnn = op & 0x0FFF;
    switch (family) {
      case 0x0:
        if (op === 0x00E0) return 'CLS';
        if (op === 0x00EE) return 'RET';
        return 'SYS ' + hex(nnn, 3);
      case 0x1: return 'JP ' + hex(nnn, 3);
      case 0x2: return 'CALL ' + hex(nnn, 3);
      case 0x3: return 'SE V' + x.toString(16).toUpperCase() + ', ' + hex(nn, 2);
      case 0x4: return 'SNE V' + x.toString(16).toUpperCase() + ', ' + hex(nn, 2);
      case 0x5: return n === 0 ? 'SE V' + x.toString(16).toUpperCase() + ', V' + y.toString(16).toUpperCase() : '.DW ' + hex(op);
      case 0x6: return 'LD V' + x.toString(16).toUpperCase() + ', ' + hex(nn, 2);
      case 0x7: return 'ADD V' + x.toString(16).toUpperCase() + ', ' + hex(nn, 2);
      case 0x8: {
        const vx = 'V' + x.toString(16).toUpperCase();
        const vy = 'V' + y.toString(16).toUpperCase();
        switch (n) {
          case 0x0: return 'LD ' + vx + ', ' + vy;
          case 0x1: return 'OR ' + vx + ', ' + vy;
          case 0x2: return 'AND ' + vx + ', ' + vy;
          case 0x3: return 'XOR ' + vx + ', ' + vy;
          case 0x4: return 'ADD ' + vx + ', ' + vy;
          case 0x5: return 'SUB ' + vx + ', ' + vy;
          case 0x6: return 'SHR ' + vx + ', ' + vy;
          case 0x7: return 'SUBN ' + vx + ', ' + vy;
          case 0xE: return 'SHL ' + vx + ', ' + vy;
          default: return '.DW ' + hex(op);
        }
      }
      case 0x9: return n === 0 ? 'SNE V' + x.toString(16).toUpperCase() + ', V' + y.toString(16).toUpperCase() : '.DW ' + hex(op);
      case 0xA: return 'LD I, ' + hex(nnn, 3);
      case 0xB: return 'JP V0, ' + hex(nnn, 3);
      case 0xC: return 'RND V' + x.toString(16).toUpperCase() + ', ' + hex(nn, 2);
      case 0xD: return 'DRW V' + x.toString(16).toUpperCase() + ', V' + y.toString(16).toUpperCase() + ', ' + n;
      case 0xE:
        if (nn === 0x9E) return 'SKP V' + x.toString(16).toUpperCase();
        if (nn === 0xA1) return 'SKNP V' + x.toString(16).toUpperCase();
        return '.DW ' + hex(op);
      case 0xF: {
        const vx = 'V' + x.toString(16).toUpperCase();
        switch (nn) {
          case 0x07: return 'LD ' + vx + ', DT';
          case 0x0A: return 'LD ' + vx + ', K';
          case 0x15: return 'LD DT, ' + vx;
          case 0x18: return 'LD ST, ' + vx;
          case 0x1E: return 'ADD I, ' + vx;
          case 0x29: return 'LD F, ' + vx;
          case 0x33: return 'LD B, ' + vx;
          case 0x55: return 'LD [I], ' + vx;
          case 0x65: return 'LD ' + vx + ', [I]';
          default: return '.DW ' + hex(op);
        }
      }
      default: return '.DW ' + hex(op);
    }
  }

  function fail(cpu, message) {
    cpu.halted = true;
    cpu.error = message;
    return false;
  }

  function skip(cpu) {
    cpu.pc = (cpu.pc + 2) & 0xFFF;
  }

  function drawSprite(cpu, xReg, yReg, rows) {
    const startX = cpu.v[xReg] % SCREEN_WIDTH;
    const startY = cpu.v[yReg] % SCREEN_HEIGHT;
    cpu.v[0xF] = 0;
    for (let row = 0; row < rows; row++) {
      const py = startY + row;
      if (py >= SCREEN_HEIGHT) break;
      const byte = cpu.memory[(cpu.i + row) & 0xFFF];
      if (byte === 0) continue;
      for (let col = 0; col < 8; col++) {
        if ((byte & (0x80 >> col)) === 0) continue;
        const px = startX + col;
        if (px >= SCREEN_WIDTH) continue;
        const index = py * SCREEN_WIDTH + px;
        if (cpu.display[index]) cpu.v[0xF] = 1;
        cpu.display[index] ^= 1;
      }
    }
  }

  function execute(cpu, op, pc) {
    const family = op >> 12;
    const x = (op & 0x0F00) >> 8;
    const y = (op & 0x00F0) >> 4;
    const n = op & 0x000F;
    const nn = op & 0x00FF;
    const nnn = op & 0x0FFF;
    const v = cpu.v;

    switch (family) {
      case 0x0:
        if (op === 0x00E0) {
          cpu.display.fill(0);
        } else if (op === 0x00EE) {
          if (cpu.sp === 0) return fail(cpu, 'Stack underflow at ' + hex(pc));
          cpu.sp -= 1;
          cpu.pc = cpu.stack[cpu.sp] & 0xFFF;
        }
        // 0NNN (SYS) is ignored by modern interpreters.
        return true;
      case 0x1:
        cpu.pc = nnn;
        return true;
      case 0x2:
        if (cpu.sp >= STACK_SIZE) return fail(cpu, 'Stack overflow at ' + hex(pc));
        cpu.stack[cpu.sp] = cpu.pc;
        cpu.sp += 1;
        cpu.pc = nnn;
        return true;
      case 0x3:
        if (v[x] === nn) skip(cpu);
        return true;
      case 0x4:
        if (v[x] !== nn) skip(cpu);
        return true;
      case 0x5:
        if (n !== 0) return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
        if (v[x] === v[y]) skip(cpu);
        return true;
      case 0x6:
        v[x] = nn;
        return true;
      case 0x7:
        v[x] = (v[x] + nn) & 0xFF;
        return true;
      case 0x8: {
        switch (n) {
          case 0x0:
            v[x] = v[y];
            return true;
          case 0x1: {
            const result = v[x] | v[y];
            if (x !== 0xF) v[0xF] = 0;
            v[x] = result & 0xFF;
            return true;
          }
          case 0x2: {
            const result = v[x] & v[y];
            if (x !== 0xF) v[0xF] = 0;
            v[x] = result & 0xFF;
            return true;
          }
          case 0x3: {
            const result = v[x] ^ v[y];
            if (x !== 0xF) v[0xF] = 0;
            v[x] = result & 0xFF;
            return true;
          }
          case 0x4: {
            const sum = v[x] + v[y];
            v[x] = sum & 0xFF;
            v[0xF] = sum > 0xFF ? 1 : 0;
            return true;
          }
          case 0x5: {
            const borrow = v[x] >= v[y] ? 1 : 0;
            v[x] = (v[x] - v[y]) & 0xFF;
            v[0xF] = borrow;
            return true;
          }
          case 0x6: {
            const bit = v[x] & 0x1;
            v[x] = v[x] >> 1;
            v[0xF] = bit;
            return true;
          }
          case 0x7: {
            const borrow = v[y] >= v[x] ? 1 : 0;
            v[x] = (v[y] - v[x]) & 0xFF;
            v[0xF] = borrow;
            return true;
          }
          case 0xE: {
            const bit = (v[x] & 0x80) ? 1 : 0;
            v[x] = (v[x] << 1) & 0xFF;
            v[0xF] = bit;
            return true;
          }
          default:
            return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
        }
      }
      case 0x9:
        if (n !== 0) return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
        if (v[x] !== v[y]) skip(cpu);
        return true;
      case 0xA:
        cpu.i = nnn;
        return true;
      case 0xB:
        cpu.pc = (nnn + v[0]) & 0xFFF;
        return true;
      case 0xC:
        v[x] = (cpu.rng() & nn) & 0xFF;
        return true;
      case 0xD:
        drawSprite(cpu, x, y, n);
        return true;
      case 0xE:
        if (nn === 0x9E) {
          if (cpu.keys[v[x] & 0xF]) skip(cpu);
          return true;
        }
        if (nn === 0xA1) {
          if (!cpu.keys[v[x] & 0xF]) skip(cpu);
          return true;
        }
        return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
      case 0xF:
        switch (nn) {
          case 0x07:
            v[x] = cpu.delayTimer;
            return true;
          case 0x0A: {
            for (let key = 0; key < 16; key++) {
              if (cpu.keys[key]) {
                v[x] = key;
                return true;
              }
            }
            cpu.waitingForKey = true;
            cpu.waitRegister = x;
            cpu.pc = pc; // rewind; setKey() completes FX0A and advances past it
            return true;
          }
          case 0x15:
            cpu.delayTimer = v[x];
            return true;
          case 0x18:
            cpu.soundTimer = v[x];
            return true;
          case 0x1E:
            cpu.i = (cpu.i + v[x]) & 0xFFF;
            return true;
          case 0x29:
            cpu.i = (FONT_START + (v[x] & 0xF) * 5) & 0xFFF;
            return true;
          case 0x33:
            cpu.memory[cpu.i & 0xFFF] = Math.floor(v[x] / 100) % 10;
            cpu.memory[(cpu.i + 1) & 0xFFF] = Math.floor(v[x] / 10) % 10;
            cpu.memory[(cpu.i + 2) & 0xFFF] = v[x] % 10;
            return true;
          case 0x55:
            for (let k = 0; k <= x; k++) cpu.memory[(cpu.i + k) & 0xFFF] = v[k];
            cpu.i = (cpu.i + x + 1) & 0xFFF;
            return true;
          case 0x65:
            for (let k = 0; k <= x; k++) v[k] = cpu.memory[(cpu.i + k) & 0xFFF];
            cpu.i = (cpu.i + x + 1) & 0xFFF;
            return true;
          default:
            return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
        }
      default:
        return fail(cpu, 'Unknown opcode ' + hex(op) + ' at ' + hex(pc));
    }
  }

  function step(cpu) {
    if (cpu.halted || cpu.waitingForKey) return false;
    const pc = cpu.pc;
    const op = ((cpu.memory[pc] << 8) | cpu.memory[(pc + 1) & 0xFFF]) & 0xFFFF;
    cpu.lastPc = pc;
    cpu.lastOpcode = op;
    cpu.trace.push({ pc: pc, opcode: op, text: describeOpcode(op) });
    if (cpu.trace.length > TRACE_LENGTH) cpu.trace.shift();
    cpu.pc = (pc + 2) & 0xFFF;
    execute(cpu, op, pc);
    cpu.steps += 1;
    return true;
  }

  function tickTimers(cpu) {
    if (cpu.delayTimer > 0) cpu.delayTimer -= 1;
    if (cpu.soundTimer > 0) cpu.soundTimer -= 1;
  }

  function setKey(cpu, key, down) {
    if (key < 0 || key > 15) return;
    if (down) {
      cpu.keys[key] = 1;
      if (cpu.waitingForKey) {
        cpu.v[cpu.waitRegister] = key;
        cpu.waitingForKey = false;
        cpu.pc = (cpu.pc + 2) & 0xFFF;
      }
    } else {
      cpu.keys[key] = 0;
    }
  }

  function releaseAllKeys(cpu) {
    cpu.keys.fill(0);
  }

  return {
    SCREEN_WIDTH: SCREEN_WIDTH,
    SCREEN_HEIGHT: SCREEN_HEIGHT,
    MEMORY_SIZE: MEMORY_SIZE,
    ROM_START: ROM_START,
    MAX_ROM_SIZE: MAX_ROM_SIZE,
    FONT_START: FONT_START,
    TRACE_LENGTH: TRACE_LENGTH,
    createChip8: createChip8,
    reset: reset,
    loadRom: loadRom,
    step: step,
    tickTimers: tickTimers,
    setKey: setKey,
    releaseAllKeys: releaseAllKeys,
    describeOpcode: describeOpcode
  };
});
