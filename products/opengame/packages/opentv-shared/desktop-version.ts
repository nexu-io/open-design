export const releaseTag = /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/;

export function versionOf(tag: string) {
  if (!releaseTag.test(tag)) throw new Error('Invalid release tag');
  return tag.replace(/^v/, '');
}

// Compare the release tag format accepted by versionOf, including numeric
// prerelease identifiers (test.10 follows test.9). Publication dates can
// change when a maintainer republishes an older version.
export function compareVersions(left: string, right: string) {
  const parts = (tag: string) => versionOf(tag).replace('-', '.').split('.');
  const a = parts(left);
  const b = parts(right);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    // A final version outranks prereleases. Otherwise a longer suffix wins.
    if (a[i] === undefined) return i === 3 ? 1 : -1;
    if (b[i] === undefined) return i === 3 ? -1 : 1;
    const numericA = /^\d+$/.test(a[i]);
    const numericB = /^\d+$/.test(b[i]);
    if (numericA !== numericB) return numericA ? -1 : 1;
    if (!numericA) return a[i] < b[i] ? -1 : 1;
    const diff = BigInt(a[i]) - BigInt(b[i]);
    if (diff !== 0n) return diff < 0n ? -1 : 1;
  }
  return 0;
}
