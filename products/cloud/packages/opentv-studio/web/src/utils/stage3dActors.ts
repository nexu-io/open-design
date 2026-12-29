import type { Stage3DActor } from '../../../../../packages/opentv-shared/types.ts';

// Stagger the rows inside the room. Slots are more than twice the clearance
// apart, so each actor can block at most one slot, even after a manual move.
const CLEARANCE = 0.8;
const STAGE_SLOTS = [
  [-1.25, -0.2], [1.45, -0.2],
  [-2.2, -1.6], [0.6, -1.6], [2.3, -1.6],
  [-2.2, 1.2], [-0.35, 1.2], [2.3, 1.2],
] as const;
export const STAGE_ACTOR_LIMIT = STAGE_SLOTS.length;

export const ACTOR_SWATCH_COLORS = [
  '#22d3ee',
  '#fb7185',
  '#f5b942',
  '#a78bfa',
  '#34d399',
  '#fb923c',
];

export function resolveStageActors(actors: Stage3DActor[] | undefined, actorLabel: string): Stage3DActor[] {
  if (Array.isArray(actors) && actors.length) return actors;
  return [
    {
      id: 'actor-a',
      label: `${actorLabel} A`,
      color: ACTOR_SWATCH_COLORS[0],
      position: [-0.8, 0, 0.3],
      rotationY: 0.4,
      rotation: [0, 0.4, 0],
      height: 1.72,
      posePreset: 'dialogue',
    },
    {
      id: 'actor-b',
      label: `${actorLabel} B`,
      color: ACTOR_SWATCH_COLORS[1],
      position: [0.8, 0, -0.3],
      rotationY: -2.6,
      rotation: [0, -2.6, 0],
      height: 1.7,
      posePreset: 'dialogue',
    },
  ];
}

function nextPosition(actors: Stage3DActor[]): Stage3DActor['position'] | null {
  for (const [x, z] of STAGE_SLOTS) {
    const occupied = actors.some(({ position }) =>
      Array.isArray(position) && position.length === 3 && position.every(Number.isFinite) &&
      Math.hypot(position[0] - x, position[2] - z) < CLEARANCE,
    );
    if (!occupied) return [x, 0, z];
  }
  return null;
}

export function createStageActor(actors: Stage3DActor[], label: string, rotationY: number): Stage3DActor | null {
  if (actors.length >= STAGE_ACTOR_LIMIT) return null;
  const position = nextPosition(actors);
  if (!position) return null;
  const used = new Set(actors.map(actor => actor.label?.split(' ').at(-1)));
  const index = STAGE_SLOTS.findIndex((_, i) => !used.has(String.fromCharCode(65 + i)));
  return {
    id: `actor-${crypto.randomUUID?.() ?? Date.now().toString(36)}`,
    label: `${label} ${String.fromCharCode(65 + index)}`,
    color: ACTOR_SWATCH_COLORS[index % ACTOR_SWATCH_COLORS.length],
    position,
    rotationY,
    rotation: [0, rotationY, 0],
    height: 1.72,
    posePreset: 'idle',
  };
}
