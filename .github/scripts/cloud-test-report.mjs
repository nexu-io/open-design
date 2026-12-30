// Lists the products/cloud tests that fail here but not on `next`.
// usage: cloud-test-report.mjs <results dir> <expected result files> <failures file>
// The failures file holds the failures on next, if known, and is replaced with the current ones.
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [dir, expected, failuresFile] = process.argv.slice(2);
// A job that was cut off leaves an unfinished file, which counts as missing.
const reports = readdirSync(dir, { recursive: true }).filter(file => file.endsWith('.xml'))
  .map(file => readFileSync(path.join(dir, file), 'utf8')).filter(xml => xml.includes('<testcase') && xml.trimEnd().endsWith('</testsuites>'));
const entities = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const attribute = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]
  .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (_, hex, decimal, named) =>
    named ? entities[named] ?? '' : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal))) ?? '';

const baseline = existsSync(failuresFile) ? new Set(readFileSync(failuresFile, 'utf8').split('\n').filter(Boolean)) : null;
let total = 0;
const failures = new Map();
const seconds = new Map();
for (const xml of reports) {
  // Vitest names the test file in classname, Node in file. Both nest <failure> in <testcase>.
  for (const [, tag, body] of xml.matchAll(/<testcase((?:\s[\w-]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    if (body?.includes('<skipped')) continue;
    total += 1;
    const source = (attribute(tag, 'file') || `studio/${attribute(tag, 'classname')}`).replace(/^.*\/products\/cloud\//, '');
    seconds.set(source, (seconds.get(source) ?? 0) + Number(attribute(tag, 'time')));
    const failure = /<failure[^>]*>/.exec(body ?? '')?.[0];
    if (failure) failures.set(`${source} › ${attribute(tag, 'name')}`.replace(/\s+/g, ' '), attribute(failure, 'message').replace(/\s+/g, ' ').slice(0, 200));
  }
}
writeFileSync(failuresFile, [...failures.keys()].sort().join('\n'));

const missing = Number(expected) - reports.length;
const added = [...failures].filter(([name]) => !baseline?.has(name));
const lines = [
  !baseline ? `### ${failures.size} failing, no result from next to compare with`
    : added.length ? `### ${added.length} tests fail here but not on next` : '### No new test failures',
  '', `${total} tests, ${failures.size} failing${baseline ? `, ${baseline.size} failing on next` : ''}.`,
  ...(missing > 0 ? ['', `**${missing} of ${expected} jobs left no results.** See their logs.`] : []),
  ...(added.length ? ['', '```', ...added.slice(0, 200).flatMap(([name, message]) => [name, ...(message ? [`    ${message}`] : [])]), '```'] : []),
  '', '<details><summary>Slowest files</summary>', '', '```',
  ...[...seconds].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, time]) => `${time.toFixed(0).padStart(5)} s  ${name}`),
  '```', '</details>',
];
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
if (missing > 0 || (baseline && added.length)) process.exitCode = 1;
