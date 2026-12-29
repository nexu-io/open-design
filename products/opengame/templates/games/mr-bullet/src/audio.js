export function createAudio() {
  let context;
  let master;
  let enabled = true;

  function unlock() {
    if (!enabled) return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = .54;
      master.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(shape, start, end, duration, volume, delay = 0) {
    const time = context.currentTime + delay;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(start, time);
    voice.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    voice.connect(envelope);
    envelope.connect(master);
    voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
    voice.start(time);
    voice.stop(time + duration + .01);
  }

  function play(event) {
    if (!enabled || context?.state !== 'running') return;
    switch (event.type) {
      case 'launch':
        tone('triangle', 160, 540, .12, .21);
        tone('sine', 930, 260, .095, .12, .023);
        break;
      case 'bank': {
        const pitch = 620 * 1.19 ** event.count;
        tone('sine', pitch, pitch * .85, .15, .28);
        tone('triangle', pitch * 2.71, pitch * 1.68, .055, .065);
        break;
      }
      case 'cell': {
        const pitch = 392 * 1.26 ** (event.combo - 1);
        tone('sine', pitch, pitch, .25, .26);
        tone('sine', pitch * 1.5, pitch * 1.5, .23, .13, .038);
        tone('triangle', pitch * 2, pitch * 2, .23, .078, .075);
        break;
      }
      case 'absorb':
        tone('triangle', 112, 43, .18, .18);
        break;
      case 'win':
        [392, 494, 587, 784].forEach((pitch, i) => tone('triangle', pitch, pitch, .30, .13, .075 * i + .10));
        break;
      case 'loss':
        tone('sine', 235, 123, .25, .14, .075);
        tone('triangle', 140, 75, .26, .07, .15);
        break;
    }
  }

  function toggle() {
    enabled = !enabled;
    if (master) master.gain.setTargetAtTime(enabled ? .54 : 0, context.currentTime, .015);
    if (enabled) unlock();
    return enabled;
  }

  return { unlock, play, toggle };
}
