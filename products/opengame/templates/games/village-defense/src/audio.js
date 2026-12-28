export function createAudio() {
  let context;
  let output;
  let noise;
  let muted = false;
  let lastShot = -1;
  let lastHit = -1;

  function unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        output = context.createGain();
        output.gain.value = muted ? 0 : .58;
        output.connect(context.destination);
        noise = context.createBuffer(1, context.sampleRate / 3, context.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    } catch {
      context = null;
    }
  }

  function tone(at, from, to, span, volume, type = 'sine') {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + span);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, at + span);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + span);
  }

  function texture(at, from, to, span, volume) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + span);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + span);
    source.connect(filter).connect(envelope).connect(output);
    source.start(at);
    source.stop(at + span);
  }

  function bells(at, notes, step, volume = .10) {
    notes.forEach((note, i) => {
      tone(at + i * step, note, note * .998, .32, volume);
      tone(at + i * step, note * 2.76, note * 2.72, .11, volume * .27);
    });
  }

  function event({ type, combo }) {
    if (!context || context.state !== 'running' || muted) return;
    const now = context.currentTime;
    switch (type) {
      case 'shot':
        if (now - lastShot < .12) break;
        lastShot = now;
        tone(now, 341, 103, .13, .085, 'triangle');
        texture(now + .008, 3500, 620, .12, .12);
        break;
      case 'hit':
        if (now - lastHit < .075) break;
        lastHit = now;
        texture(now, 760, 330, .07, .12);
        break;
      case 'kill': {
        const note = 419 * 2 ** (Math.min(combo - 1, 6) / 12);
        tone(now, note, note * 1.08, .12, .08, 'triangle');
        break;
      }
      case 'breach':
        tone(now, 98, 38, .26, .22, 'triangle');
        texture(now, 820, 110, .28, .23);
        break;
      case 'skill':
        tone(now, 148, 47, .54, .22, 'triangle');
        texture(now, 3000, 320, .3, .24);
        bells(now + .035, [440, 587, 880, 1174, 1760], .041);
        break;
      case 'chest': bells(now, [523, 659, 988], .055); break;
      case 'wave': bells(now, [220, 294, 440], .085, .075); break;
      case 'clear': bells(now, [494, 587, 740], .075); break;
      case 'upgrade': bells(now, [587, 880, 1174], .045, .075); break;
      case 'win': bells(now, [392, 523, 659, 784, 1047], .115); break;
      case 'loss': bells(now, [293, 247, 174], .14, .09); break;
    }
  }

  function toggle() {
    muted = !muted;
    if (output) output.gain.setTargetAtTime(muted ? 0 : .58, context.currentTime, .03);
    return muted;
  }

  return { unlock, event, toggle };
}
