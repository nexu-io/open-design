'use strict';

const NailAudio = (() => {
  function create() {
    let context;
    let bus;
    let bristles;
    let muted = false;

    function unlock() {
      if (muted || !window.AudioContext) return;
      if (!context) {
        context = new AudioContext();
        bus = context.createGain();
        bus.gain.value = .68;
        bus.connect(context.destination);
        bristles = context.createBuffer(1, Math.round(context.sampleRate * .15), context.sampleRate);
        const data = bristles.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
    }

    function tone(from, to, at, length, volume, wave = 'sine') {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(from, at);
      osc.frequency.exponentialRampToValueAtTime(to, at + length);
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + .009);
      gain.gain.exponentialRampToValueAtTime(.0001, at + length);
      osc.connect(gain).connect(bus);
      osc.start(at);
      osc.stop(at + length);
    }

    function brush(at) {
      const source = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      source.buffer = bristles;
      filter.type = 'bandpass';
      filter.Q.value = .85;
      filter.frequency.setValueAtTime(1750, at);
      filter.frequency.exponentialRampToValueAtTime(480, at + .13);
      gain.gain.setValueAtTime(.001, at);
      gain.gain.exponentialRampToValueAtTime(.15, at + .028);
      gain.gain.exponentialRampToValueAtTime(.001, at + .145);
      source.connect(filter).connect(gain).connect(bus);
      source.start(at);
    }

    function play(event, combo) {
      if (!context || context.state !== 'running' || muted) return;
      const at = context.currentTime;
      if (event === 'coat') {
        brush(at);
        const pitch = [349, 440, 523, 659, 784][Math.min(4, Math.max(0, combo - 1))];
        tone(pitch, pitch * .98, at + .028, .14, .075, 'triangle');
      } else if (event === 'charm') {
        tone(1318, 1290, at, .13, .105);
        tone(1976, 1960, at + .031, .27, .055);
      } else if (event === 'lamp') {
        tone(98, 210, at, .65, .075, 'triangle');
        tone(196, 410, at + .05, .56, .035);
      } else if (event === 'win') {
        [523, 659, 784, 1047, 1319].forEach((pitch, i) => {
          tone(pitch, pitch * .997, at + i * .072, .46, .085 - i * .009);
          tone(pitch * 2, pitch * 1.98, at + i * .072, .26, .023);
        });
      } else if (event === 'miss' || event === 'loss') {
        tone(318, 142, at, .19, .086, 'triangle');
      } else {
        tone(685, 460, at, .10, .075);
      }
    }

    function toggle() {
      muted = !muted;
      if (muted && bus) bus.gain.setValueAtTime(0, context.currentTime);
      if (!muted) {
        unlock();
        if (bus) bus.gain.setValueAtTime(.68, context.currentTime);
        play('select', 0);
      }
      return muted;
    }

    return { unlock, play, toggle };
  }

  return { create };
})();
