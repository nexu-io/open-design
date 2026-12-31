// Run from products/cloud with taskset -c <one available CPU> node scripts/benchmark-project-lint.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { isTextProjectPath } from '../shared/project-validation.ts';
import type { AuthContext } from '../src/contracts/auth.ts';
import { createMcpDomainPorts } from '../src/entrypoints/api.ts';
import { getBuiltinTemplateSource } from '../src/services/builtin-template-source.ts';
import { lintProjectInMemory } from '../src/studio/engine/lint-project.ts';
import { runProjectLint } from '../src/studio/engine/lint-runner.ts';
import { InMemoryVirtualProject } from '../src/studio/virtual-project-store.ts';

const welcome = await getBuiltinTemplateSource('openmotion-welcome');
assert.ok(welcome);
const files = welcome.files.filter(f => f.isProjectFile).map(f => ({
  ...f, isText: isTextProjectPath(f.path), blobScope: 'catalog' as const, updatedAt: new Date(0),
}));
const small = new InMemoryVirtualProject({
  projectId: 'welcome', projectName: '', revision: welcome.catalogVersion, files,
  textContents: new Map(files.filter(f => f.isText).map(f => [f.path, f.bytes!.toString('utf8')])),
});

function snapshot(projectId: string, textContents: Map<string, string>) {
  const files = [...textContents].map(([path, text]) => ({
    path, blobScope: 'workspace' as const, sha256: createHash('sha256').update(text).digest('hex'),
    sizeBytes: Buffer.byteLength(text), mimeType: 'text/plain', isText: true, updatedAt: new Date(0),
  }));
  return new InMemoryVirtualProject({ projectId, projectName: '', revision: projectId, files, textContents });
}

const three = await readFile('templates/game-kits/vendor/three.module.min.js', 'utf8');
assert.equal(Buffer.byteLength(three), 691648);
function scenes(count: number) {
  const texts = new Map([['index.html', '<html><body><div data-composition-id="root"></div></body></html>']]);
  if (!count) texts.set('three.js', three);
  for (let i = 0; i < 20; i++) {
    const ids = Array.from({ length: count / 20 }, (_, j) => `s${i}-a${j}`);
    const targets = ids.map(id => `<div id="${id}"></div>`).join('');
    const calls = ids.map((id, j) => `tl.to("#${id}", {opacity:1, x:${j}, y:20, duration:0.4, ease:"power2.out"}, ${j / 10});`).join('\n');
    const script = count ? `<script>const tl = gsap.timeline({paused:true});${calls}</script>` : '<script src="../three.js"></script>';
    texts.set(`compositions/${i}.html`, `<html><body><div data-composition-id="s${i}">${targets}</div>${script}</body></html>`);
  }
  return snapshot(count ? String(count) : 'three', texts);
}

const server = createServer((_req, res) => res.end('ping'));
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const ping = async () => assert.equal(await (await fetch('http://127.0.0.1:' + address.port)).text(), 'ping');

async function measure<T>(name: string, run: () => Promise<T>) {
  let done = false;
  let elapsed = 0;
  let longest = 0;
  let probes = 0;
  const start = performance.now();
  const result = Promise.resolve().then(run).finally(() => {
    elapsed = performance.now() - start;
    done = true;
  });
  do {
    const before = performance.now();
    await pause(10);
    await ping();
    longest = Math.max(longest, performance.now() - before - 10);
    probes++;
  } while (!done);
  console.log(name, 'total_ms', elapsed.toFixed(1), 'longest_ms', longest.toFixed(1), 'probes', probes);
  return result;
}

try {
  console.log(process.version, 'CPUs', availableParallelism());
  await ping();
  runProjectLint.warm();
  await pause(500);
  for (const project of [small, scenes(2000), scenes(4000), scenes(0),
    snapshot('inline', new Map([['index.html', '<script>' + 'var x = 1;'.padEnd(35).repeat(134000) + '</script>']]))]) {
    const { projectId, revision } = project;
    let loads = 0;
    const ports = createMcpDomainPorts({
      workspace: { getProject: async () => ({ revision, currentVersionId: null }) },
      files: {
        listFiles: async () => project.listFiles(),
        loadVirtualProject: async () => { loads++; return project; },
      },
    } as unknown as Parameters<typeof createMcpDomainPorts>[0]);
    const verify = () => ports.projects!.lintProject!({ workspaceId: 'benchmark' } as AuthContext, { projectId });
    const direct = await measure(projectId + ' direct', () => lintProjectInMemory(project));
    if (projectId === '2000') {
      const repeated = await measure(projectId + ' direct repeat', () => lintProjectInMemory(project));
      assert.deepEqual(repeated.diagnostics, direct.diagnostics);
    }
    const first = await measure(projectId + ' verify', verify);
    assert.deepEqual(first.diagnostics, direct.diagnostics);
    assert.deepEqual(await measure(projectId + ' repeat', verify), first);
    assert.equal(loads, 1);
  }
} finally {
  console.log('Process peak RSS (KiB)', process.resourceUsage().maxRSS);
  server.close();
}
