import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { archivePathspecs, difference, scan, summarize } from '../scripts/ui-metrics.ts';
import { classifyStyle } from '../scripts/ui-style-metrics.ts';

function setupDesignSystemFixture(dir: string) {
  const tokens = 'packages/design-system/';
  for (const file of ['tokens.css', 'studio/tokens.css', 'material.css', 'tailwind.css', 'studio/palette-reset.css', 'studio/theme.css']) {
    mkdirSync(path.dirname(path.join(dir, tokens, file)), { recursive: true });
    cpSync(new URL('../' + tokens + file, import.meta.url), path.join(dir, tokens, file));
  }
}

function makeWriter(dir: string) {
  return (file: string, content: string) => {
    const absolute = path.join(dir, file);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  };
}

function writeFullNpmOduiFixture(write: (file: string, content: string) => void) {
  const items = [
    { name: 'button', import: 'open-design-ui/button', export: 'Button' },
    { name: 'icon-button', import: 'open-design-ui/icon-button', export: 'IconButton' },
    { name: 'slider', import: 'open-design-ui/slider', export: 'Slider' },
    { name: 'bend-slider', import: 'open-design-ui/bend-slider', export: 'BendSlider' },
    { name: 'input', import: 'open-design-ui/input', export: 'Input' },
    { name: 'input-number', import: 'open-design-ui/input-number', export: 'InputNumber' },
    { name: 'checkbox', import: 'open-design-ui/checkbox', export: 'Checkbox' },
    { name: 'modal', import: 'open-design-ui/modal', export: 'Modal' },
    { name: 'tabs', import: 'open-design-ui/tabs', export: 'Tabs' },
    { name: 'tabs-sliding', import: 'open-design-ui/tabs-sliding', export: 'TabsSliding' },
    { name: 'popover', import: 'open-design-ui/popover', export: 'Popover' },
    { name: 'tooltip', import: 'open-design-ui/tooltip', export: 'Tooltip' },
    { name: 'dropdown', import: 'open-design-ui/dropdown', export: 'Dropdown' },
    { name: 'context-menu', import: 'open-design-ui/context-menu', export: 'ContextMenu' },
    { name: 'menu', import: 'open-design-ui/menu', export: 'Menu' },
    { name: 'rail-recent-menu', import: 'open-design-ui/rail-recent-menu', export: 'RailRecentMenu' },
    { name: 'divider', import: 'open-design-ui/divider', export: 'Divider' },
    { name: 'alert', import: 'open-design-ui/alert', export: 'Alert' },
  ];
  const exportsMap: Record<string, { types: string; import: string }> = {
    '.': { types: './dist/index.d.ts', import: './dist/index.js' },
  };
  const barrelLines: string[] = [];
  for (const item of items) {
    exportsMap[`./${item.name}`] = { types: `./dist/${item.name}.d.ts`, import: `./dist/${item.name}.js` };
    write(
      `node_modules/open-design-ui/dist/${item.name}.d.ts`,
      `export declare const ${item.export}: (props: Record<string, unknown>) => unknown;\n`,
    );
    barrelLines.push(`export { ${item.export} } from './${item.name}.js';`);
  }
  write('node_modules/open-design-ui/dist/index.d.ts', barrelLines.join('\n') + '\n');
  write('node_modules/open-design-ui/package.json', JSON.stringify({ name: 'open-design-ui', exports: exportsMap }));
  write('node_modules/open-design-ui/registry.json', JSON.stringify({ items }));
}

test('CSS literals, token fallbacks, mixed values and runtime references', () => {
  const tokens = new Set(['--motion-fg', '--motion-space-4']);
  for (const [key, value, expected] of [
    ['padding', '0 auto', 'standard'], ['padding', 'calc(var(--motion-space-4) * 2)', 'standard'],
    ['font-size', 'var(--local)', 'unknown'], ['left', '9px', undefined], ['border', '1px solid', undefined],
    ['border', '1px solid var(--motion-fg)', 'standard'], ['color', 'var(--motion-fg, salmon)', 'detached'],
    ['background', 'var(--motion-fg, #fff)', 'detached'], ['padding', 'var(--motion-space-4) 7px', 'detached'],
  ]) assert.equal(classifyStyle(key!, value!, tokens), expected, key + ' ' + value);
});

