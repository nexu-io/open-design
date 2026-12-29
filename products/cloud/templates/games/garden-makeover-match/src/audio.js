// Ceramic taps, struck glass and a short plucked cadence for garden milestones.
export class GardenAudio {
  enabled = true;
  context = null;

  wake() {
    if (!this.enabled) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = .31;
        this.bus.connect(this.context.destination);
      }
      if (this.context.state === "suspended") this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  tone(note, delay, volume, length, color = "sine", decayTo = note) {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = color;
    osc.frequency.setValueAtTime(note, start);
    osc.frequency.exponentialRampToValueAtTime(decayTo, start + length);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .006);
    gain.gain.exponentialRampToValueAtTime(.0001, start + length);
    osc.connect(gain).connect(this.bus);
    osc.start(start);
    osc.stop(start + length + .01);
  }

  play(cue, accent = 0) {
    if (!this.enabled || this.context?.state !== "running") return;
    if (cue === "pick") {
      const base = 510 + accent * 22;
      this.tone(base, 0, .25, .09, "sine", base * .76);
      this.tone(base * 2.83, 0, .065, .037);
    } else if (cue === "match") {
      const notes = accent > 1 ? [587.33, 739.99, 880, 1174.66] : [523.25, 659.25, 783.99];
      notes.forEach((note, index) => {
        const delay = index * .038;
        this.tone(note, delay, .19, .32);
        this.tone(note * 2.01, delay, .055, .18);
      });
    } else if (cue === "deny" || cue === "loss") {
      this.tone(cue === "loss" ? 233 : 310, 0, .17, .17, "triangle", 160);
    } else {
      const notes = cue === "hint" ? [698.46, 880] : [392, 523.25, 659.25, 783.99, 1046.5];
      notes.forEach((note, index) => this.tone(note, index * .072, .13, .38, "triangle"));
    }
  }
}
