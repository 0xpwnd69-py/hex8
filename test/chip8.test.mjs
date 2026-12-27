import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Chip8 = require('../chip8.js');

function rom(...words) {
  const bytes = new Uint8Array(words.length * 2);
  words.forEach((word, index) => {
    bytes[index * 2] = (word >> 8) & 0xff;
    bytes[index * 2 + 1] = word & 0xff;
  });
  return bytes;
}

function boot(...words) {
  return bootOptions({}, ...words);
}

function bootOptions(options, ...words) {
  const cpu = Chip8.createChip8(options);
  Chip8.loadRom(cpu, rom(...words));
  return cpu;
}

function run(cpu, count) {
  for (let i = 0; i < count; i++) Chip8.step(cpu);
  return cpu;
}

function litCount(cpu) {
  let count = 0;
  for (const pixel of cpu.display) count += pixel;
  return count;
}

test('constants and font data are initialized', () => {
  const cpu = Chip8.createChip8();
  assert.equal(Chip8.SCREEN_WIDTH, 64);
  assert.equal(Chip8.SCREEN_HEIGHT, 32);
  assert.equal(Chip8.MAX_ROM_SIZE, 3584);
  assert.equal(cpu.pc, 0x200);
  assert.equal(cpu.memory[0x50], 0xf0);
  assert.deepEqual(Array.from(cpu.memory.subarray(0x50 + 15 * 5, 0x50 + 16 * 5)), [0xf0, 0x80, 0xf0, 0x80, 0x80]);
  assert.equal(cpu.display.length, 64 * 32);
});

test('loadRom validates input and resets state', () => {
  const cpu = Chip8.createChip8();
  assert.throws(() => Chip8.loadRom(cpu, new Uint8Array(0)), /empty/);
  assert.throws(() => Chip8.loadRom(cpu, new Uint8Array(Chip8.MAX_ROM_SIZE + 1)), /too large/);
  cpu.v[3] = 99;
  cpu.pc = 0x400;
  Chip8.loadRom(cpu, rom(0x6001, 0x7002));
  assert.equal(cpu.v[3], 0);
  assert.equal(cpu.pc, 0x200);
  assert.equal(cpu.memory[0x200], 0x60);
  assert.equal(cpu.memory[0x203], 0x02);
  Chip8.loadRom(cpu, Uint8Array.from([0x60, 0x05]).buffer);
  assert.equal(cpu.memory[0x200], 0x60);
});

test('LD and ADD immediate wrap around 8 bits', () => {
  const cpu = boot(0x6005, 0x7003, 0x60ff, 0x7002);
  run(cpu, 2);
  assert.equal(cpu.v[0], 8);
  assert.equal(cpu.v[0xf], 0);
  run(cpu, 2);
  assert.equal(cpu.v[0], 1);
});

test('JP, CALL and RET manage the stack', () => {
  // 0x200: JP 0x204 | 0x202: 0000 | 0x204: CALL 0x208 | 0x206: JP 0x206 | 0x208: LD V1,7 | 0x20A: RET
  const cpu = boot(0x1204, 0x0000, 0x2208, 0x1206, 0x6107, 0x00ee);
  Chip8.step(cpu);
  assert.equal(cpu.pc, 0x204);
  Chip8.step(cpu);
  assert.equal(cpu.pc, 0x208);
  assert.equal(cpu.sp, 1);
  assert.equal(cpu.stack[0], 0x206);
  Chip8.step(cpu);
  assert.equal(cpu.v[1], 7);
  assert.equal(cpu.pc, 0x20a);
  Chip8.step(cpu);
  assert.equal(cpu.pc, 0x206);
  assert.equal(cpu.sp, 0);
  run(cpu, 3);
  assert.equal(cpu.pc, 0x206);
});