test('adoption follows import identity; deltas preserve duplicates and ignore line shifts', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  setupDesignSystemFixture(dir);
  const source = 'packages/open-design-ui/button.tsx';
  write(source, 'export function Button() { return <button/> }');
  write('packages/open-design-ui/registry.json', JSON.stringify({ items: [{ source, export: 'Button' }] }));
  write('studio/src/ui.ts', "export {Button as Action} from 'open-design-ui/button'");
  write('studio/src/demo.test.tsx', 'export const fixture = <button/>');
  write('studio/src/components/ComponentInspector.tsx', 'export const inspector = <button/>');
  write('web/demo.css', '.card { color:var(--motion-surface); border-radius:9px }');
  write('mcp-ui/cards/build/bundle.css', '.compiled { color: #abc }');
  write('mcp-ui/cards/app.css', '.card { padding: var(--motion-space-4) }');
  const demo = [
    "import * as UI from './ui'; import {Action as A} from './ui';",
    'function Button() {return null;}',
    'export function Demo(){return <><UI.Action/><A/><Button/>',
    '<button role="tab"/><input type={"range"}/>',
    '<div className="text-[11px] gap-2 text-[11px]" style={{color:customColor,padding:7,left:11}}/>',
    '<svg><path className="text-[72px]" /></svg></>}',
  ].join('\n');
  write('studio/src/demo.tsx', demo);
  const before = await scan(dir);
  assert.deepEqual(summarize(before).coverage, { hits: 2, total: 4, percent: 50 });
  assert.deepEqual(summarize(before).enforcedCoverage, { hits: 2, total: 4, percent: 50 });
  assert.equal(before.filter(site => site.value === 'text-[11px]' && site.status === 'detached' && site.line === 5).length, 2);
  assert.ok(before.some(site => site.value === 'gap-2' && site.status === 'standard'));
  assert.ok(before.some(site => site.value === 'padding: 7' && site.status === 'detached'));
  assert.ok(before.some(site => site.value === 'color: customColor' && site.status === 'unknown'));
  assert.ok(!before.some(site => site.value.includes('72px')));
  assert.ok(before.some(site => site.status === 'specialized native'));
  assert.ok(!before.some(site => site.file.includes('/build/')));
  write('studio/src/demo.tsx', '\n' + demo.replace('text-[11px] gap-2', 'gap-2').replace('<button role="tab"/>', '<A/>'));
  const after = await scan(dir);
  assert.deepEqual(difference(before, after).map(site => site.value).sort(), ['button role=tab', 'text-[11px]']);
  assert.deepEqual(difference(after, before).map(site => site.value), ['Button']);
  assert.equal(summarize(after).coverage.percent, 75);
  write('studio/src/demo.tsx', '<><button onClick={() => save()} /><button onClick={event => sample(event.clientX)} /></>');
  assert.deepEqual((await scan(dir)).filter(site => site.kind === 'control').map(site => site.status),
    ['native migration candidate', 'native to review']);
});

test('adoption resolves shared controls from installed open-design-ui npm package', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-npm-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  setupDesignSystemFixture(dir);
  write('node_modules/open-design-ui/package.json', JSON.stringify({
    name: 'open-design-ui',
    exports: {
      './button': { types: './dist/button.d.ts', import: './dist/button.js' },
      './icon-button': { types: './dist/icon-button.d.ts', import: './dist/icon-button.js' },
      './slider': { types: './dist/slider.d.ts', import: './dist/slider.js' },
    },
  }));
  write('node_modules/open-design-ui/registry.json', JSON.stringify({
    items: [
      { name: 'button', import: 'open-design-ui/button', export: 'Button' },
      { name: 'icon-button', import: 'open-design-ui/icon-button', export: 'IconButton' },
      { name: 'slider', import: 'open-design-ui/slider', export: 'Slider' },
    ],
  }));
  write('node_modules/open-design-ui/dist/button.d.ts', 'export declare const Button: (props: Record<string, unknown>) => unknown;');
  write('node_modules/open-design-ui/dist/icon-button.d.ts', 'export declare const IconButton: (props: Record<string, unknown>) => unknown;');
  write('node_modules/open-design-ui/dist/slider.d.ts', 'export declare function Slider(props: Record<string, unknown>): unknown;');
  write('web/demo.css', '.card { color: var(--motion-fg); }');
  write('mcp-ui/cards/app.css', '.card { padding: var(--motion-space-4); }');
  write('studio/src/demo.tsx', [
    "import { Button } from 'open-design-ui/button';",
    "import { IconButton } from 'open-design-ui/icon-button';",
    "import { Slider } from 'open-design-ui/slider';",
    'export function Demo() {',
    '  return <><Button>Save</Button><IconButton aria-label="Close" /><Slider /><button onClick={() => {}} /></>;',
    '}',
  ].join('\n'));
  const sites = await scan(dir);
  const summary = summarize(sites);
  assert.deepEqual(summary.coverage, { hits: 3, total: 4, percent: 75 });
  assert.deepEqual(summary.enforcedCoverage, { hits: 3, total: 4, percent: 75 });
  assert.deepEqual(summary.deprecatedControls, { IconButton: 1 });
  assert.deepEqual(summary.controls, { Button: 1, IconButton: 1, Slider: 1, 'native migration candidate': 1 });
  assert.deepEqual(summary.registryAdoption, { used: 3, total: 3, percent: 100, usedNames: ['button', 'icon-button', 'slider'] });

  // CI compares against a git archive with no node_modules of its own.
  rmSync(path.join(dir, 'node_modules'), { recursive: true });
  const archived = summarize(await scan(dir));
  assert.deepEqual(archived.controls, summary.controls);
  assert.deepEqual(archived.coverage, summary.coverage);
  assert.deepEqual(archived.enforcedCoverage, summary.enforcedCoverage);
  assert.deepEqual(archived.deprecatedControls, summary.deprecatedControls);
});

