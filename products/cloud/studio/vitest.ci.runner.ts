import type { RunnerTestCase, RunnerTestFile, RunnerTestSuite } from 'vitest';
import { VitestTestRunner } from 'vitest/runners';

const testsIn = (suite: RunnerTestSuite): RunnerTestCase[] => suite.tasks.flatMap(task => task.type === 'suite' ? testsIn(task) : task);

/** Skips the tests of other shards in a file that vitest.ci.config.ts divides. */
export default class extends VitestTestRunner {
  onCollected(files: RunnerTestFile[]) {
    const cuts = JSON.parse(process.env.TEST_CUTS!) as Record<string, string[]>;
    const parts = JSON.parse(process.env.TEST_PARTS!) as Record<string, [string?, string?]>;
    for (const file of files) {
      const titles = cuts[file.name];
      if (!titles) continue;
      const tests = testsIn(file);
      const at = titles.map(title => tests.filter(test => test.name === title).length === 1 ? tests.findIndex(test => test.name === title) : -1);
      if (at.some((index, cut) => index <= (at[cut - 1] ?? 0))) {
        throw new Error(`vitest.ci.config.ts cuts ${file.name} before tests that are missing, repeated or in another order: ${titles.join(' | ')}`);
      }
      const part = parts[file.filepath];
      if (!part) continue;
      const start = part[0] == null ? 0 : at[titles.indexOf(part[0])];
      const end = part[1] == null ? tests.length : at[titles.indexOf(part[1])];
      tests.forEach((test, index) => { if (index < start || index >= end) Object.assign(test, { mode: 'skip', result: { state: 'skip' } }); });
    }
  }
}
