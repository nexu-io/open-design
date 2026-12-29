import { sdkStorage } from './sdk.js';
const STORAGE_SLOT = 'hidden-cow.sound';

export function createAudio() {
  let context;
  let bus;
  let muted = false;
  try { muted = sdkStorage.getItem(STORAGE_SLOT) === 'off'; } catch { /* Storage can be disabled in embedded previews. */ }

  function wake() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = muted ? 0 : .44;
        bus.connect(context.destination);
      } catch { return; }
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function toggle() {
    muted = !muted;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : .44, context.currentTime, .025);
    try { sdkStorage.setItem(STORAGE_SLOT, muted ? 'off' : 'on'); } catch { /* Sound still works without storage. */ }
    return muted;
  }

  function tone(time, pitch, end, duration, volume, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(bus);
    oscillator.start(time);
    oscillator.stop(time + duration + .015);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  function bell(time, note, volume) {
    // Inharmonic partials give the find sound the short ring of a small cowbell.
    tone(time, note, note * .998, .34, volume, 'triangle');
    tone(time, note * 1.47, note * 1.45, .22, volume * .48);
    tone(time, note * 2.71, note * 2.68, .13, volume * .20);
  }

  function play(type, combo = 1) {
    if (!bus || muted || context.state === 'closed') return;
    const now = context.currentTime + .014;
    switch (type) {
      case 'start':
        [330, 440, 587].forEach((note, i) => bell(now + i * .082, note, .12));
        break;
      case 'found': {
        const note = 392 * 2 ** (Math.min(combo - 1, 6) / 12);
        bell(now, note, .16);
        bell(now + .085, note * 1.5, .13);
        break;
      }
      case 'hint':
        for (let i = 0; i < 3; i += 1) tone(now + i * .086, 850 + i * 120, 1220 + i * 130, .10, .12);
        break;
      case 'miss':
        tone(now, 155, 68, .16, .27, 'triangle');
        tone(now + .055, 113, 57, .12, .17);
        break;
      case 'tick':
        tone(now, 310, 200, .07, .075, 'triangle');
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((note, i) => bell(now + .11 + i * .095, note, .15));
        bell(now + .49, 392, .14);
        break;
      case 'loss':
        tone(now + .10, 220, 171, .31, .13, 'triangle');
        tone(now + .27, 165, 110, .37, .15, 'triangle');
        break;
    }
  }

  return { wake, toggle, play, isMuted: () => muted };
}
