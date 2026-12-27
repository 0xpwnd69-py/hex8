/* hex8 front-end: wires the CHIP-8 core to the CRT canvas, keypad, audio and debug rail. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const W = 64;
  const H = 32;
  const PIXEL = [126, 255, 214, 255];
  const BUILTINS = Array.isArray(window.HEX8_ROMS) ? window.HEX8_ROMS : [];

  // Physical keyboard layout -> CHIP-8 hex keypad:
  //   1 2 3 4      1 2 3 C
  //   Q W E R  ->  4 5 6 D
  //   A S D F      7 8 9 E
  //   Z X C V      A 0 B F
  const KEYMAP = {
    Digit1: 0x1, Digit2: 0x2, Digit3: 0x3, Digit4: 0xc,
    KeyQ: 0x4, KeyW: 0x5, KeyE: 0x6, KeyR: 0xd,
    KeyA: 0x7, KeyS: 0x8, KeyD: 0x9, KeyF: 0xe,
    KeyZ: 0xa, KeyX: 0x0, KeyC: 0xb, KeyV: 0xf,
    ArrowUp: 0x2, ArrowDown: 0x8, ArrowLeft: 0x4, ArrowRight: 0x6
  };
  const KEY_ORDER = [1, 2, 3, 0xc, 4, 5, 6, 0xd, 7, 8, 9, 0xe, 0xa, 0, 0xb, 0xf];
  const KEY_LABELS = ['1', '2', '3', 'C', '4', '5', '6', 'D', '7', '8', '9', 'E', 'A', '0', 'B', 'F'];
  const KEY_SUBS = ['1', '2', '3', '4', 'Q', 'W', 'E', 'R', 'A', 'S', 'D', 'F', 'Z', 'X', 'C', 'V'];
  const REG_NAMES = ['V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'V9', 'VA', 'VB', 'VC', 'VD', 'VE', 'VF'];
  const SPEEDS = { 250: '0.25 kHz', 600: '600 Hz', 1200: '1.2 kHz', 2500: '2.5 kHz' };

  let cpu = Chip8.createChip8();
  const state = {
    roms: new Map(),
    current: null,
    running: true,
    ips: 600,
    muted: false,
    customCount: 0,
    dragging: false
  };

  // --- DOM handles ------------------------------------------------------
  const screen = $('screen');
  const screenWrap = $('screenWrap');
  const ctx = screen.getContext('2d');
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const offCtx = off.getContext('2d');
  const frameImage = offCtx.createImageData(W, H);
  const keypadButtons = new Array(16);
  const regCells = [];
  const wideCells = {};

  let lastTime = 0;
  let cyclesAcc = 0;
  let timerAcc = 0;
  let lastRailUpdate = 0;
  let toastTimer = 0;

  // --- Audio ------------------------------------------------------------
  let audioCtx = null;
  let audioGain = null;

  function ensureAudio() {
    if (audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audioCtx = new AC();
      const osc = audioCtx.createOscillator();
      audioGain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.value = 330;
      audioGain.gain.value = 0;
      osc.connect(audioGain).connect(audioCtx.destination);
      osc.start();
    } catch (err) {
      audioCtx = null;
      audioGain = null;
    }
  }

  function updateAudio(shouldBeep) {
    const on = shouldBeep && !state.muted;
    if (on && !audioCtx) ensureAudio();
    if (!audioCtx || !audioGain) return;
    if (on && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(function () {});
    }
    audioGain.gain.setTargetAtTime(on ? 0.035 : 0, audioCtx.currentTime, 0.008);
  }

  // --- Helpers ----------------------------------------------------------
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesOf(entry) {
    if (!entry.data) entry.data = b64ToBytes(entry.base64);
    return entry.data;
  }

  function hex2(value) {
    return (value & 0xff).toString(16).toUpperCase().padStart(2, '0');
  }

  function hex4(value) {
    return (value & 0xffff).toString(16).toUpperCase().padStart(4, '0');
  }

  // SVG elements have no `hidden` IDL property, so always toggle the attribute.
  function setHidden(el, hidden) {
    if (!el) return;
    if (hidden) el.setAttribute('hidden', '');
    else el.removeAttribute('hidden');
  }

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.classList.remove('show');
    }, 2600);
  }

  function hexKeyLabel(key) {
    return KEY_LABELS[key];
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  // --- Rendering --------------------------------------------------------
  function renderDisplay() {
    const data = frameImage.data;
    for (let i = 0; i < W * H; i++) {
      const o = i * 4;
      if (cpu.display[i]) {
        data[o] = PIXEL[0];
        data[o + 1] = PIXEL[1];
        data[o + 2] = PIXEL[2];
        data[o + 3] = PIXEL[3];
      } else {
        data[o + 3] = 0;
      }
    }
    offCtx.putImageData(frameImage, 0, 0);
    ctx.clearRect(0, 0, screen.width, screen.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, screen.width, screen.height);
  }

  // --- Rail UI ----------------------------------------------------------
  function buildStaticUi() {
    const kp = $('keypad');
    KEY_ORDER.forEach(function (key, i) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kp';
      btn.dataset.key = String(key);
      btn.setAttribute('aria-label', 'Keypad key ' + KEY_LABELS[i] + ' (keyboard ' + KEY_SUBS[i] + ')');
      btn.innerHTML = '<span>' + KEY_LABELS[i] + '</span><span class="kp-sub" aria-hidden="true">' + KEY_SUBS[i] + '</span>';
      keypadButtons[key] = btn;

      btn.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        ensureAudio();
        try { btn.setPointerCapture(ev.pointerId); } catch (err) { /* not fatal */ }
        pressKey(key, true);
      });
      const release = function (ev) {
        if (ev) ev.preventDefault();
        pressKey(key, false);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', function () { pressKey(key, false); });
      btn.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
      btn.addEventListener('keydown', function (ev) {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          ensureAudio();
          pressKey(key, true);
        }
      });
      btn.addEventListener('keyup', function (ev) {
        if (ev.key === ' ' || ev.key === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          pressKey(key, false);
        }
      });
      kp.appendChild(btn);
    });

    const regsEl = $('regs');
    REG_NAMES.forEach(function (name, index) {
      const cell = document.createElement('div');
      cell.className = 'reg';
      cell.innerHTML = '<span>' + name + '</span><b>00</b>';
      regsEl.appendChild(cell);
      regCells[index] = cell.querySelector('b');
    });

    const wideEl = $('regsWide');
    ['I', 'PC', 'SP', 'DT', 'ST'].forEach(function (name) {
      const cell = document.createElement('div');
      cell.className = 'reg';
      cell.innerHTML = '<span>' + name + '</span><b>000</b>';
      wideEl.appendChild(cell);
      wideCells[name] = cell.querySelector('b');
    });
  }

  function renderCartridges() {
    const list = $('cartridges');
    list.innerHTML = '';
    let index = 0;
    state.roms.forEach(function (entry) {
      index += 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cart' + (entry.id === state.current ? ' is-active' : '');
      btn.dataset.id = entry.id;
      btn.setAttribute('aria-pressed', entry.id === state.current ? 'true' : 'false');
      const kind = entry.kind || 'Custom ROM';
      btn.innerHTML =
        '<span class="cart-num">' + String(index).padStart(2, '0') + '</span>' +
        '<span class="cart-body"><strong>' + escapeHtml(entry.name) + '</strong><small>' + escapeHtml(kind) + ' &middot; ' + entry.bytes + ' B</small></span>' +
        '<svg class="cart-play" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
      btn.addEventListener('click', function () {
        if (state.current !== entry.id) startRom(entry.id);
        else {
          // Clicking the current cartridge restarts it, like re-seating the cart.
          restartCurrent();
        }
      });
      list.appendChild(btn);
    });
    $('cartCount').textContent = String(state.roms.size);
  }

  function renderRomInfo() {
    const entry = state.roms.get(state.current);
    if (!entry) return;
    $('romTitle').textContent = entry.name;
    $('romMeta').textContent = entry.bytes + ' bytes';
    $('romTagline').textContent = entry.tagline || '';
    $('romKeys').textContent = entry.keys || '';
    $('osdRom').textContent = entry.name;
    document.title = entry.name + ' \u2014 hex8 CHIP-8 emulator';
  }

  function syncStateUi() {
    const pauseBtn = $('btnPause');
    const pauseLabel = $('pauseLabel');
    const icoPause = pauseBtn.querySelector('.ico-pause');
    const icoPlay = pauseBtn.querySelector('.ico-play');
    const osd = $('osdCenter');
    const osdTitle = $('osdTitle');
    const osdNote = $('osdNote');
    const stateEl = $('cpuState');
    const stateText = $('cpuStateText');

    if (cpu.halted) {
      pauseLabel.textContent = 'Restart';
      setHidden(icoPause, true);
      setHidden(icoPlay, false);
      pauseBtn.setAttribute('aria-label', 'Restart cartridge');
    } else if (state.running) {
      pauseLabel.textContent = 'Pause';
      setHidden(icoPause, false);
      setHidden(icoPlay, true);
      pauseBtn.setAttribute('aria-label', 'Pause emulation');
    } else {
      pauseLabel.textContent = 'Resume';
      setHidden(icoPause, true);
      setHidden(icoPlay, false);
      pauseBtn.setAttribute('aria-label', 'Resume emulation');
    }

    stateEl.classList.remove('running', 'paused', 'waiting', 'halted');
    osd.classList.remove('is-error');

    if (cpu.halted) {
      stateEl.classList.add('halted');
      stateText.textContent = 'HALTED';
      setHidden(osd, false);
      osdTitle.textContent = 'CPU HALTED';
      osdNote.textContent = cpu.error || 'Unknown error';
      osd.classList.add('is-error');
    } else if (!state.running) {
      stateEl.classList.add('paused');
      stateText.textContent = 'PAUSED';
      setHidden(osd, false);
      osdTitle.textContent = 'PAUSED';
      osdNote.textContent = 'Press Space or Resume to continue';
    } else if (cpu.waitingForKey) {
      stateEl.classList.add('waiting');
      stateText.textContent = 'WAITING FOR KEY';
      setHidden(osd, true);
    } else {
      stateEl.classList.add('running');
      stateText.textContent = 'RUNNING';
      setHidden(osd, true);
    }
  }

  function updateRail() {
    for (let i = 0; i < 16; i++) {
      regCells[i].textContent = hex2(cpu.v[i]);
    }
    wideCells.I.textContent = '0x' + hexState(cpu.i, 3);
    wideCells.PC.textContent = '0x' + hex4(cpu.pc);
    wideCells.SP.textContent = String(cpu.sp).padStart(2, '0');
    wideCells.DT.textContent = hex2(cpu.delayTimer);
    wideCells.ST.textContent = hex2(cpu.soundTimer);
    wideCells.SP.parentElement.classList.toggle('is-hot', cpu.sp > 0);
    wideCells.ST.parentElement.classList.toggle('is-hot', cpu.soundTimer > 0);
    wideCells.DT.parentElement.classList.toggle('is-hot', cpu.delayTimer > 0);

    const last = cpu.trace.length ? cpu.trace[cpu.trace.length - 1] : null;
    $('lastOpcode').textContent = last ? hex4(last.opcode) + '  ' + last.text : '\u2014';

    const traceEl = $('trace');
    let html = '';
    for (let i = 0; i < cpu.trace.length; i++) {
      const step = cpu.trace[i];
      html += '<li><span class="t-pc">' + hex4(step.pc) + '</span><span>' + escapeHtml(step.text) + '</span></li>';
    }
    traceEl.innerHTML = html || '<li><span class="t-pc">----</span><span>waiting for first instruction</span></li>';

    $('cpuMeta').textContent = 'PC 0x' + hex4(cpu.lastPc) + ' \u00b7 ' + cpu.steps.toLocaleString('en-US') + ' cycles';
  }

  function hexState(value, digits) {
    return (value & 0xffff).toString(16).toUpperCase().padStart(digits, '0');
  }

  // --- Emulator control -------------------------------------------------
  function resetAccumulators() {
    cyclesAcc = 0;
    timerAcc = 0;
  }

  function startRom(id, options) {
    const entry = state.roms.get(id);
    if (!entry) return;
    const opts = options || {};
    try {
      Chip8.loadRom(cpu, bytesOf(entry));
    } catch (err) {
      toast('Could not load ' + entry.name + ': ' + err.message);
      return;
    }
    state.current = id;
    state.running = true;
    resetAccumulators();
    clearAllKeyVisuals();
    renderCartridges();
    renderRomInfo();
    syncStateUi();
    updateRail();
    renderDisplay();
    if (!opts.silent) toast('Loaded ' + entry.name + ' \u00b7 ' + entry.bytes + ' bytes');
    const hash = entry.custom ? '#custom' : '#' + entry.id;
    if (window.location.hash !== hash) {
      try { history.replaceState(null, '', hash); } catch (err) { /* file:// in some browsers */ }
    }
    updateSpeedUi();
    screenWrap.focus({ preventScroll: true });
  }

  function restartCurrent() {
    if (!state.current) return;
    startRom(state.current, { silent: true });
  }

  function togglePause() {
    if (cpu.halted) {
      restartCurrent();
      return;
    }
    state.running = !state.running;
    resetAccumulators();
    if (!state.running) {
      releaseAllInputs();
    }
    syncStateUi();
    updateRail();
  }

  function setSpeed(ips) {
    state.ips = ips;
    resetAccumulators();
    updateSpeedUi();
  }

  function updateSpeedUi() {
    const buttons = document.querySelectorAll('#speedSeg .seg-btn');
    for (let i = 0; i < buttons.length; i++) {
      const btn = buttons[i];
      const active = Number(btn.dataset.ips) === state.ips;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    $('ipsLabel').textContent = SPEEDS[state.ips] || state.ips + ' Hz';
  }

  function updateMuteUi() {
    const btn = $('btnMute');
    btn.setAttribute('aria-pressed', state.muted ? 'true' : 'false');
    btn.setAttribute('aria-label', state.muted ? 'Unmute sound' : 'Mute sound');
    btn.title = state.muted ? 'Sound off' : 'Sound on';
    setHidden(btn.querySelector('.ico-sound-on'), state.muted);
    setHidden(btn.querySelector('.ico-sound-off'), !state.muted);
    if (state.muted) updateAudio(false);
  }

  // --- Keypad -----------------------------------------------------------
  function setKeyVisual(key, down) {
    const btn = keypadButtons[key];
    if (btn) btn.classList.toggle('active', down);
  }

  function clearAllKeyVisuals() {
    for (let key = 0; key < 16; key++) setKeyVisual(key, false);
  }

  function pressKey(key, down) {
    if (key < 0 || key > 15) return;
    if (down) {
      Chip8.setKey(cpu, key, true);
      setKeyVisual(key, true);
      if (state.lastKey !== key) {
        state.lastKey = key;
        updateRail();
      }
    } else {
      Chip8.setKey(cpu, key, false);
      setKeyVisual(key, false);
    }
  }

  function releaseAllInputs() {
    Chip8.releaseAllKeys(cpu);
    clearAllKeyVisuals();
  }

  // --- ROM loading ------------------------------------------------------
  function handleRomFile(file) {
    if (!file) return;
    if (file.size === 0) {
      toast('That file is empty \u2014 not a CHIP-8 ROM.');
      return;
    }
    if (file.size > Chip8.MAX_ROM_SIZE) {
      toast('ROM is too large (' + file.size + ' bytes; CHIP-8 fits ' + Chip8.MAX_ROM_SIZE + ').');
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const bytes = new Uint8Array(reader.result);
        const cleanName = file.name.replace(/\.(ch8|c8|rom|bin)$/i, '') || 'Custom ROM';
        state.customCount += 1;
        const id = 'custom-' + state.customCount;
        state.roms.set(id, {
          id: id,
          custom: true,
          name: cleanName,
          kind: 'Custom ROM',
          tagline: 'Loaded from ' + file.name + ' (' + bytes.length + ' bytes). It lives only in this tab.',
          keys: 'Keyboard: 1 2 3 4 / Q W E R / A S D F / Z X C V \u2014 or tap the keypad.',
          bytes: bytes.length,
          data: bytes
        });
        startRom(id);
      } catch (err) {
        toast('Could not load that ROM: ' + err.message);
      }
    };
    reader.onerror = function () {
      toast('Could not read that file.');
    };
    reader.readAsArrayBuffer(file);
  }

  // --- Main loop --------------------------------------------------------
  function frame(now) {
    window.requestAnimationFrame(frame);
    if (!lastTime) lastTime = now;
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    if (state.running && !cpu.halted) {
      if (cpu.waitingForKey) {
        cyclesAcc = 0;
      } else {
        cyclesAcc += dt * state.ips;
        let budget = Math.min(Math.floor(cyclesAcc), 600);
        while (budget > 0 && cyclesAcc >= 1) {
          Chip8.step(cpu);
          cyclesAcc -= 1;
          budget -= 1;
          if (cpu.halted || cpu.waitingForKey) {
            cyclesAcc = 0;
            break;
          }
        }
        if (cyclesAcc > 12) cyclesAcc = 0;
      }

      timerAcc += dt * 60;
      let timerBudget = 4;
      while (timerAcc >= 1 && timerBudget > 0) {
        Chip8.tickTimers(cpu);
        timerAcc -= 1;
        timerBudget -= 1;
      }
      if (timerAcc > 4) timerAcc = 0;

      updateAudio(cpu.soundTimer > 0);
    } else {
      updateAudio(false);
    }

    renderDisplay();

    if (now - lastRailUpdate > 100) {
      lastRailUpdate = now;
      updateRail();
      syncStateUi();
    }
  }

  // --- Event wiring -----------------------------------------------------
  function bindEvents() {
    $('btnPause').addEventListener('click', togglePause);
    $('btnReset').addEventListener('click', function () {
      ensureAudio();
      restartCurrent();
    });
    $('btnMute').addEventListener('click', function () {
      ensureAudio();
      state.muted = !state.muted;
      updateMuteUi();
    });
    $('btnLoad').addEventListener('click', function () {
      $('romFile').click();
    });
    $('romFile').addEventListener('change', function (ev) {
      const file = ev.target.files && ev.target.files[0];
      handleRomFile(file);
      ev.target.value = '';
    });

    document.querySelectorAll('#speedSeg .seg-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setSpeed(Number(btn.dataset.ips));
      });
    });

    window.addEventListener('keydown', function (ev) {
      const target = ev.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

      if (ev.code === 'Space') {
        ev.preventDefault();
        if (!ev.repeat) {
          ensureAudio();
          togglePause();
        }
        return;
      }
      const key = KEYMAP[ev.code];
      if (key === undefined) return;
      ev.preventDefault();
      if (ev.repeat) return;
      ensureAudio();
      pressKey(key, true);
    });

    window.addEventListener('keyup', function (ev) {
      const key = KEYMAP[ev.code];
      if (key === undefined) return;
      pressKey(key, false);
    });

    // First user gesture unlocks WebAudio on browsers that require it.
    window.addEventListener('pointerdown', function () {
      ensureAudio();
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
    }, { passive: true });

    window.addEventListener('blur', releaseAllInputs);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        releaseAllInputs();
        lastTime = 0;
        resetAccumulators();
      }
    });

    // Drag and drop a ROM anywhere on the screen.
    ['dragenter', 'dragover'].forEach(function (name) {
      screenWrap.addEventListener(name, function (ev) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        screenWrap.classList.add('dragover');
      });
    });
    screenWrap.addEventListener('dragleave', function (ev) {
      if (ev.relatedTarget && screenWrap.contains(ev.relatedTarget)) return;
      screenWrap.classList.remove('dragover');
    });
    screenWrap.addEventListener('drop', function (ev) {
      ev.preventDefault();
      screenWrap.classList.remove('dragover');
      const files = ev.dataTransfer && ev.dataTransfer.files;
      if (files && files.length) {
        handleRomFile(files[0]);
      }
    });
    // Stop the browser from navigating away when a ROM is dropped outside the CRT.
    ['dragover', 'drop'].forEach(function (name) {
      window.addEventListener(name, function (ev) { ev.preventDefault(); });
    });

    window.addEventListener('hashchange', function () {
      const id = window.location.hash.replace(/^#/, '');
      const entry = state.roms.get(id);
      if (entry && !entry.custom && id !== state.current) {
        startRom(id, { silent: true });
      }
    });
  }

  // --- Boot -------------------------------------------------------------
  function init() {
    BUILTINS.forEach(function (rom) {
      state.roms.set(rom.id, {
        id: rom.id,
        name: rom.name,
        kind: rom.kind || 'Built-in',
        tagline: rom.tagline,
        keys: rom.keys,
        bytes: rom.bytes,
        base64: rom.base64
      });
    });

    buildStaticUi();
    bindEvents();
    updateMuteUi();

    const wanted = window.location.hash.replace(/^#/, '');
    const initial = state.roms.has(wanted) && !state.roms.get(wanted).custom ? wanted : (BUILTINS[0] ? BUILTINS[0].id : null);
    if (!initial) {
      toast('No cartridges found.');
      return;
    }
    startRom(initial, { silent: true });
    window.requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