test('multi-surface scanning, root-barrel imports, and registry utilization', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-surfaces-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  setupDesignSystemFixture(dir);
  writeFullNpmOduiFixture(write);

  write('studio/src/App.tsx', [
    "import { Button } from 'open-design-ui/button';",
    "import { BendSlider } from 'open-design-ui/bend-slider';",
    "import { IconButton } from 'open-design-ui/icon-button';",
    'export function App() { return <><Button>Go</Button><IconButton aria-label="Info" /><BendSlider /></>; }',
  ].join('\n'));
  write('packages/opentv-studio/web/src/components/modals/ModalDialog.tsx', [
    "import { Modal } from 'open-design-ui/modal';",
    'export function ModalDialog() { return <Modal />; }',
  ].join('\n'));
  write('packages/opentv-studio/web/src/Page.tsx', [
    "import { ModalDialog } from '@/components/modals/ModalDialog';",
    "import { TabsSliding } from 'open-design-ui/tabs-sliding';",
    'export function Page() { return <><ModalDialog /><TabsSliding /><div role="tablist" /></>; }',
  ].join('\n'));
  write('packages/opendesign-studio/src/Cloud.tsx', [
    "import { Button, Dropdown, Divider } from 'open-design-ui';",
    'export function Cloud() { return <><Button>Save</Button><Dropdown /><Divider /></>; }',
  ].join('\n'));
  write('packages/game/src/Home.tsx', [
    "import { Button } from 'open-design-ui/button';",
    'export function Home() { return <Button>Play</Button>; }',
  ].join('\n'));
  write('packages/opendesign-share-web/src/components/ui/button.tsx', 'export function Button() { return <button />; }');
  write('packages/opendesign-share-web/src/Share.tsx', [
    "import { Button } from '@/components/ui/button';",
    'export function Share() { return <><Button /><input type="text" /></>; }',
  ].join('\n'));
  write('packages/workflow-apps-web/src/App.tsx', [
    "import { Button } from 'open-design-ui/button';",
    'export function App() { return <Button>Run</Button>; }',
  ].join('\n'));
  write('packages/game-model-preview/Preview.tsx', [
    "import { Button } from 'open-design-ui/button';",
    'export function Preview() { return <Button>Inspect</Button>; }',
  ].join('\n'));

  const summary = summarize(await scan(dir));
  assert.deepEqual(summary.coverageBySurface, {
    studio: { hits: 3, total: 3, percent: 100 },
    'opentv-studio': { hits: 3, total: 4, percent: 75 },
    'opendesign-studio': { hits: 2, total: 2, percent: 100 },
    game: { hits: 1, total: 1, percent: 100 },
    'opendesign-share-web': { hits: 0, total: 3, percent: 0 },
    'workflow-apps-web': { hits: 1, total: 1, percent: 100 },
    'game-model-preview': { hits: 1, total: 1, percent: 100 },
  });
  assert.deepEqual(summary.deprecatedControls, { IconButton: 1 });
  assert.deepEqual(summary.enforcedCoverage, { hits: 7, total: 9, percent: 77.78 });
  assert.deepEqual(summary.coverage, { hits: 11, total: 15, percent: 73.33 });
  assert.deepEqual(summary.registryAdoption, {
    used: 7,
    total: 18,
    percent: 38.89,
    usedNames: ['bend-slider', 'button', 'divider', 'dropdown', 'icon-button', 'modal', 'tabs-sliding'],
  });
});

