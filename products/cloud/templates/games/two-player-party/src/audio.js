const RIFF = {
  count: [[330, 520, .085, 0, 'triangle', .15]],
  go: [[370, 740, .12, 0, 'triangle', .21], [740, 1108, .15, .085, 'sine', .15]],
  feint: [[294, 151, .16, 0, 'square', .075]],
  jump: [[165, 490, .15, 0, 'triangle', .15]],
  miss: [[190, 73, .2, 0, 'sawtooth', .13], [89, 58, .17, .025, 'triangle', .17]],
  overtime: [[247, 370, .18, 0, 'square', .10], [370, 555, .22, .15, 'triangle', .18]],
  victory: [[392, 405, .21, 0, 'triangle', .16], [494, 506, .19, .11, 'triangle', .15], [587, 600, .23, .22, 'triangle', .16], [784, 797, .4, .34, 'triangle', .19], [392, 388, .39, .34, 'sine', .15]],
  gameover: [[440, 375, .19, 0, 'triangle', .16], [294, 263, .25, .13, 'triangle', .15], [196, 150, .32, .29, 'sine', .21]],
};

const POINT = {
  reflex: [[510, 1050, .14, 0, 'triangle', .20], [150, 70, .12, 0, 'sine', .21]],
  burst: [[640, 308, .084, 0, 'square', .12], [1170, 840, .075, .014, 'triangle', .13]],
  orbit: [[560, 740, .15, 0, 'sine', .17], [830, 1140, .18, .04, 'triangle', .14]],
  rebound: [[250, 510, .12, 0, 'triangle', .18], [550, 760, .098, .075, 'sine', .16]],
};

export function createAudio() {
  let context;
  let master;
  let enabled = true;
  let awaiting = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !enabled) return;
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = .43;
        master.connect(context.destination);
      }
      if (context.state !== 'running' && !awaiting) {
        awaiting = true;
        context.resume().catch(() => {}).finally(() => { awaiting = false; });
      }
    } catch { /* Audio may be unavailable in the host iframe. */ }
  }

  function toggle() {
    enabled = !enabled;
    if (master) master.gain.setTargetAtTime(enabled ? .43 : 0, context.currentTime, .016);
    if (enabled) unlock();
    return enabled;
  }

  function play({ type, side, label }, game) {
    if (!enabled || !context || context.state !== 'running') return;
    let riff = type === 'point' ? POINT[game] : RIFF[type];
    if (!riff) return;
    if (type === 'point' && label.endsWith('STREAK')) riff = [...riff, [990, 1480, .15, .07, 'sine', .15]];
    const pitch = side === 1 && type !== 'gameover' ? .80 : 1;
    const start = context.currentTime;
    for (const [from, to, length, delay, wave, volume] of riff) {
      const at = start + delay;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = wave === 'square' || wave === 'sawtooth' ? 1170 : 3200;
      oscillator.type = wave;
      oscillator.frequency.setValueAtTime(from * pitch, at);
      oscillator.frequency.exponentialRampToValueAtTime(to * pitch, at + length * .76);
      envelope.gain.setValueAtTime(.001, at);
      envelope.gain.exponentialRampToValueAtTime(volume, at + .013);
      envelope.gain.exponentialRampToValueAtTime(.001, at + length);
      oscillator.connect(filter).connect(envelope).connect(master);
      oscillator.addEventListener('ended', () => { oscillator.disconnect(); filter.disconnect(); envelope.disconnect(); }, { once: true });
      oscillator.start(at);
      oscillator.stop(at + length + .01);
    }
  }

  return { unlock, toggle, play };
}
