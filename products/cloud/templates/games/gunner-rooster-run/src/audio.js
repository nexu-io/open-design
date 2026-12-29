export function createAudio() {
  let audio;
  let bus;
  let grit;

  function wake() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!audio) {
        audio = new Audio();
        bus = audio.createGain();
        bus.gain.value = 0.33;
        bus.connect(audio.destination);
        grit = audio.createBuffer(1, Math.ceil(audio.sampleRate * 0.16), audio.sampleRate);
        const samples = grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (audio.state === 'suspended') audio.resume().catch(() => {});
    } catch {
      // Audio is optional in previews with device or autoplay restrictions.
    }
  }

  function tone(shape, from, to, length, volume, lag = 0) {
    const at = audio.currentTime + lag;
    const voice = audio.createOscillator();
    const envelope = audio.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    voice.connect(envelope).connect(bus);
    voice.start(at);
    voice.stop(at + length);
  }

  function noise(frequency, duration, volume) {
    const at = audio.currentTime;
    const voice = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const envelope = audio.createGain();
    voice.buffer = grit;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.4;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    voice.connect(filter).connect(envelope).connect(bus);
    voice.start(at);
    voice.stop(at + duration);
  }

  function play(type, combo = 1) {
    if (audio?.state !== 'running') return;
    switch (type) {
      case 'fire':
        tone('triangle', 275, 49, 0.115, 0.28);
        tone('square', 780, 140, 0.055, 0.07);
        noise(1550, 0.08, 0.16);
        break;
      case 'enemyFire': tone('triangle', 740, 260, 0.125, 0.12); break;
      case 'jump':
        tone('triangle', 168, 408, 0.105, 0.12);
        tone('sine', 450, 670, 0.09, 0.075, 0.046);
        break;
      case 'land': noise(330, 0.045, 0.065); break;
      case 'hit': noise(2350, 0.07, 0.14); break;
      case 'kill':
        tone('triangle', 165, 37, 0.13, 0.22);
        noise(550, 0.14, 0.21);
        break;
      case 'feather': {
        const pitch = 523 * 2 ** (Math.min(7, combo - 1) / 12);
        tone('sine', pitch, pitch * 1.015, 0.16, 0.24);
        tone('sine', pitch * 1.5, pitch * 1.51, 0.16, 0.13, 0.055);
        break;
      }
      case 'hurt': tone('sawtooth', 172, 64, 0.19, 0.155); break;
      case 'loss':
        [330, 277, 165].forEach((note, i) => tone('triangle', note, note * 0.94, 0.24, 0.18, i * 0.11));
        break;
      case 'win':
        [392, 494, 587, 784].forEach((note, i) => {
          tone('triangle', note, note, 0.24, 0.22, i * 0.09);
          tone('sine', note * 2, note * 2, 0.18, 0.08, i * 0.09);
        });
        break;
      case 'select': tone('sine', 510, 640, 0.085, 0.16); break;
      case 'start':
        tone('triangle', 295, 460, 0.14, 0.19);
        tone('sine', 590, 740, 0.13, 0.16, 0.09);
        break;
    }
  }

  return { wake, play };
}