test('Studio UI adapters, @base-ui/react primitives, native opt-in controls, and modal anti-double-counting', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-families-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  setupDesignSystemFixture(dir);
  writeFullNpmOduiFixture(write);

  // Library-backed Studio adapters
  write('studio/src/components/ui/Input.tsx', "import { Input as OduiInput } from 'open-design-ui/input'; export function Input() { return <OduiInput />; }");
  write('studio/src/components/ui/SearchInput.tsx', "import { Input as OduiInput } from 'open-design-ui/input'; export function SearchInput() { return <OduiInput />; }");
  write('studio/src/components/ui/GallerySearchField.tsx', "import { Input as OduiInput } from 'open-design-ui/input'; export function GallerySearchField() { return <OduiInput />; }");
  write('studio/src/components/ui/NumberField.tsx', "import { InputNumber } from 'open-design-ui/input-number'; export function NumberField() { return <InputNumber />; }");
  write('studio/src/components/ui/Checkbox.tsx', "import { Checkbox as OduiCheckbox } from 'open-design-ui/checkbox'; export function Checkbox() { return <OduiCheckbox />; }");
  write('studio/src/components/ui/Tabs.tsx', "import { Tabs as OduiTabs } from 'open-design-ui/tabs'; export function Tabs() { return <OduiTabs />; }");
  write('studio/src/components/ui/Popover.tsx', "import { Popover as OduiPopover } from 'open-design-ui/popover'; export function Popover() { return <OduiPopover />; }");
  write('studio/src/components/ui/Tooltip.tsx', "import { Tooltip as OduiTooltip } from 'open-design-ui/tooltip'; export function Tooltip() { return <OduiTooltip />; }");
  write('studio/src/components/ui/PositionedContextMenu.tsx', "import { ContextMenu } from 'open-design-ui/context-menu'; export function PositionedContextMenu() { return <ContextMenu />; }");
  // Legacy Base UI Menu adapter (not yet migrated to open-design-ui/dropdown)
  write('studio/src/components/ui/Menu.tsx', [
    "import { Menu as BaseMenu } from '@base-ui/react/menu';",
    "import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu';",
    'export function Menu() { return <BaseMenu.Root><BaseMenu.Trigger /><BaseMenu.Popup /></BaseMenu.Root>; }',
    'export function ContextMenu() { return <BaseContextMenu.Root><BaseContextMenu.Trigger /></BaseContextMenu.Root>; }',
  ].join('\n'));

  write('studio/src/Feature.tsx', [
    "import { Dialog } from '@base-ui/react/dialog';",
    "import { Popover as BasePopover } from '@base-ui/react/popover';",
    "import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';",
    "import { Input } from './components/ui/Input';",
    "import { SearchInput } from './components/ui/SearchInput';",
    "import { GallerySearchField } from './components/ui/GallerySearchField';",
    "import { NumberField } from './components/ui/NumberField';",
    "import { Checkbox } from './components/ui/Checkbox';",
    "import { Tabs } from './components/ui/Tabs';",
    "import { Popover } from './components/ui/Popover';",
    "import { Tooltip } from './components/ui/Tooltip';",
    "import { PositionedContextMenu } from './components/ui/PositionedContextMenu';",
    "import { Menu, ContextMenu } from './components/ui/Menu';",
    'export function Feature() {',
    '  return (',
    '    <>',
    '      <Input /><SearchInput /><GallerySearchField />',
    '      <input /><input type="search" /><input type="file" /><input type="hidden" /><input type="radio" />',
    '      <NumberField /><input type="number" />',
    '      <Checkbox /><input type="checkbox" />',
    '      <Tabs /><div role="tablist" />',
    '      <Popover /><BasePopover.Root><BasePopover.Portal><BasePopover.Popup /></BasePopover.Portal></BasePopover.Root>',
    '      <Tooltip /><BaseTooltip.Provider><BaseTooltip.Root><BaseTooltip.Popup /></BaseTooltip.Root></BaseTooltip.Provider>',
    '      <PositionedContextMenu /><Menu /><ContextMenu /><div role="menu" />',
    '      <Dialog.Root><Dialog.Popup role="alertdialog" /></Dialog.Root>',
    '      <dialog><div role="dialog" /></dialog>',
    '      <div role="dialog" />',
    '    </>',
    '  );',
    '}',
  ].join('\n'));

  const beforeMenuMigration = summarize(await scan(dir));
  // Input: 3 adapters inside ui/*.tsx + 3 call sites = 6 library; 2 native (<input>, <input type="search">); file/hidden/radio excluded.
  assert.deepEqual(beforeMenuMigration.coverageByFamily.input, { hits: 6, total: 8, percent: 75 });
  assert.deepEqual(beforeMenuMigration.coverageByFamily['input-number'], { hits: 2, total: 3, percent: 66.67 });
  assert.deepEqual(beforeMenuMigration.coverageByFamily.checkbox, { hits: 2, total: 3, percent: 66.67 });
  assert.deepEqual(beforeMenuMigration.coverageByFamily.tabs, { hits: 2, total: 3, percent: 66.67 });
  assert.deepEqual(beforeMenuMigration.coverageByFamily.popover, { hits: 2, total: 3, percent: 66.67 });
  // Tooltip.Provider is not counted; BaseTooltip.Root is counted once.
  assert.deepEqual(beforeMenuMigration.coverageByFamily.tooltip, { hits: 2, total: 3, percent: 66.67 });
  // Modal: Dialog.Root (1; Dialog.Popup role=alertdialog not double-counted) + <dialog> (1; inner div role=dialog not double-counted) + standalone div role=dialog (1) = 3 total, 0 hits.
  assert.deepEqual(beforeMenuMigration.coverageByFamily.modal, { hits: 0, total: 3, percent: 0 });
  // Menu: PositionedContextMenu (1 internal + 1 call = 2 library) vs BaseMenu.Root (1) + BaseContextMenu.Root (1) + legacy Menu (1) + legacy ContextMenu (1) + div role=menu (1) = 7 total.
  assert.deepEqual(beforeMenuMigration.coverageByFamily.menu, { hits: 2, total: 7, percent: 28.57 });

  // Migrate Studio Menu.tsx to open-design-ui/dropdown + open-design-ui/context-menu; callers automatically flip to library.
  write('studio/src/components/ui/Menu.tsx', [
    "import { Dropdown } from 'open-design-ui/dropdown';",
    "import { ContextMenu as OduiContextMenu } from 'open-design-ui/context-menu';",
    'export function Menu() { return <Dropdown />; }',
    'export function ContextMenu() { return <OduiContextMenu />; }',
  ].join('\n'));
  const afterMenuMigration = summarize(await scan(dir));
  assert.deepEqual(afterMenuMigration.coverageByFamily.menu, { hits: 6, total: 7, percent: 85.71 });
});

