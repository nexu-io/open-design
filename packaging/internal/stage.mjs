import { teamModule, publicModule } from './cloud-build.mjs';
import { indexScripts } from './symbols.mjs';
import { parseDesktopDsn } from '../../packages/desktop-adapters/src/telemetry/destination.ts';
import { internalName, packageName } from '../../apps/desktop/src/next-identity.ts';
import { cpSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';

const manifest = dir => JSON.parse(readFileSync(join(dir, 'package.json')));
const copy = (from, to, excludedFile) => cpSync(from, to, {
  recursive: true, errorOnExist: true, force: false,
  filter: file => file !== excludedFile && !/\.(?:map|[cm]?ts)$/.test(file) && !['demo.js', 'node_modules'].includes(basename(file)),
});

// Both channels keep the same OS identity. Never infer consent from app.name.
// Each protected packaging step supplies only its own public ingest input.
export function reportingInput({ GITHUB_REF, OD_BETA_DESKTOP_SENTRY_DSN, OD_TEST_DESKTOP_SENTRY_DSN }) {
  if (GITHUB_REF === 'refs/heads/next-beta-publish') return { channel: 'beta', dsn: OD_BETA_DESKTOP_SENTRY_DSN };
  return { channel: 'test', dsn: OD_TEST_DESKTOP_SENTRY_DSN };
}

export function stage(root, app, version, reportingDsn, channel = 'test', team = false) {
  const desktop = join(root, 'apps/desktop');
  const shell = manifest(desktop);
  if (shell.main !== 'dist/electron.js' || shell.devDependencies?.electron !== version ||
      !existsSync(join(desktop, shell.main))) throw Error('Expected the current desktop Electron entry');
  // The generic bridge factory is not a shipping preload. Keep the isolated UI scripts.
  copy(join(desktop, 'dist'), join(app, 'dist'), join(desktop, 'dist/preload.js'));
  if (team && channel !== 'test') throw Error('Cannot switch cloud environments in a release build');
  writeFileSync(join(app, 'dist/cloud-build.js'), team === true ? teamModule : publicModule);
  copy(join(desktop, 'distributions'), join(app, 'distributions'));

  // Follow pnpm's installed links from each owner, never through the output tree.
  // Refuse conflicting resolutions rather than silently flatten incompatible versions.
  const installed = new Map();
  function visit(owner) {
    const pkg = manifest(owner);
    const required = { ...pkg.dependencies, ...pkg.peerDependencies };
    const resolver = createRequire(join(owner, 'package.json'));
    for (const name of Object.keys({ ...required, ...pkg.optionalDependencies })) {
      if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name)) throw Error('Invalid dependency name');
      const found = resolver.resolve.paths(name)?.map(path => join(path, name))
        .find(path => existsSync(join(path, 'package.json')));
      if (!found && (pkg.optionalDependencies?.[name] || pkg.peerDependenciesMeta?.[name]?.optional)) continue;
      if (!found) throw Error('Missing production dependency: ' + name);
      const source = realpathSync(found);
      if (installed.get(name) === source) continue;
      if (installed.has(name)) throw Error('Conflicting production dependency: ' + name);
      installed.set(name, source);
      const dest = join(app, 'node_modules', name);
      if (name.startsWith('@open-design/')) {
        copy(join(source, 'dist'), join(dest, 'dist'));
        copy(join(source, 'package.json'), join(dest, 'package.json'));
      } else copy(source, dest);
      const output = manifest(dest);
      const entry = output.exports?.['.']?.import ?? output.main;
      if (typeof entry === 'string' && !existsSync(join(dest, entry))) throw Error('Missing entry: ' + name);
      visit(source);
    }
  }
  visit(desktop);
  if ((channel === 'test' || channel === 'beta') && parseDesktopDsn(reportingDsn)) {
    indexScripts(root, app);
    const config = join(app, 'node_modules/@open-design/desktop-adapters/dist/telemetry/build-destination.js');
    writeFileSync(config, 'export const desktopDsn = ' + JSON.stringify(reportingDsn) + ';\n' +
      'export const reportingChannel = ' + JSON.stringify(channel) + ';\n');
  }
  // dist/legacy/index.js resolves four parents up inside the flattened package tree.
  copy(join(root, 'contracts/legacy-handoff-v1.json'), join(app, 'node_modules/contracts/legacy-handoff-v1.json'));
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: packageName, productName: internalName, type: 'module',
    version: shell.version, main: 'internal.mjs', dependencies: shell.dependencies,
  }));
}