test('skips with 3XNN, 4XNN, 5XY0 and 9XY0', () => {
  const skipped = boot(0x6005, 0x6105, 0x3005, 0x6201, 0x6302);
  run(skipped, 5);
  assert.equal(skipped.v[2], 0);
  assert.equal(skipped.v[3], 2);

  const notSkipped = boot(0x6005, 0x6105, 0x4005, 0x6201, 0x6302);
  run(notSkipped, 5);
  assert.equal(notSkipped.v[2], 1);
  assert.equal(notSkipped.v[3], 2);

  const equalRegs = boot(0x6005, 0x6105, 0x5010, 0x6201, 0x6302);
  run(equalRegs, 5);
  assert.equal(equalRegs.v[2], 0);
  assert.equal(equalRegs.v[3], 2);

  const notEqualRegs = boot(0x6005, 0x6105, 0x9010, 0x6201, 0x6302);
  run(notEqualRegs, 5);
  assert.equal(notEqualRegs.v[2], 1);
  assert.equal(notEqualRegs.v[3], 2);
});

test('8XY0 copies registers', () => {
  const cpu = boot(0x6042, 0x8100);
  run(cpu, 2);
  assert.equal(cpu.v[1], 0x42);
});

test('8XY4 ADD sets carry flag', () => {
  const carry = boot(0x61f0, 0x6220, 0x8124);
  run(carry, 3);
  assert.equal(carry.v[1], 0x10);
  assert.equal(carry.v[0xf], 1);

  const noCarry = boot(0x6101, 0x6202, 0x8124);
  run(noCarry, 3);
  assert.equal(noCarry.v[1], 3);
  assert.equal(noCarry.v[0xf], 0);
});

test('8XY5 SUB and 8XY7 SUBN set borrow flag as NOT borrow', () => {
  const subOk = boot(0x6105, 0x6203, 0x8125);
  run(subOk, 3);
  assert.equal(subOk.v[1], 2);
  assert.equal(subOk.v[0xf], 1);

  const subBorrow = boot(0x6103, 0x6205, 0x8125);
  run(subBorrow, 3);
  assert.equal(subBorrow.v[1], 0xfe);
  assert.equal(subBorrow.v[0xf], 0);

  const subn = boot(0x6103, 0x6205, 0x8127);
  run(subn, 3);
  assert.equal(subn.v[1], 2);
  assert.equal(subn.v[0xf], 1);
});

test('8XY6 SHR and 8XYE SHL shift in place and set flag to shifted-out bit', () => {
  const shr = boot(0x6103, 0x6200, 0x8126);
  run(shr, 3);
  assert.equal(shr.v[1], 1);
  assert.equal(shr.v[0xf], 1);

  const shrZero = boot(0x6102, 0x6200, 0x8126);
  run(shrZero, 3);
  assert.equal(shrZero.v[1], 1);
  assert.equal(shrZero.v[0xf], 0);

  const shl = boot(0x6181, 0x6200, 0x812e);
  run(shl, 3);
  assert.equal(shl.v[1], 0x02);
  assert.equal(shl.v[0xf], 1);

  const shlZero = boot(0x6140, 0x6200, 0x812e);
  run(shlZero, 3);
  assert.equal(shlZero.v[1], 0x80);
  assert.equal(shlZero.v[0xf], 0);
});

test('8XY1, 8XY2 and 8XY3 bitwise ops clear VF', () => {
  const or = boot(0x6105, 0x6203, 0x6f01, 0x8121, 0x6301);
  run(or, 4);
  assert.equal(or.v[1], 0x07);
  assert.equal(or.v[0xf], 0);

  const and = boot(0x6107, 0x6203, 0x6f01, 0x8122, 0x6301);
  run(and, 4);
  assert.equal(and.v[1], 0x03);
  assert.equal(and.v[0xf], 0);

  const xor = boot(0x6107, 0x6203, 0x6f01, 0x8123, 0x6301);
  run(xor, 4);
  assert.equal(xor.v[1], 0x04);
  assert.equal(xor.v[0xf], 0);
});

