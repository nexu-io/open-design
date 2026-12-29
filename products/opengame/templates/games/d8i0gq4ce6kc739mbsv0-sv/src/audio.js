'use strict';

const SwordAudio = (() => {
  function create() {
    let ac;
    let master;
    let grit;

    function unlock() {
      if (!window.AudioContext) return;
      if (!ac) {
        try {
          ac = new AudioContext();
          master = ac.createGain();
          master.gain.value = .27;
          master.connect(ac.destination);
          grit = ac.createBuffer(1, ac.sampleRate * .25, ac.sampleRate);
          const samples = grit.getChannelData(0);
          for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        } catch {
          ac = null;
          return;
        }
      }
      if (ac.state === 'suspended') ac.resume().catch(() => {});
    }

    function tone(shape, from, to, start, length, volume) {
      const osc = ac.createOscillator();
      const amp = ac.createGain();
      osc.type = shape;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(to, start + length);
      amp.gain.setValueAtTime(.001, start);
      amp.gain.exponentialRampToValueAtTime(volume, start + .009);
      amp.gain.exponentialRampToValueAtTime(.001, start + length);
      osc.connect(amp).connect(master);
      osc.start(start);
      osc.stop(start + length);
    }

    function scrape(t, from, to, length, volume) {
      const noise = ac.createBufferSource();
      const filter = ac.createBiquadFilter();
      const amp = ac.createGain();
      noise.buffer = grit;
      filter.type = 'bandpass';
      filter.Q.value = .76;
      filter.frequency.setValueAtTime(from, t);
      filter.frequency.exponentialRampToValueAtTime(to, t + length);
      amp.gain.setValueAtTime(volume, t);
      amp.gain.exponentialRampToValueAtTime(.001, t + length);
      noise.connect(filter).connect(amp).connect(master);
      noise.start(t);
      noise.stop(t + length);
    }

    function ring(t, base, life) {
      for (const harmonic of [1, 1.49, 2.12, 3.72]) {
        tone('sine', base * harmonic, base * harmonic * .965, t, life / (harmonic ** .45), .13 / harmonic);
      }
    }

    function play(kind) {
      if (ac?.state !== 'running') return;
      const t = ac.currentTime + .006;
      switch (kind) {
        case 'slash': scrape(t, 4700, 620, .17, .43); tone('triangle', 275, 101, t, .11, .13); break;
        case 'hit': ring(t, 587, .18); scrape(t, 1600, 320, .075, .29); break;
        case 'parry': ring(t, 1090, .39); ring(t + .045, 1511, .21); break;
        case 'defeat': ring(t, 393, .22); tone('triangle', 192, 73, t, .2, .2); break;
        case 'hurt': scrape(t, 910, 145, .17, .21); tone('triangle', 164, 62, t, .26, .31); break;
        case 'dash': scrape(t, 990, 2450, .16, .19); break;
        case 'jump': tone('sine', 144, 339, t, .10, .15); break;
        case 'land': scrape(t, 480, 120, .065, .11); break;
        case 'fire': tone('triangle', 395, 197, t, .13, .09); break;
        case 'stage': ring(t, 294, .24); ring(t + .085, 440, .31); break;
        case 'clear': [392, 494, 587].forEach((f, i) => ring(t + i * .095, f, .31)); break;
        case 'win': [294, 392, 494, 587, 784].forEach((f, i) => ring(t + i * .105, f, .65)); break;
        case 'loss': [294, 246, 147].forEach((f, i) => ring(t + i * .17, f, .44)); break;
      }
    }
    return { unlock, play };
  }

  return { create };
})();
