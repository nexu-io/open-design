export const WIDTH = 400;
export const HEIGHT = 711;
export const MAX_DT = 0.05;
export const BLITZ_TRIES = 3;
export const ART = {
  ink: '#211b39', paper: '#fff4dc', pink: '#ff4f89', gold: '#ffca55',
  mint: '#a3f5c4', purple: '#b7a0ff', white: '#fffbee'
};
export const THEMES = {
  lilac: ['#c2a3f6', '#6b4baa', '#ffd077'],
  coral: ['#ffae93', '#b75065', '#ffe18b'],
  lagoon: ['#9de6d0', '#387d8c', '#ffcd83'],
  sky: ['#a7d9ff', '#5b68a8', '#ffc3df'],
  gold: ['#ffdb8e', '#ab6d73', '#abf0d2']
};

const clue = (id, name, art, x, y, scale = 1) => ({ id, name, art, x, y, scale });

export const LEVELS = [
  {
    title: 'The Loudest Sock', theme: 'lilac', set: 'studio',
    prompt: 'One of these things is louder than an alarm. Wake it up.',
    clues: [clue('clock', 'Alarm', 'clock', 96, 342), clue('sock', 'Sock', 'sock', 203, 345, 1.16), clue('plant', 'Cactus', 'plant', 302, 358)],
    steps: [{ tap: 'sock', hint: 'The sock is suspiciously puffed up.', effect: 'sock', note: 'The sock had a tiny foghorn in it.' }],
    punch: 'It’s been airing its complaints.'
  },
  {
    title: 'Breakfast Emergency', theme: 'gold', set: 'kitchen',
    prompt: 'The toast refuses to get out of bed. Give it a wake-up call.',
    clues: [clue('toast', 'Toast', 'toast', 207, 325, 1.32), clue('clock', 'Alarm', 'clock', 93, 416), clue('cup', 'Coffee', 'cup', 304, 416)],
    steps: [{ from: 'clock', to: 'toast', hint: 'Drag the ringing alarm onto the sleepy toast.', effect: 'toast', note: 'The toast popped right out of bed.' }],
    punch: 'Rise and brine. It hit the butter button.'
  },
  {
    title: 'Rain Check', theme: 'sky', set: 'rooftop',
    prompt: 'The cactus wants a drink. The rain cloud is stuck on silent.',
    clues: [clue('cloud', 'Cloud', 'cloud', 201, 285, 1.25), clue('plant', 'Cactus', 'plant', 214, 444, 1.16), clue('bell', 'Bell', 'bell', 88, 402), clue('cup', 'Coffee', 'cup', 310, 396, .85)],
    steps: [
      { from: 'bell', to: 'cloud', hint: 'Give the cloud a voice. Drag the bell onto it.', effect: 'cloud', note: 'Thunder is back on.' },
      { from: 'cloud', to: 'plant', hint: 'Move the noisy cloud over the thirsty cactus.', effect: 'plant', note: 'The cactus ordered a downpour.' }
    ],
    punch: 'One sparkling water, extra dramatic.'
  },
  {
    title: 'The Moon’s Alibi', theme: 'lagoon', set: 'space',
    prompt: 'One small step for a shoe. Find out what the moon is hiding.',
    clues: [clue('moon', 'Moon', 'moon', 219, 283, 1.32), clue('boot', 'Boot', 'boot', 94, 414), clue('cheese', 'Cheese', 'cheese', 301, 405)],
    steps: [
      { from: 'boot', to: 'moon', hint: 'Leave a boot print on the moon.', effect: 'moon', note: 'A zipper appeared in the footprint.' },
      { tap: 'moon', hint: 'Tap the zipper on the moon.', effect: 'moon', note: 'A giant wedge of cheese was inside.' }
    ],
    punch: 'The moon was wearing the cheese as a disguise.'
  },
  {
    title: 'Deadpan Detective', theme: 'coral', set: 'studio',
    prompt: 'The frog saw who stole lunch. It only talks off camera.',
    clues: [clue('frog', 'Frog', 'frog', 204, 331, 1.32), clue('camera', 'Camera', 'camera', 303, 380), clue('hat', 'Hat', 'hat', 93, 379)],
    steps: [
      { from: 'hat', to: 'camera', hint: 'Use the hat to cover the camera lens.', effect: 'camera', note: 'The camera is now filming hat.' },
      { tap: 'frog', hint: 'Tap the frog when the lens is covered.', effect: 'frog', note: 'The frog confessed with its mouth full.' }
    ],
    punch: 'The witness ate the evidence.'
  },
  {
    title: 'Snack Credentials', theme: 'gold', set: 'kitchen',
    prompt: 'The fridge only opens for staff. Get the cheese hired.',
    clues: [clue('fridge', 'Fridge', 'fridge', 263, 319, 1.34), clue('cheese', 'Cheese', 'cheese', 104, 422), clue('badge', 'Blank badge', 'badge', 204, 442), clue('pen', 'Pen', 'pen', 306, 446, .85)],
    steps: [
      { from: 'pen', to: 'badge', hint: 'Sign the blank badge with the pen.', effect: 'badge', note: 'One official badge, zero background checks.' },
      { from: 'badge', to: 'cheese', hint: 'Pin the signed badge to the cheese.', effect: 'cheese', note: 'Meet the new head of dairy.' },
      { from: 'cheese', to: 'fridge', hint: 'Send the cheese to its first shift.', effect: 'fridge', note: 'The fridge granted access.' }
    ],
    punch: 'It got promoted to grated manager.'
  },
  {
    title: 'Technical Support', theme: 'lagoon', set: 'rooftop',
    prompt: 'The robot froze during its weather report. Reboot it literally.',
    clues: [clue('robot', 'Robot', 'robot', 199, 323, 1.42), clue('boot', 'Boot', 'boot', 92, 427), clue('cloud', 'Cloud', 'cloud', 304, 374, .91), clue('bell', 'Bell', 'bell', 306, 462, .84)],
    steps: [
      { from: 'boot', to: 'robot', hint: 'Put the boot on the robot.', effect: 'robot', note: 'It can walk again, but still needs a forecast.' },
      { from: 'cloud', to: 'robot', hint: 'Upload the whole cloud to the robot.', effect: 'robot', note: 'Forecast loaded. The robot is buffering thunder.' },
      { from: 'bell', to: 'robot', hint: 'Give the robot the bell to finish its report.', effect: 'robot', note: 'DING. Weather successfully installed.' }
    ],
    punch: 'Today’s forecast is mostly shoes.'
  },
  {
    title: 'Reverse Portrait', theme: 'lilac', set: 'studio',
    prompt: 'Get a photo of the mirror’s secret identity. It hates cameras.',
    clues: [clue('mirror', 'Mirror', 'mirror', 210, 294, 1.26), clue('hat', 'Hat', 'hat', 98, 395), clue('camera', 'Camera', 'camera', 286, 432), clue('frog', 'Frog', 'frog', 186, 439, .88)],
    steps: [
      { from: 'hat', to: 'camera', hint: 'Disguise the camera under the hat.', effect: 'camera', note: 'The camera is now legally a hat.' },
      { from: 'frog', to: 'mirror', hint: 'Give the mirror a frog to look at.', effect: 'mirror', note: 'The mirror let its guard down.' },
      { from: 'camera', to: 'mirror', hint: 'Bring the disguised camera to the mirror.', effect: 'mirror', note: 'You caught the mirror making a face.' }
    ],
    punch: 'It was a self-portrait of a frog all along.'
  },
  {
    title: 'Space Delivery', theme: 'sky', set: 'space',
    prompt: 'Make a delivery to the moon. It only ordered zero-gravity toast.',
    clues: [clue('moon', 'Moon', 'deliveryMoon', 268, 274, 1.12), clue('rocket', 'Rocket', 'rocket', 179, 373, 1.12), clue('toast', 'Toast', 'toast', 87, 439), clue('cup', 'Coffee', 'cup', 303, 442), clue('bell', 'Bell', 'bell', 85, 282, .9)],
    steps: [
      { from: 'cup', to: 'rocket', hint: 'The rocket runs on coffee. Refuel it.', effect: 'rocket', note: 'The rocket is fully caffeinated.' },
      { from: 'toast', to: 'rocket', hint: 'Load the toast into the rocket.', effect: 'rocket', note: 'The toast is buckled in.' },
      { from: 'rocket', to: 'moon', hint: 'Drag the loaded rocket to the moon.', effect: 'moon', note: 'Delivery landed. No tip yet.' },
      { from: 'bell', to: 'moon', hint: 'Ring the moon’s doorbell.', effect: 'moon', note: 'The moon accepted the delivery.' }
    ],
    punch: 'Five stars. No atmosphere.'
  },
  {
    title: 'The Final Punchline', theme: 'coral', set: 'studio',
    prompt: 'The robot forgot the joke. Rebuild its act and ring in the finale.',
    clues: [clue('robot', 'Robot', 'stageRobot', 213, 295, 1.25), clue('badge', 'Cue card', 'badge', 103, 404), clue('pen', 'Pen', 'pen', 304, 317), clue('hat', 'Hat', 'hat', 203, 447), clue('bell', 'Bell', 'bell', 306, 435)],
    steps: [
      { from: 'pen', to: 'badge', hint: 'Write a joke on the cue card with the pen.', effect: 'badge', note: 'You wrote a joke about a broken pencil.' },
      { from: 'badge', to: 'robot', hint: 'Give the written cue card to the robot.', effect: 'robot', note: 'The robot memorized the setup.' },
      { from: 'hat', to: 'robot', hint: 'Dress the robot for the stage.', effect: 'robot', note: 'The robot is ready for its close-up.' },
      { from: 'bell', to: 'robot', hint: 'Ring the bell to bring the robot onstage.', effect: 'robot', note: 'The robot delivered a perfect deadpan.' }
    ],
    punch: 'The broken pencil joke was pointless.'
  }
];