test('ANNN, FX55 and FX65 store and load memory and advance I', () => {
  const cpu = boot(0x6011, 0x6122, 0x6233, 0xa300, 0xf255, 0xa300, 0x6000, 0x6100, 0x6200, 0xf265);
  run(cpu, 5);
  assert.equal(cpu.memory[0x300], 0x11);
  assert.equal(cpu.memory[0x301], 0x22);
  assert.equal(cpu.memory[0x302], 0x33);
  assert.equal(cpu.i, 0x303);
  run(cpu, 4);
  assert.equal(cpu.v[0], 0);
  assert.equal(cpu.v[1], 0);
  assert.equal(cpu.v[2], 0);
  assert.equal(cpu.i, 0x300);
  Chip8.step(cpu);
  assert.equal(cpu.v[0], 0x11);
  assert.equal(cpu.v[1], 0x22);
  assert.equal(cpu.v[2], 0x33);
  assert.equal(cpu.i, 0x303);
});

test('FX33 stores binary-coded decimal', () => {
  const cpu = boot(0x60ea, 0xa300, 0xf033); // V0 = 234
  run(cpu, 3);
  assert.deepEqual(Array.from(cpu.memory.subarray(0x300, 0x303)), [2, 3, 4]);
});

test('FX29 points I at the hex font sprite', () => {
  const cpu = boot(0x630a, 0xf329, 0x6400, 0xf429);
  run(cpu, 2);
  assert.equal(cpu.i, Chip8.FONT_START + 10 * 5);
  run(cpu, 2);
  assert.equal(cpu.i, Chip8.FONT_START);
});

test('CXNN masks random byte', () => {
  const cpu = bootOptions({ rng: () => 0xab }, 0xc40f);
  Chip8.step(cpu);
  assert.equal(cpu.v[4], 0x0b);
  assert.equal(typeof Chip8.createChip8().rng(), 'number');
});

test('DXYN draws, collides and erases with XOR', () => {
  const cpu = boot(0x6000, 0x6100, 0xa400, 0xd012, 0xd012);
  cpu.memory.set([0xff, 0x81], 0x400);
  Chip8.step(cpu); // V0 = 0
  Chip8.step(cpu); // V1 = 0
  Chip8.step(cpu); // I = 0x400
  Chip8.step(cpu); // draw
  assert.equal(litCount(cpu), 10);
  assert.equal(cpu.v[0xf], 0);
  assert.equal(cpu.display[0], 1);
  assert.equal(cpu.display[7], 1);
  assert.equal(cpu.display[64], 1);
  assert.equal(cpu.display[71], 1);
  assert.equal(cpu.display[65], 0);
  assert.equal(cpu.display[70], 0);
  Chip8.step(cpu); // draw again: XOR erase + collision
  assert.equal(litCount(cpu), 0);
  assert.equal(cpu.v[0xf], 1);
});

test('DXYN clips sprites at the right and bottom edges instead of wrapping', () => {
  const cpu = boot(0x603e, 0x611f, 0xa400, 0xd012); // x=62, y=31
  cpu.memory.set([0xff, 0xff], 0x400);
  run(cpu, 4);
  assert.equal(litCount(cpu), 2); // only the top-left 2 pixels fit
  assert.equal(cpu.display[31 * 64 + 62], 1);
  assert.equal(cpu.display[31 * 64 + 63], 1);
  assert.equal(cpu.display[0], 0);
  assert.equal(cpu.display[62], 0);
});

test('DXYN wraps starting coordinates modulo screen size', () => {
  const cpu = boot(0x6042, 0x6122, 0xa400, 0xd011); // 66 % 64 = 2, 34 % 32 = 2
  cpu.memory.set([0x80], 0x400);
  run(cpu, 4);
  assert.equal(cpu.display[2 * 64 + 2], 1);
  assert.equal(litCount(cpu), 1);
});

