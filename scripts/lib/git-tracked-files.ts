import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Working-tree directories, relative to `directory`, that hold no git-tracked
 * file according to the repository that contains `directory`.
 *
 * Such a directory is a leftover rather than a repository boundary: usually an
 * ignored `node_modules` or `dist` that survived an upstream change removing
 * the package, because git never tracked it in the first place. Layout checks
 * skip these and name them in their passing line, so a stale directory stops
 * reporting as a missing manifest while the leftover stays visible.
 *
 * When git cannot answer (git missing, `directory` outside a repository), the
 * result is empty and every directory is treated as tracked, which keeps the
 * strict check. A directory that was never `git add`-ed is reported here too;
 * CI runs on committed content, where it is checked.
 */
export async function findDirectoriesWithoutTrackedFiles(
  directory: string,
  directories: readonly string[],
): Promise<Set<string>> {
  const untracked = new Set(directories);
  if (untracked.size === 0) return untracked;

  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("git", ["ls-files", "-z", "--", ...directories], {
      cwd: directory,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }));
  } catch {
    return new Set();
  }

  for (const file of stdout.split("\0")) {
    if (!file) continue;
    for (const directory of untracked) {
      if (file === directory || file.startsWith(`${directory}/`)) untracked.delete(directory);
    }
  }
  return untracked;
}
