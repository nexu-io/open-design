const DEGREES = [0, 3, 5, 7, 10, 12, 15, 17];

export class TileAudio {
  constructor(muted = false) {
    this.muted = muted;
  }

  unlock() {
    if (this.muted) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.ctx ??= new Audio();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // The puzzle stays playable when the browser denies audio.
    }
  }

  voice(time, from, to, duration, volume, wave = 'sine') {
    const { ctx } = this;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .008);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + duration + .012);
  }

  play(event, data = {}) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const note = (step, delay, duration = .19, loudness = .065) => {
      const hz = 261.63 * 2 ** (step / 12);
      this.voice(now + delay, hz, hz * .997, duration, loudness, 'triangle');
      this.voice(now + delay, hz * 2.76, hz * 2.67, .044, loudness * .28);
    };

    switch (event) {
      case 'pick': {
        const step = DEGREES[data.tile.kind];
        this.voice(now, 145, 75, .079, .092);
        note(step, .013, .12, .037);
        if (data.points) {
          const lift = Math.min(data.combo - 1, 5);
          [0, 5, 12].forEach((interval, i) => note(step + interval + lift, .20 + i * .057));
        }
        break;
      }
      case 'blocked': this.voice(now, 132, 92, .09, .085, 'triangle'); break;
      case 'shuffle':
        [0, 7, 3, 12, 7, 15].forEach((step, i) => note(step, i * .033, .11, .033));
        break;
      case 'undo': [12, 7, 0].forEach((step, i) => note(step, i * .045, .12, .044)); break;
      case 'start': [0, 3, 7].forEach((step, i) => note(step, i * .06, .15, .048)); break;
      case 'victory': [0, 3, 7, 12, 15].forEach((step, i) => note(step, .32 + i * .09, .33, .05)); break;
      case 'gameover': [7, 3, -5].forEach((step, i) => note(step, .1 + i * .13, .25, .045)); break;
    }
  }
}
