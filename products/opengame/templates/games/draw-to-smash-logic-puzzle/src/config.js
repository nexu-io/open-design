(() => {
  const P = (x, y) => ({ x, y });
  const rail = (x, y, endX, endY = y, type = 'solid') => ({ a: P(x, y), b: P(endX, endY), type });
  const egg = (x, y, travel = 0, speed = 0) => ({ x, y, travel, speed });
  const level = (name, cue, eggs, rails, path, ink = 360) => ({ name, cue, eggs, rails, path, ink });

  window.DrawToSmash = {
    config: {
      width: 1280, height: 720, step: 1 / 120, gravity: 1380, dropTime: 3.8,
      radius: 12, eggRadius: 31, sample: 10, minImpact: 105,
      drawZone: { x: 176, y: 105, w: 928, h: 193 },
      colors: { ink: '#651b43', gold: '#ffbd50', coral: '#ef8158' },
      levels: [
        level('First Crack', 'Tap above the egg, or draw a short stroke.', [egg(640, 542)], [rail(517, 582, 763)], [P(640, 207)]),
        level('Double Yolk', 'Make one wide stroke that covers both eggs.', [egg(514, 542), egg(766, 542)], [rail(425, 582, 855)], [P(475, 210), P(803, 210)]),
        level('The Ledge', 'Slip past the upper ledge on its open side.', [egg(779, 548)], [rail(404, 368, 704), rail(698, 588, 865)], [P(768, 198), P(793, 198)]),
        level('Thread the Gap', 'Fit a compact shape between the two shelves.', [egg(640, 555)], [rail(339, 390, 595), rail(685, 390, 941), rail(563, 595, 717)], [P(640, 160), P(640, 250)]),
        level('Shell Slide', 'Drop onto the slope and slide into the egg.', [egg(775, 551)], [rail(465, 338, 747, 535, 'slick'), rail(705, 342, 879), rail(733, 591, 858)], [P(558, 214)]),
        level('Two Floors', 'Angle your stroke to reach both heights together.', [egg(533, 455), egg(756, 554)], [rail(451, 495, 585), rail(702, 594, 837)], [P(505, 144), P(788, 270)]),
        level('Spring Forward', 'Use the striped spring to hop over the step.', [egg(833, 518)], [rail(500, 518, 724, 541, 'spring'), rail(795, 351, 914), rail(752, 554, 908)], [P(665, 213)]),
        level('On the Move', 'Cover the track to catch the sliding egg.', [egg(640, 541, 115, 2.8)], [rail(461, 581, 819)], [P(515, 209), P(765, 209)], 280),
        level('Thin Bridge', 'Use the two tips of a tall arch on either side of the blocker.', [egg(496, 552), egg(784, 552)], [rail(571, 448, 709), rail(427, 592, 565), rail(715, 592, 853)], [P(496, 280), P(496, 114), P(784, 114), P(784, 280)], 650),
        level('Grand Slam', 'Reach all three eggs. The middle one sits higher.', [egg(472, 551), egg(640, 426), egg(808, 551)], [rail(399, 591, 530), rail(582, 466, 698), rail(750, 591, 881)], [P(455, 277), P(640, 139), P(825, 277)], 490)
      ]
    }
  };
})();
