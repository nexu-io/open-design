export function createAudio() {
  let context;
  let master;
  let air;
  let muted = false;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.38;
      master.connect(context.destination);
      air = context.createBuffer(1, context.sampleRate * 0.3, context.sampleRate);
      const data = air.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }

  function tone(from, to, span, volume, type = 'sine', offset = 0) {
    const time = context.currentTime + offset;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + span);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, time + span);
    osc.connect(gain).connect(master);
    osc.start(time);
    osc.stop(time + span);
  }

  function brush(from, to, span, volume, offset = 0) {
    const time = context.currentTime + offset;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    noise.buffer = air;
    filter.type = 'bandpass';
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + span);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + span);
    noise.connect(filter).connect(gain).connect(master);
    noise.start(time);
    noise.stop(time + span);
  }

  function bell(pitch, delay = 0) {
    tone(pitch, pitch * 0.996, 0.26, 0.16, 'sine', delay);
    tone(pitch * 2.41, pitch * 2.39, 0.18, 0.07, 'sine', delay);
    tone(pitch * 3.73, pitch * 3.7, 0.09, 0.06, 'sine', delay);
  }

  function play({ type, side = 1 }) {
    if (!context || muted) return;
    if (type === 'bell') {
      bell(712);
      bell(712, 0.18);
    } else if (type === 'tell') {
      brush(690, 2100, 0.19, 0.18);
      tone(side < 0 ? 290 : 350, 170, 0.09, 0.065, 'triangle');
    } else if (type === 'dodge') {
      brush(420, 2700, 0.2, 0.25);
      tone(350, 630, 0.12, 0.12, 'triangle');
    } else if (type === 'charge') {
      [288, 432, 576].forEach((pitch, index) => tone(pitch, pitch * 1.38, 0.13, 0.18, 'triangle', index * 0.075));
    } else if (['jab', 'counter', 'hurt', 'combo', 'uppercut'].includes(type)) {
      const heavy = type === 'uppercut' || type === 'hurt';
      tone(heavy ? 146 : 195 + side * 14, heavy ? 43 : 63, heavy ? 0.21 : 0.09, 0.56);
      brush(heavy ? 1250 : 2700, 210, heavy ? 0.19 : 0.08, 0.46);
      if (type === 'uppercut' || type === 'counter') bell(type === 'uppercut' ? 650 : 530, 0.055);
    } else if (type === 'victory') {
      [523, 659, 784, 1047].forEach((pitch, index) => bell(pitch, 0.12 + index * 0.1));
    } else if (type === 'gameover') {
      [340, 253, 168].forEach((pitch, index) => tone(pitch, pitch * 0.92, 0.24, 0.18, 'triangle', 0.12 + index * 0.14));
    }
  }

  return {
    unlock, play,
    setMuted(value) {
      muted = value;
      if (master) master.gain.setTargetAtTime(value ? 0 : 0.38, context.currentTime, 0.02);
    }
  };
}
