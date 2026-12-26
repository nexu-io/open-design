// Emit only counts and verdicts. Raw network events stay on the disposable VM.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.env.RUNNER_TEMP, 'win-results');
function rows(name) {
  const file = join(dir, name + '.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : [];
}
const receive = rows('receive');
const signed = receive[0]?.signed;
const controller = rows('controller');
const summary = [];
function check(name, pass, stats = {}) {
  summary.push({ name, pass: !!pass, ...stats });
}
check('packages', receive.filter(r => r.publisherMatched && r.signature === 'Valid').length === 2 &&
  receive.some(r => r.version === (signed ? 4 : 3)) && receive.some(r => r.version === 3));
for (const scenario of ['fresh', 'upgrade', 'standard', 'network']) {
  const data = rows(scenario);
  const chinese = scenario === 'fresh' || scenario === 'upgrade';
  const identity = data.some(r => r.admin === false && r.ownTemp && r.ownProfile && r.session > 0 &&
    r.chinese === chinese) && data.some(r => r.interactive === true);
  const complete = controller.some(r => r.scenario === scenario && r.code === 0) &&
    data.some(r => r.visible && r.profile) && data.some(r => r.uninstalled && r.profileRetained) &&
    data.some(r => r.links === 2 && r.registration === '1.0.0-beta.' + (signed ? 4 : 3)) &&
    (scenario === 'fresh' || scenario === 'network' || data.some(r => r.settingRetained && r.upgraded === signed));
  const baselineBlocked = chinese && data.some(r => r.package === (scenario === 'fresh' ? 'target' : 'base') && r.code === 1);
  const notTested = scenario === 'upgrade' && identity && baselineBlocked &&
    data.some(r => r.notTested === 'chinese-upgrade' && r.reason === 'beta3-install-failed');
  check(scenario, identity && complete, { complete, baselineBlocked, notTested,
    expectedInRehearsal: signed === false && identity && baselineBlocked });
}
const samples = rows('network');
for (const mode of ['offline', 'refused', 'draft']) {
  const tests = samples.filter(r => r.exit === mode && r.iteration);
  const network = samples.filter(r => r.mode === mode && r.iteration);
  const exits = tests.filter(r => r.code === 0 && r.remaining === 0 && r.dialogs <= 1 && r.ms < 12000);
  const proof = mode === 'refused' ?
    network.filter(r => r.studio && r.loopback && r.netErrors.includes(-102)).length :
    controller.filter(r => r.mode === mode && r.wfp5157 > 0).length;
  const drafted = mode !== 'draft' || (samples.filter(r => r.draft === 1).length === 10 &&
    samples.filter(r => r.reloadDialogs !== undefined && r.reloadDialogs <= 1).length === 10);
  check(mode, tests.length === 10 && network.length === 10 &&
    Array.from({length: 10}, (_, i) => i+1).every(i =>
      tests.some(r => r.iteration === i) && network.some(r => r.iteration === i)) &&
    exits.length === 10 && proof === 10 && drafted, {
    samples: tests.length, exits: exits.length, proof, dialogs: tests.map(r => r.dialogs),
    remaining650ms: tests.filter(r => r.remaining).map(r => r.iteration),
    remainingLater: samples.filter(r => r.recheck === mode && r.remaining).map(r => r.iteration),
    maxMs: Math.max(0, ...tests.map(r => r.ms)),
  });
}
check('cleanup', rows('cleanup').some(r => r.networkRestored && r.packagesRemoved && r.workRemoved));
const progress = rows('progress');
summary.push({
  name: 'taskbar', optional: true,
  status: progress.some(r => r.evidenceReady) ? 'inspect-icon-frames' : 'not-verified',
  reason: progress.find(r => r.failed || r.notTested)?.failed ?? progress.find(r => r.notTested)?.notTested,
  forwarded: progress.find(r => r.proxyRestored)?.forwarded,
  saved: progress.some(r => r.saved), expectedImage: progress.some(r => r.expectedImage),
});
const lines = summary.map(r => JSON.stringify(r)).join('\n') + '\n';
writeFileSync(join(dir, 'summary.jsonl'), lines);
console.log(lines);
if (summary.some(r => !r.optional && !r.pass && !r.expectedInRehearsal && !r.notTested)) process.exitCode = 1;
