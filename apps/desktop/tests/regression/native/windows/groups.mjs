// A shard can contain more than one group. Each group starts with the
// previous shell closed. Even a dead renderer cannot poison the next group.
const groups = [
  ['desktop', 'start desktop accessibility language menu'],
  ['caption', 'minimize maximize fullscreen close'],
  ['preferences', 'startup about'],
  ['clipboard', 'text contextText contextLink'],
  ['activation', 'single activationFixture'],
  ['picker', 'folder'],
  ['progress', 'jobProbe downloadProbe toastProbe'],
  ['recovery', 'crash'],
  ['export', 'diagnostics reserved'],
  ['gpu', 'gpuOption'],
  ['placement', 'bounds'],
  ['scale', 'scale125 scale150 scale200'],
  ['quit', 'quit'],
];

export function assign(cases, manual, index, total) {
  const tasks = groups.flatMap(([group, names], i) =>
    names.split(' ').map(name => ({ group, name, lane: i })));
  for (const [i, name] of Object.keys(manual).entries()) tasks.push({ name, group: 'manual', lane: i });
  if (tasks.length !== Object.keys(cases).length || new Set(tasks.map(t => t.name)).size !== tasks.length ||
    tasks.some(t => !Object.hasOwn(cases, t.name))) throw Error('Incomplete or overlapping Windows groups');
  return tasks.filter(t => t.lane % total === index - 1);
}
