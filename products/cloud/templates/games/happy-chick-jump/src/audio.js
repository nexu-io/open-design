const victoryNotes = [523, 659, 784, 1047]

export function makeAudio() {
  let context, output, muted = false

  function unlock() {
    if (!context) {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      context = new Audio()
      output = context.createGain()
      output.gain.value = muted ? 0 : .38
      output.connect(context.destination)
    }
    if (context.state === 'suspended') context.resume().catch(() => {})
  }

  function tone(time, from, to, length, volume, shape = 'sine') {
    const osc = context.createOscillator()
    const env = context.createGain()
    osc.type = shape
    osc.frequency.setValueAtTime(from, time)
    osc.frequency.exponentialRampToValueAtTime(to, time + length)
    env.gain.setValueAtTime(.001, time)
    env.gain.exponentialRampToValueAtTime(volume, time + .012)
    env.gain.exponentialRampToValueAtTime(.001, time + length)
    osc.connect(env).connect(output)
    osc.start(time)
    osc.stop(time + length + .01)
  }

  function play(event, combo) {
    if (!context || muted) return
    const t = context.currentTime
    switch (event) {
      case 'hop':
        tone(t, 325, 550, .105, .17, 'triangle')
        tone(t + .044, 654, 780, .080, .07)
        break
      case 'seed': {
        const note = [660, 740, 830, 990, 1109][Math.min(4, Math.max(0, combo - 1))]
        tone(t, note, note * 1.011, .17, .20, 'triangle')
        tone(t + .046, note * 1.5, note * 1.5, .24, .12)
        break
      }
      case 'spring':
        tone(t, 130, 590, .21, .24, 'triangle')
        tone(t + .09, 500, 1280, .23, .14)
        break
      case 'bump':
        tone(t, 170, 73, .23, .22, 'triangle')
        tone(t, 224, 80, .13, .10)
        break
      case 'fall':
        tone(t, 445, 94, .48, .18, 'triangle')
        break
      case 'win':
        victoryNotes.forEach((note, i) => {
          tone(t + i * .12, note, note, .30, .21, 'triangle')
          tone(t + i * .12, note * 2, note * 2, .19, .08)
        })
        break
    }
  }

  return {
    unlock, play,
    mute(value) {
      muted = value
      if (context) output.gain.setTargetAtTime(value ? 0 : .38, context.currentTime, .025)
    },
  }
}