test('archivePathspecs skips unmatched legacy globs so git archive succeeds after removing packages/open-design-ui', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-archive-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  write('studio/src/demo.tsx', 'export const Demo = () => null;\n');
  write('packages/design-system/tokens.css', ':root { --motion-fg: #111; }\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init'], { cwd: dir });

  const specs = archivePathspecs('HEAD', dir);
  assert.deepEqual(specs, ['studio/src', ':(glob)packages/**/*.css']);
  const archive = path.join(dir, 'base.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', archive, 'HEAD', '--', ...specs], { cwd: dir });
});

test('archivePathspecs includes all product frontend surfaces when present', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ui-metrics-archive-multi-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = makeWriter(dir);
  write('studio/src/App.tsx', 'export const App = () => null;\n');
  write('packages/opentv-studio/web/src/App.tsx', 'export const App = () => null;\n');
  write('packages/opendesign-studio/src/App.tsx', 'export const App = () => null;\n');
  write('packages/game/src/App.tsx', 'export const App = () => null;\n');
  write('packages/opendesign-share-web/src/App.tsx', 'export const App = () => null;\n');
  write('packages/workflow-apps-web/src/App.tsx', 'export const App = () => null;\n');
  write('packages/game-model-preview/Preview.tsx', 'export const Preview = () => null;\n');
  write('packages/design-system/tokens.css', ':root { --motion-fg: #111; }\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init'], { cwd: dir });

  const specs = archivePathspecs('HEAD', dir);
  assert.ok(specs.includes('studio/src'));
  assert.ok(specs.includes('packages/opentv-studio/web/src'));
  assert.ok(specs.includes('packages/opendesign-studio/src'));
  assert.ok(specs.includes('packages/game/src'));
  assert.ok(specs.includes('packages/opendesign-share-web/src'));
  assert.ok(specs.includes('packages/workflow-apps-web/src'));
  assert.ok(specs.includes('packages/game-model-preview'));
  const archive = path.join(dir, 'base.tar');
  execFileSync('git', ['archive', '--format=tar', '-o', archive, 'HEAD', '--', ...specs], { cwd: dir });
});
