// Soft wooden knocks, glass chimes and a little bird whistle build the gym's sound.
export function createAudio() {
  let context;
  let volume;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    try {
      if (!context) {
        context = new AudioContext();
        volume = context.createGain();
        volume.gain.value = 0.36;
        volume.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional if the browser blocks it.
    }
  }

  function note({ hz, end = hz, delay = 0, time = 0.16, gain = 0.21, tone = 'sine' }) {
    const begin = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = tone;
    oscillator.frequency.setValueAtTime(hz, begin);
    oscillator.frequency.exponentialRampToValueAtTime(end, begin + time * 0.75);
    envelope.gain.setValueAtTime(0.001, begin);
    envelope.gain.exponentialRampToValueAtTime(gain, begin + 0.014);
    envelope.gain.exponentialRampToValueAtTime(0.001, begin + time);
    oscillator.connect(envelope);
    envelope.connect(volume);
    oscillator.start(begin);
    oscillator.stop(begin + time + 0.01);
  }

  function play(type, detail = {}) {
    if (!enabled || context?.state !== 'running') return;
    if (type === 'move' || type === 'supply') {
      note({ hz: 230, end: 95, time: 0.09, tone: 'triangle' });
      if (type === 'supply') note({ hz: 390, end: 179, time: 0.11, delay: 0.075, tone: 'triangle' });
    } else if (type === 'merge') {
      const root = 395 * 1.12 ** Math.min(6, detail.rank + detail.combo - 1);
      note({ hz: root, end: root * 0.98, tone: 'triangle' });
      note({ hz: root * 1.5, delay: 0.075, time: 0.24, gain: 0.18 });
      note({ hz: root * 3, delay: 0.08, time: 0.13, gain: 0.045 });
    } else if (type === 'serve') {
      note({ hz: 710, end: 1080, time: 0.12 });
      note({ hz: 970, end: 760, delay: 0.13, time: 0.18 });
    } else if (type === 'start' || type === 'renovate') {
      const melody = type === 'renovate' ? [392, 494, 587, 784, 988] : [440, 554, 659];
      melody.forEach((hz, i) => note({ hz, delay: i * 0.105, time: 0.32, gain: 0.15, tone: 'triangle' }));
    } else if (type === 'loss') {
      note({ hz: 392, end: 330, time: 0.28 });
      note({ hz: 330, end: 294, delay: 0.18, time: 0.24, gain: 0.14 });
    }
  }

  function mute(muted) {
    enabled = !muted;
    if (volume) volume.gain.setTargetAtTime(enabled ? 0.36 : 0, context.currentTime, 0.018);
  }

  return { unlock, play, mute };
}
