const GLASS_MODES = [1, 2.76, 5.4, 8.92];

export function createAudio() {
  let context, output, noise, resuming;
  let muted = false;

  function unlock() {
    if (muted) return;
    try {
      if (!context) {
        const Audio = window.AudioContext ?? window.webkitAudioContext;
        if (!Audio) return;
        context = new Audio();
        output = context.createGain();
        output.gain.value = 0.65;
        output.connect(context.destination);
        noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.17), context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended' && !resuming) {
        resuming = context.resume().catch(() => {}).finally(() => { resuming = null; });
      }
    } catch {
      // Audio is optional in embeds where playback is unavailable.
    }
  }

  function glass(pitch, start, strength, duration) {
    GLASS_MODES.forEach((ratio, i) => {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      const end = start + duration / (1 + i * 0.48);
      tone.frequency.value = pitch * ratio;
      envelope.gain.setValueAtTime(0.0001, start);
      envelope.gain.exponentialRampToValueAtTime(strength / (i + 1) ** 2, start + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.0001, end);
      tone.connect(envelope).connect(output);
      tone.start(start);
      tone.stop(end);
    });
  }

  function fracture(start, lines) {
    const burst = context.createBufferSource();
    const band = context.createBiquadFilter();
    const envelope = context.createGain();
    burst.buffer = noise;
    band.type = 'bandpass';
    band.Q.value = 1.7;
    band.frequency.setValueAtTime(1800 + 320 * lines, start);
    band.frequency.exponentialRampToValueAtTime(500, start + 0.15);
    envelope.gain.setValueAtTime(0.23, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
    burst.connect(band).connect(envelope).connect(output);
    burst.start(start);
  }

  function play(kind, { cleared = 0, combo = 1, pitchOffset = 0 } = {}) {
    if (muted || !context) return;
    if (context.state !== 'running') {
      resuming?.then(() => {
        if (context.state === 'running') play(kind, { cleared, combo, pitchOffset });
      });
      return;
    }
    const now = context.currentTime;
    if (kind === 'place') glass(300 + pitchOffset * 38, now, 0.18, 0.13);
    if (kind === 'reject') glass(146, now, 0.11, 0.12);
    if (kind === 'clear') {
      fracture(now, cleared);
      const root = 440 * 2 ** (Math.min(combo - 1, 5) / 12);
      const notes = [0, 4, 7, 12, 16, 19].slice(0, Math.min(6, 2 + cleared + combo));
      notes.forEach((step, index) => glass(root * 2 ** (step / 12), now + index * 0.045, 0.13, 0.43));
    }
    if (kind === 'start' || kind === 'win' || kind === 'loss') {
      const notes = { start: [0, 7, 12], win: [0, 4, 7, 12, 16, 19], loss: [7, 2, 0] }[kind];
      notes.forEach((step, index) => glass(330 * 2 ** (step / 12), now + index * 0.084, 0.15, 0.48));
    }
  }

  return {
    unlock,
    play,
    setMuted(value) {
      muted = value;
      if (output) output.gain.setTargetAtTime(muted ? 0 : 0.65, context.currentTime, 0.02);
    },
  };
}
