export function createAudio() {
  let context;
  let output;
  let brushBuffer;
  let muted = false;
  let resuming;

  function unlock() {
    if (muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!context) {
      context = new Audio();
      output = context.createGain();
      output.gain.value = 0.65;
      output.connect(context.destination);
      brushBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.16), context.sampleRate);
      const samples = brushBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended' && !resuming) {
      resuming = context.resume().catch(() => {}).finally(() => { resuming = undefined; });
    }
  }

  function pluck(hz, time, volume, ring = false) {
    const partials = ring ? [1, 2.76, 5.4] : [1, 2.01, 3.04];
    partials.forEach((ratio, index) => {
      const string = context.createOscillator();
      const decay = context.createGain();
      const length = (ring ? 0.86 : 0.4) / (1 + index * 0.8);
      string.type = !ring && index === 0 ? 'triangle' : 'sine';
      string.frequency.setValueAtTime(hz * ratio * 1.012, time);
      string.frequency.exponentialRampToValueAtTime(hz * ratio, time + 0.06);
      decay.gain.setValueAtTime(0.0001, time);
      decay.gain.exponentialRampToValueAtTime(volume / (1 + index * 3), time + 0.013);
      decay.gain.exponentialRampToValueAtTime(0.0001, time + length);
      string.connect(decay).connect(output);
      string.start(time);
      string.stop(time + length);
    });
  }

  function brush(time, frequency) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = brushBuffer;
    filter.type = 'bandpass';
    filter.Q.value = 0.75;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.42, time + 0.12);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(0.17, time + 0.019);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.155);
    source.connect(filter).connect(envelope).connect(output);
    source.start(time);
  }

  function play(effect) {
    if (!context || muted) return;
    if (context.state !== 'running') {
      resuming?.then(() => { if (context.state === 'running') play(effect); });
      return;
    }
    const { type, combo = 1 } = effect;
    const time = context.currentTime + 0.007;
    const notes = [293.66, 329.63, 369.99, 440, 493.88, 587.33];
    if (type === 'pick') {
      brush(time, 1650);
      pluck(notes[2], time + 0.02, 0.08);
    } else if (type === 'good') {
      pluck(notes[Math.min(combo, 5)], time, 0.19);
    } else if (type === 'victory') {
      [notes[2], notes[3], notes[5]].forEach((note, i) => pluck(note, time + 0.1 + i * 0.12, 0.12, true));
    } else if (type === 'miss') {
      brush(time, 520);
      pluck(146.83, time, 0.11);
    } else if (type === 'hint') {
      pluck(notes[1], time, 0.1, true);
    } else if (type === 'open') {
      brush(time, 1100);
      pluck(notes[0], time + 0.036, 0.1);
      pluck(notes[3], time + 0.135, 0.07);
    }
  }

  function toggle() {
    muted = !muted;
    if (context) output.gain.value = muted ? 0 : 0.65;
    if (!muted) unlock();
    return muted;
  }

  return { unlock, play, toggle };
}
