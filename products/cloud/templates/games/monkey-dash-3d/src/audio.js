// A bamboo and seed-pod ensemble, with separate voices for the trail cues.
export function createAudio() {
  let ctx, out, music, noise, noteTime, beat = 0, muted = false;
  const melody = [76, 0, 81, 83, 0, 81, 78, 0, 74, 78, 81, 0, 76, 0, 69, 0];
  const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  function unlock() {
    if (!ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      ctx = new Audio();
      out = ctx.createGain();
      out.gain.value = muted ? 0 : 0.64;
      out.connect(ctx.destination);
      music = ctx.createGain();
      music.gain.value = 0.29;
      music.connect(out);
      noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.42), ctx.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      noteTime = ctx.currentTime + 0.04;
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function strike(time, pitch, duration, volume, destination, type = 'sine', endPitch = pitch) {
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(pitch, time);
    osc.frequency.exponentialRampToValueAtTime(endPitch, time + duration);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    osc.connect(envelope).connect(destination);
    osc.start(time);
    osc.stop(time + duration + 0.012);
  }

  function pod(time, pitch, duration, volume, destination) {
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = 1.25;
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * 0.43, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter).connect(envelope).connect(destination);
    source.start(time);
    source.stop(time + duration + 0.012);
  }

  function bamboo(note, when, gain, destination) {
    const pitch = hz(note);
    strike(when, pitch, 0.29, gain, destination, 'sine', pitch * 0.992);
    strike(when, pitch * 2.78, 0.082, gain * 0.29, destination);
  }

  return {
    unlock,
    mute(value) {
      muted = Boolean(value);
      out?.gain.setTargetAtTime(muted ? 0 : 0.64, ctx.currentTime, 0.035);
    },
    update(playing, boosted) {
      if (ctx?.state !== 'running') return;
      music.gain.setTargetAtTime(playing ? 0.29 : 0, ctx.currentTime, 0.045);
      if (!playing || muted) { noteTime = ctx.currentTime + 0.04; return; }
      if (noteTime < ctx.currentTime) noteTime = ctx.currentTime + 0.025;
      while (noteTime < ctx.currentTime + 0.09) {
        const phrase = beat % 16;
        const note = melody[phrase];
        if (note) bamboo(note + (beat % 64 > 47 ? -2 : 0), noteTime, phrase % 4 === 0 ? 0.20 : 0.12, music);
        if (phrase % 4 === 0) strike(noteTime, 148, 0.18, 0.21, music, 'sine', 63);
        if (phrase % 4 === 2 || phrase === 15) pod(noteTime, 2430, 0.087, 0.19, music);
        if (phrase === 7 || phrase === 11) strike(noteTime, 245, 0.1, 0.17, music, 'sine', 139);
        noteTime += (boosted ? 0.131 : 0.17) * (beat % 2 === 0 ? 1.11 : 0.89);
        beat++;
      }
    },
    play(event) {
      if (ctx?.state !== 'running' || muted) return;
      const t = ctx.currentTime + 0.005;
      switch (event.type) {
        case 'jump':
          pod(t, 1140, 0.18, 0.20, out);
          strike(t, 235, 0.17, 0.14, out, 'triangle', 548);
          break;
        case 'land':
          strike(t, 115, 0.12, 0.14, out, 'sine', 53);
          pod(t, 690, 0.09, 0.17, out);
          break;
        case 'banana':
          bamboo(78 + (event.multiplier - 1) * 3, t, 0.19, out);
          bamboo(85 + (event.multiplier - 1) * 3, t + 0.035, 0.10, out);
          break;
        case 'boost':
          pod(t, 3690, 0.37, 0.25, out);
          [69, 76, 81, 85, 90].forEach((note, i) => bamboo(note, t + i * 0.044, 0.17, out));
          break;
        case 'hit':
          strike(t, 208, 0.32, 0.38, out, 'triangle', 49);
          pod(t, 810, 0.3, 0.46, out);
          break;
        case 'win':
          [69, 73, 76, 81, 85].forEach((note, i) => bamboo(note, t + i * 0.092, 0.22, out));
          strike(t + 0.09, 145, 0.32, 0.19, out, 'sine', 65);
          break;
      }
    },
  };
}
