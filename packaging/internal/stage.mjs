import { cpSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function stage(root, app, version) {
  const desktop = join(root, 'apps/desktop');
  const manifest = JSON.parse(readFileSync(join(desktop, 'package.json')));
  if (manifest.main !== 'dist/electron.js' || manifest.devDependencies?.electron !== version) {
    throw Error('Expected the pinned desktop Electron entry');
  }
  const copy = (from, to) => cpSync(from, to, {
    recursive: true, errorOnExist: true, force: false,
    filter: file => !file.endsWith('.map') && !file.endsWith('.ts'),
  });
  copy(join(desktop, 'dist'), join(app, 'dist'));
  copy(join(desktop, 'distributions'), join(app, 'distributions'));
  for (const name of ['bridge-contract', 'desktop-core', 'desktop-adapters']) {
    const pkg = join(root, 'packages', name);
    const dest = join(app, 'node_modules/@open-design', name);
    copy(join(pkg, 'dist'), join(dest, 'dist'));
    copy(join(pkg, 'package.json'), join(dest, 'package.json'));
  }
  copy(realpathSync(join(desktop, 'node_modules/zod')), join(app, 'node_modules/zod'));
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: 'open-design-internal', productName: 'Open Design Internal', type: 'module',
    version: manifest.version, main: 'internal.cjs',
  }));
}
