import type { RunnerTestCase, RunnerTestFile, RunnerTestSuite } from 'vitest';
import { VitestTestRunner } from 'vitest/runners';

const testsIn = (suite: RunnerTestSuite): RunnerTestCase[] => suite.tasks.flatMap(task => task.type === 'suite' ? testsIn(task) : task);

/** Skips the tests of other shards in a file that vitest.ci.config.ts divides. */
export default class extends VitestTestRunner {
  onCollected(files: RunnerTestFile[]) {
    const parts = JSON.parse(process.env.TEST_PARTS!) as Record<string, [string?, string?]>;
    for (const file of files) {
      const part = parts[file.filepath];
      if (!part) continue;
      const tests = testsIn(file);
      const [start, end] = part.map((title, side) => {
        if (title == null) return side ? tests.length : 0;
        const index = tests.findIndex(test => test.name === title);
        if (index < 0) throw new Error(`vitest.ci.config.ts cuts ${file.name} before a test that no longer exists: ${title}`);
        return index;
      });
      tests.forEach((test, index) => { if (index < start! || index >= end!) Object.assign(test, { mode: 'skip', result: { state: 'skip' } }); });
    }
  }
}