test('00E0 clears the display', () => {
  const cpu = boot(0x6000, 0x6100, 0xa400, 0xd011, 0x00e0);
  cpu.memory.set([0xff], 0x400);
  run(cpu, 4);
  assert.equal(litCount(cpu), 8);
  Chip8.step(cpu);
  assert.equal(litCount(cpu), 0);
});

test('EX9E SKP skips when the key is pressed', () => {
  const idle = boot(0x6005, 0xe09e, 0x6101, 0x6202);
  run(idle, 4);
  assert.equal(idle.v[1], 1);
  assert.equal(idle.v[2], 2);

  const pressed = boot(0x6015, 0xe09e, 0x6101, 0x6202); // low nibble selects key 5
  Chip8.setKey(pressed, 5, true);
  run(pressed, 4);
  assert.equal(pressed.v[1], 0);
  assert.equal(pressed.v[2], 2);
});

test('EXA1 SKNP skips when the key is not pressed', () => {
  const idle = boot(0x6005, 0xe0a1, 0x6101, 0x6202);
  run(idle, 4);
  assert.equal(idle.v[1], 0);
  assert.equal(idle.v[2], 2);

  const pressed = boot(0x6005, 0xe0a1, 0x6101, 0x6202);
  Chip8.setKey(pressed, 5, true);
  run(pressed, 4);
  assert.equal(pressed.v[1], 1);
  assert.equal(pressed.v[2], 2);
});

test('FX0A blocks until a key is pressed and resumes at the next instruction', () => {
  const cpu = boot(0xf30a, 0x6401, 0x1204); // LD V3,K ; LD V4,1 ; JP 0x204
  assert.equal(Chip8.step(cpu), true);
  assert.equal(cpu.waitingForKey, true);
  assert.equal(cpu.pc, 0x200);
  assert.equal(Chip8.step(cpu), false);
  assert.equal(Chip8.step(cpu), false);
  assert.equal(cpu.v[3], 0);
  Chip8.setKey(cpu, 7, true);
  assert.equal(cpu.waitingForKey, false);
  assert.equal(cpu.v[3], 7);
  assert.equal(cpu.pc, 0x202);
  Chip8.step(cpu);
  assert.equal(cpu.v[4], 1);
  assert.equal(cpu.pc, 0x204);
  Chip8.setKey(cpu, 7, false);
  assert.equal(cpu.keys[7], 0);
});

test('FX0A consumes a key that is already held', () => {
  const cpu = boot(0xf30a, 0x6401);
  Chip8.setKey(cpu, 0x0a, true);
  Chip8.step(cpu);
  assert.equal(cpu.waitingForKey, false);
  assert.equal(cpu.v[3], 0x0a);
  Chip8.step(cpu);
  assert.equal(cpu.v[4], 1);
});

test('timers are set, read and decremented at 60 Hz', () => {
  const cpu = boot(0x6003, 0xf015, 0xf018, 0xf107, 0xf107);
  run(cpu, 4);
  assert.equal(cpu.delayTimer, 3);
  assert.equal(cpu.v[1], 3);
  assert.equal(cpu.soundTimer, 3);
  Chip8.tickTimers(cpu);
  assert.equal(cpu.delayTimer, 2);
  Chip8.step(cpu); // second FX07 reads the decremented timer
  assert.equal(cpu.v[1], 2);
  Chip8.tickTimers(cpu);
  Chip8.tickTimers(cpu);
  Chip8.tickTimers(cpu);
  assert.equal(cpu.delayTimer, 0);
  assert.equal(cpu.soundTimer, 0);
});

test('BNNN jumps to NNN plus V0', () => {
  const cpu = boot(0x6004, 0xb200);
  run(cpu, 2);
  assert.equal(cpu.pc, 0x204);
});

test('FX1E adds VX to I', () => {
  const cpu = boot(0xa200, 0x6130, 0xf11e);
  run(cpu, 3);
  assert.equal(cpu.i, 0x230);
});

