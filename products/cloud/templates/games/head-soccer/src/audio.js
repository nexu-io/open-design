export function createAudio() {
  let context;
  let bus;
  let noise;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      if (!context) {
        context = new Audio();
        bus = context.createGain();
        bus.gain.value = .58;
        bus.connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      // Audio is optional in restricted embeds.
    }
  }

  function tone(time, from, to, duration, volume, type = 'sine') {
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    osc.connect(envelope).connect(bus);
    osc.start(time);
    osc.stop(time + duration + .015);
  }

  function air(time, from, to, duration, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .016);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(envelope).connect(bus);
    source.start(time, Math.random() * (1 - duration), duration);
  }

  function play({ type, index }) {
    if (!context || context.state !== 'running' || muted) return;
    const t = context.currentTime + .008;
    switch (type) {
      case 'whistle':
      case 'extra':
        tone(t, 2190, 2360, .09, .12, 'triangle');
        tone(t + .118, 2360, 2080, .145, .1, 'triangle');
        air(t, 3250, 1630, .24, .09);
        break;
      case 'kick':
      case 'header':
      case 'bounce':
        tone(t, type === 'header' ? 177 : 133, 47, .105, type === 'bounce' ? .16 : .37);
        air(t, type === 'kick' ? 1750 : 730, 180, .12, type === 'bounce' ? .07 : .18);
        break;
      case 'post':
        tone(t, 787, 765, .21, .14, 'triangle');
        tone(t, 1303, 1292, .12, .09);
        break;
      case 'jump':
      case 'swing':
        air(t, 960, 440, .085, .045);
        break;
      case 'goal':
        air(t, 370, 1460, .76, .33);
        air(t + .13, 730, 490, .61, .23);
        for (const offset of [0, .095, .21]) tone(t + offset, 110, 50, .13, .22);
        tone(t + .09, index === 0 ? 392 : 294, index === 0 ? 523 : 196, .37, .10, 'triangle');
        break;
      case 'win':
      case 'loss': {
        const notes = type === 'win' ? [392, 494, 587, 784] : [349, 294, 220];
        notes.forEach((note, i) => tone(t + .24 + i * .105, note, note * .993, .24, .105, 'triangle'));
        break;
      }
    }
  }

  function setMuted(value) {
    muted = value;
    if (bus) bus.gain.setTargetAtTime(muted ? 0 : .58, context.currentTime, .015);
    if (!muted) unlock();
  }

  return { unlock, play, setMuted };
}
