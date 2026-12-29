import { PALETTE } from './config.js';

export function createAudio() {
  let context;
  let bus;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .42;
        bus.connect(context.destination);
      }
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      // Audio is optional when the host does not grant playback.
    }
  }

  function tone(start, pitch, endPitch, time, peak, wave = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(pitch, start);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, start + time);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(peak, start + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, start + time);
    oscillator.connect(envelope);
    envelope.connect(bus);
    oscillator.start(start);
    oscillator.stop(start + time + .01);
  }

  function play(kind, data = {}) {
    if (!enabled || context?.state !== 'running') return;
    const now = context.currentTime + .012;
    if (kind === 'pop') {
      const base = PALETTE[data.cells[0].color].note * 2 ** (Math.min(6, data.combo - 1) / 12);
      tone(now, base * .66, base * .24, .095, .25);
      const notes = [1, 1.25, 1.5, 2, 2.5, 3];
      const count = Math.min(notes.length, data.cells.length);
      for (let i = 0; i < count; i++) {
        const note = base * notes[i];
        tone(now + i * .024, note, note * .975, .14 + i * .015, .10 / (1 + i * .18), 'triangle');
      }
    } else if (kind === 'link') {
      const note = PALETTE[data.color].note * (1 + Math.min(8, data.length) / 9);
      tone(now, note, note * 1.03, .075, .075);
    } else if (kind === 'miss') {
      tone(now, 220, 122, .12, .11, 'triangle');
    } else if (kind === 'win' || kind === 'start') {
      const notes = kind === 'win' ? [1, 1.25, 1.5, 2, 2.5] : [.75, 1, 1.5];
      notes.forEach((note, i) => tone(now + i * .082, 440 * note, 440 * note, .28, .10, 'triangle'));
    } else if (kind === 'loss') {
      [1, .84, .67].forEach((note, i) => tone(now + i * .12, 415 * note, 393 * note, .23, .13));
    }
  }

  function toggle() {
    enabled = !enabled;
    if (bus) bus.gain.setTargetAtTime(enabled ? .42 : 0, context.currentTime, .012);
    if (enabled) unlock();
    return enabled;
  }

  return { unlock, play, toggle };
}
