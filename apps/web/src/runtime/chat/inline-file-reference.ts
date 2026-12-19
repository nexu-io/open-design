/** Resolve literal inline code against the current project's file inventory. */
export function matchInlineFileReference(
  reference: string,
  projectFileNames: ReadonlySet<string>,
): string[] {
  const path = reference.replace(/^\.\//, '');
  if (projectFileNames.has(path)) return [path];

  // A reference with a directory names a specific path. A basename alone
  // can point to any directory, so return every candidate for disambiguation.
  if (reference.includes('/') || reference.includes('\\')) return [];

  const suffix = `/${reference}`;
  const matches: string[] = [];
  for (const name of projectFileNames) {
    if (name.endsWith(suffix)) matches.push(name);
  }
  return matches.sort();
}
