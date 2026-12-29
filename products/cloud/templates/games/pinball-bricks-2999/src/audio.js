const GLASS_NOTES = [392, 466.16, 523.25, 587.33, 698.46, 783.99];

export function createPinballAudio() {
  let context;
  let output;
  let muted = false;
  let nextImpact = 0;
  let nextRail = 0;

  function unlock() {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = muted ? 0 : .52;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Gameplay stays available if the browser cannot open audio.
    }
  }

  function setMuted(value) {
    muted = value;
    if (output) output.gain.setTargetAtTime(value ? 0 : .52, context.currentTime, .02);
  }

  function strike(frequency, time, duration, volume, type, end = frequency) {
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(frequency, time);
    voice.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    voice.connect(envelope).connect(output);
    voice.start(time);
    voice.stop(time + duration + .01);
  }

  function event(type, data) {
    if (!output || muted || context.state !== 'running') return;
    const time = context.currentTime;
    const note = GLASS_NOTES[data.color ?? 0];
    if (type === 'launch') {
      strike(98, time, .24, .23, 'triangle', 48);
      strike(250, time + .016, .18, .075, 'triangle', 990);
    } else if (type === 'bank' && time >= nextRail) {
      nextRail = time + .075;
      strike(1220, time, .12, .045, 'sine', 670);
    } else if ((type === 'chip' || type === 'break' || type === 'bonus') && time >= nextImpact) {
      nextImpact = time + .032;
      const broken = type !== 'chip';
      const pitch = note * (data.bank ? 2 : 1) * (1 + Math.min(data.combo ?? 0, 24) / 38);
      strike(pitch, time, broken ? .25 : .085, broken ? .13 : .065, 'triangle', pitch * .96);
      if (broken) strike(pitch * 2.62, time, .11, .043, 'sine', pitch * 2.5);
      if (type === 'bonus') strike(pitch * 2, time + .07, .24, .095, 'sine');
    } else if (type === 'settle') {
      strike(194, time, .12, .08, 'triangle', 118);
    } else if (type === 'victory' || type === 'start' || type === 'gameover') {
      const notes = type === 'victory' ? [392, 523.25, 587.33, 783.99] :
        type === 'gameover' ? [293.66, 220, 146.83] : [293.66, 392, 587.33];
      notes.forEach((pitch, i) => strike(pitch, time + i * .08, .34, .09, 'triangle'));
    }
  }

  return { unlock, setMuted, event };
}