test('unknown opcodes halt with a descriptive error', () => {
  const cpu = boot(0xffff);
  assert.equal(Chip8.step(cpu), true);
  assert.equal(cpu.halted, true);
  assert.match(cpu.error, /Unknown opcode 0xFFFF at 0x0200/);
  assert.equal(Chip8.step(cpu), false);
});

test('stack overflow and underflow halt cleanly', () => {
  const overflow = boot(0x2200); // CALL 0x200 recursively
  for (let i = 0; i < 17; i++) Chip8.step(overflow);
  assert.equal(overflow.halted, true);
  assert.match(overflow.error, /Stack overflow/);

  const underflow = boot(0x00ee);
  Chip8.step(underflow);
  assert.equal(underflow.halted, true);
  assert.match(underflow.error, /Stack underflow/);
});

test('trace keeps the last instructions', () => {
  const cpu = boot(0x6001, 0x6102, 0x1206, 0x7001, 0x7002);
  Chip8.step(cpu);
  Chip8.step(cpu);
  Chip8.step(cpu);
  Chip8.step(cpu);
  Chip8.step(cpu);
  assert.equal(cpu.trace.length, 5);
  assert.deepEqual(cpu.trace[0], { pc: 0x200, opcode: 0x6001, text: 'LD V0, 0x01' });
  assert.deepEqual(cpu.trace[4], { pc: 0x208, opcode: 0x7002, text: 'ADD V0, 0x02' });
  assert.equal(cpu.v[0], 4);
  const looper = boot(0x1200);
  for (let i = 0; i < 20; i++) Chip8.step(looper);
  assert.equal(looper.trace.length, Chip8.TRACE_LENGTH);
  assert.deepEqual(looper.trace[0], looper.trace[7]);
  assert.equal(looper.trace[7].text, 'JP 0x200');
  assert.equal(looper.trace[7].pc, 0x200);
});

test('describeOpcode covers the instruction set', () => {
  const cases = [
    [0x00e0, 'CLS'],
    [0x00ee, 'RET'],
    [0x0123, 'SYS 0x123'],
    [0x1200, 'JP 0x200'],
    [0x2a00, 'CALL 0xA00'],
    [0x3005, 'SE V0, 0x05'],
    [0x4ab1, 'SNE VA, 0xB1'],
    [0x5010, 'SE V0, V1'],
    [0x6f0a, 'LD VF, 0x0A'],
    [0x7001, 'ADD V0, 0x01'],
    [0x8120, 'LD V1, V2'],
    [0x8121, 'OR V1, V2'],
    [0x8122, 'AND V1, V2'],
    [0x8123, 'XOR V1, V2'],
    [0x8124, 'ADD V1, V2'],
    [0x8125, 'SUB V1, V2'],
    [0x8126, 'SHR V1, V2'],
    [0x8127, 'SUBN V1, V2'],
    [0x812e, 'SHL V1, V2'],
    [0x9010, 'SNE V0, V1'],
    [0xa300, 'LD I, 0x300'],
    [0xb204, 'JP V0, 0x204'],
    [0xc30f, 'RND V3, 0x0F'],
    [0xd125, 'DRW V1, V2, 5'],
    [0xe59e, 'SKP V5'],
    [0xe5a1, 'SKNP V5'],
    [0xf307, 'LD V3, DT'],
    [0xf30a, 'LD V3, K'],
    [0xf315, 'LD DT, V3'],
    [0xf318, 'LD ST, V3'],
    [0xf31e, 'ADD I, V3'],
    [0xf329, 'LD F, V3'],
    [0xf333, 'LD B, V3'],
    [0xf355, 'LD [I], V3'],
    [0xf365, 'LD V3, [I]'],
    [0xffff, '.DW 0xFFFF'],
    [0x8128, '.DW 0x8128']
  ];
  for (const [op, expected] of cases) {
    assert.equal(Chip8.describeOpcode(op), expected, 'opcode ' + op.toString(16));
  }
});
