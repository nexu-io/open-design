import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import postcss from 'postcss';
import ts from 'typescript';
import { extractClassCandidates } from '../studio/src/styles/classCandidates.ts';
import { nativeControl } from './check-component-imports.ts';
import { classifyStyle, styleFamily, styleRules } from './ui-style-metrics.ts';

const require = createRequire(import.meta.url);

type Site = { file: string; line: number; kind: string; family: string; value: string; status: string; context: string };
type RegistryEntry = { name: string; export: string };
type RegistryMeta = { total: number; usedNames: string[] };
type ScanResult = Site[] & { [REGISTRY_META]?: RegistryMeta };

const REGISTRY_META = Symbol('uiMetricsRegistryMeta');

const PRODUCT_SURFACES = [
  { name: 'studio', dir: 'studio/src' },
  { name: 'opentv-studio', dir: 'packages/opentv-studio/web/src' },
  { name: 'opendesign-studio', dir: 'packages/opendesign-studio/src' },
  { name: 'game', dir: 'packages/game/src' },
  { name: 'opendesign-share-web', dir: 'packages/opendesign-share-web/src' },
  { name: 'workflow-apps-web', dir: 'packages/workflow-apps-web/src' },
  { name: 'game-model-preview', dir: 'packages/game-model-preview' },
] as const;

type SurfaceName = (typeof PRODUCT_SURFACES)[number]['name'];

const CSS_ONLY_DIRECTORIES = ['web', 'mcp-ui'] as const;

const CONTROL_FAMILIES = [
  'button',
  'slider',
  'input',
  'input-number',
  'checkbox',
  'modal',
  'tabs',
  'popover',
  'tooltip',
  'menu',
] as const;

type ControlFamily = (typeof CONTROL_FAMILIES)[number];

const ENFORCED_FAMILIES = new Set<string>(['button', 'slider']);
const DEPRECATED_LIBRARY_CONTROLS = new Set<string>(['IconButton']);

const NON_TEXT_INPUT_TYPES = new Set([
  'file',
  'hidden',
  'color',
  'range',
  'checkbox',
  'radio',
  'number',
  'button',
  'submit',
  'reset',
  'image',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
]);

const TRACKED_LIBRARY_COMPONENTS: Record<string, ControlFamily> = {
  'button:Button': 'button',
  'icon-button:IconButton': 'button',
  'slider:Slider': 'slider',
  'bend-slider:BendSlider': 'slider',
  'input:Input': 'input',
  'input-number:InputNumber': 'input-number',
  'checkbox:Checkbox': 'checkbox',
  'modal:Modal': 'modal',
  'tabs:Tabs': 'tabs',
  'tabs-sliding:TabsSliding': 'tabs',
  'popover:Popover': 'popover',
  'tooltip:Tooltip': 'tooltip',
  'dropdown:Dropdown': 'menu',
  'context-menu:ContextMenu': 'menu',
  'menu:Menu': 'menu',
  'rail-recent-menu:RailRecentMenu': 'menu',
};

const TRACKED_BASE_UI_MODULES: Record<string, { family: ControlFamily; exportName: string; rootPart: string }> = {
  '@base-ui/react/dialog': { family: 'modal', exportName: 'Dialog', rootPart: 'Root' },
  '@base-ui/react/popover': { family: 'popover', exportName: 'Popover', rootPart: 'Root' },
  '@base-ui/react/tooltip': { family: 'tooltip', exportName: 'Tooltip', rootPart: 'Root' },
  '@base-ui/react/menu': { family: 'menu', exportName: 'Menu', rootPart: 'Root' },
  '@base-ui/react/context-menu': { family: 'menu', exportName: 'ContextMenu', rootPart: 'Root' },
};

const BASE_UI_BY_ROOT_EXPORT = new Map(
  Object.entries(TRACKED_BASE_UI_MODULES).map(([moduleName, info]) => [info.exportName, { module: moduleName, ...info }]),
);

type LibraryBackingRef = { module: string; exportName: string };

type AdapterSpec = {
  file: string;
  exportName: string;
  family: ControlFamily;
  backing: LibraryBackingRef[];
  displayName: string;
};

const ADAPTER_SPECS: AdapterSpec[] = [
  {
    file: 'studio/src/components/ui/Input.tsx',
    exportName: 'Input',
    family: 'input',
    backing: [{ module: 'open-design-ui/input', exportName: 'Input' }],
    displayName: 'Input',
  },
  {
    file: 'studio/src/components/ui/SearchInput.tsx',
    exportName: 'SearchInput',
    family: 'input',
    backing: [{ module: 'open-design-ui/input', exportName: 'Input' }],
    displayName: 'SearchInput',
  },
  {
    file: 'studio/src/components/ui/GallerySearchField.tsx',
    exportName: 'GallerySearchField',
    family: 'input',
    backing: [{ module: 'open-design-ui/input', exportName: 'Input' }],
    displayName: 'GallerySearchField',
  },
  {
    file: 'studio/src/components/ui/NumberField.tsx',
    exportName: 'NumberField',
    family: 'input-number',
    backing: [{ module: 'open-design-ui/input-number', exportName: 'InputNumber' }],
    displayName: 'NumberField',
  },
  {
    file: 'studio/src/components/ui/Checkbox.tsx',
    exportName: 'Checkbox',
    family: 'checkbox',
    backing: [{ module: 'open-design-ui/checkbox', exportName: 'Checkbox' }],
    displayName: 'Checkbox',
  },
  {
    file: 'studio/src/components/ui/Tabs.tsx',
    exportName: 'Tabs',
    family: 'tabs',
    backing: [
      { module: 'open-design-ui/tabs', exportName: 'Tabs' },
      { module: 'open-design-ui/tabs-sliding', exportName: 'TabsSliding' },
    ],
    displayName: 'Tabs',
  },
  {
    file: 'studio/src/components/ui/Popover.tsx',
    exportName: 'Popover',
    family: 'popover',
    backing: [{ module: 'open-design-ui/popover', exportName: 'Popover' }],
    displayName: 'Popover',
  },
  {
    file: 'studio/src/components/ui/Tooltip.tsx',
    exportName: 'Tooltip',
    family: 'tooltip',
    backing: [{ module: 'open-design-ui/tooltip', exportName: 'Tooltip' }],
    displayName: 'Tooltip',
  },
  {
    file: 'studio/src/components/ui/PositionedContextMenu.tsx',
    exportName: 'PositionedContextMenu',
    family: 'menu',
    backing: [{ module: 'open-design-ui/context-menu', exportName: 'ContextMenu' }],
    displayName: 'PositionedContextMenu',
  },
  {
    file: 'studio/src/components/ui/Menu.tsx',
    exportName: 'Menu',
    family: 'menu',
    backing: [
      { module: 'open-design-ui/dropdown', exportName: 'Dropdown' },
      { module: 'open-design-ui/menu', exportName: 'Menu' },
    ],
    displayName: 'Menu',
  },
  {
    file: 'studio/src/components/ui/Menu.tsx',
    exportName: 'SharedMenuRoot',
    family: 'menu',
    backing: [
      { module: 'open-design-ui/dropdown', exportName: 'Dropdown' },
      { module: 'open-design-ui/menu', exportName: 'Menu' },
    ],
    displayName: 'SharedMenuRoot',
  },
  {
    file: 'studio/src/components/ui/Menu.tsx',
    exportName: 'ContextMenu',
    family: 'menu',
    backing: [{ module: 'open-design-ui/context-menu', exportName: 'ContextMenu' }],
    displayName: 'ContextMenu',
  },
  {
    file: 'studio/src/components/ui/StudioModal.tsx',
    exportName: 'StudioModal',
    family: 'modal',
    backing: [{ module: 'open-design-ui/modal', exportName: 'Modal' }],
    displayName: 'StudioModal',
  },
  {
    file: 'packages/opentv-studio/web/src/components/modals/ModalDialog.tsx',
    exportName: 'ModalDialog',
    family: 'modal',
    backing: [{ module: 'open-design-ui/modal', exportName: 'Modal' }],
    displayName: 'ModalDialog',
  },
  {
    file: 'packages/opendesign-share-web/src/components/ui/button.tsx',
    exportName: 'Button',
    family: 'button',
    backing: [{ module: 'open-design-ui/button', exportName: 'Button' }],
    displayName: 'Button',
  },
  {
    file: 'packages/opendesign-share-web/src/components/ui/modal.tsx',
    exportName: 'Modal',
    family: 'modal',
    backing: [{ module: 'open-design-ui/modal', exportName: 'Modal' }],
    displayName: 'Modal',
  },
  {
    file: 'packages/opendesign-studio/src/shims/components.tsx',
    exportName: 'Input',
    family: 'input',
    backing: [{ module: 'open-design-ui/input', exportName: 'Input' }],
    displayName: 'Input',
  },
  {
    file: 'packages/opendesign-studio/src/shims/components.tsx',
    exportName: 'Dialog',
    family: 'modal',
    backing: [{ module: 'open-design-ui/modal', exportName: 'Modal' }],
    displayName: 'Dialog',
  },
];

const scope = 'Product frontend JSX controls across studio/src, packages/opentv-studio/web/src, packages/opendesign-studio/src, packages/game/src, packages/opendesign-share-web/src, packages/workflow-apps-web/src, and packages/game-model-preview. Styles: product TS/TSX and CSS plus web and MCP UI CSS. Counts are source occurrences. Unknown styles are outside the rate.';
const skipped = /(?:^|\/)(?:__tests__|tests|fixtures|__fixtures__|node_modules|build|dist|__mocks__)(?:\/|$)|(?:\.test[^/]*|\.spec|TestHarness|TestMocks)\.[jt]sx?$|\/(?:test-setup|ComponentInspector|componentInspector)\.[^.]+$/;

const portablePath = (value: string) => value.split(path.sep).join('/');

function toKebabName(value: string) {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function surfaceOf(file: string): SurfaceName | undefined {
  for (const surface of PRODUCT_SURFACES) {
    if (file === surface.dir || file.startsWith(surface.dir + '/')) return surface.name;
  }
  return undefined;
}

function filesUnder(root: string, directory: string, cssOnly = false): string[] {
  const fullDir = path.join(root, directory);
  if (!existsSync(fullDir)) return [];
  return readdirSync(fullDir, { withFileTypes: true }).flatMap(entry => {
    const file = directory + '/' + entry.name;
    if (skipped.test(file)) return [];
    if (entry.isDirectory()) return filesUnder(root, file, cssOnly);
    if (!entry.isFile() || !(/\.(?:[jt]sx?|css)$/.test(file)) || file.endsWith('.d.ts')) return [];
    return cssOnly && !file.endsWith('.css') ? [] : [file];
  }).sort();
}

function nativeStatus(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, role: string, tag: string) {
  if (/^(?:menuitem(?:radio|checkbox)?|switch|checkbox|radio|tab|treeitem)$/.test(role)) return 'specialized native';
  const attrs = node.attributes.properties.map(attr => ts.isJsxAttribute(attr) ? attr.name.getText() : 'spread');
  const click = node.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText() === 'onClick');
  const handler = click && ts.isJsxAttribute(click) && click.initializer && ts.isJsxExpression(click.initializer) ? click.initializer.expression : undefined;
  const simpleAction = handler && ts.isArrowFunction(handler) && handler.parameters.length === 0;
  if (tag === 'button' && !role && simpleAction && attrs.every(name => /^(?:type|className|key|title|aria-label|disabled|onClick)$/.test(name))) return 'native migration candidate';
  return 'native to review';
}

function stringAttribute(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, name: string, source: ts.SourceFile) {
  const attr = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(source) === name);
  if (!attr || !ts.isJsxAttribute(attr) || !attr.initializer) return { present: Boolean(attr), literal: undefined as string | undefined };
  const expr = ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
  return { present: true, literal: expr && ts.isStringLiteralLike(expr) ? expr.text : undefined };
}

function semanticRole(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, source: ts.SourceFile) {
  return stringAttribute(node, 'role', source).literal ?? '';
}

function resolveComponentLibrary(root: string): {
  origins: Map<string, RegistryEntry>;
  barrelPath?: string;
  exportsByName: Map<string, RegistryEntry>;
  paths: Record<string, string[]>;
  registryTotal: number;
} {
  for (const legacyDir of ['packages/open-design-ui', 'packages/design-system/components']) {
    const legacyRegistry = path.join(root, legacyDir, 'registry.json');
    if (!existsSync(legacyRegistry)) continue;
    const registry = JSON.parse(readFileSync(legacyRegistry, 'utf8')) as {
      items: Array<{ name?: string; source: string; export: string }>;
    };
    const origins = new Map<string, RegistryEntry>();
    const exportsByName = new Map<string, RegistryEntry>();
    for (const item of registry.items) {
      const entry: RegistryEntry = { name: item.name ?? toKebabName(item.export), export: item.export };
      origins.set(portablePath(path.resolve(root, item.source)), entry);
      exportsByName.set(item.export, entry);
    }
    const paths: Record<string, string[]> = { 'open-design-ui/*': [path.join(root, legacyDir, '*')] };
    let barrelPath: string | undefined;
    for (const candidate of ['index.ts', 'index.tsx', 'index.d.ts']) {
      const full = path.resolve(root, legacyDir, candidate);
      if (existsSync(full)) {
        barrelPath = portablePath(full);
        paths['open-design-ui'] = [full];
        break;
      }
    }
    return { origins, barrelPath, exportsByName, paths, registryTotal: registry.items.length };
  }

  // Git archives have no dependencies. Resolve the public registry from the
  // checkout and match the real paths TypeScript uses for npm declarations.
  const localRegistry = path.join(root, 'node_modules/open-design-ui/registry.json');
  const registryPath = existsSync(localRegistry) ? localRegistry : require.resolve('open-design-ui/registry.json');
  const pkgDir = realpathSync(path.dirname(registryPath));
  const pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')) as {
    exports?: Record<string, string | { types?: string; import?: string }>;
  };
  const registry = JSON.parse(readFileSync(registryPath, 'utf8')) as {
    items: Array<{ name: string; import: string; export: string }>;
  };
  const origins = new Map<string, RegistryEntry>();
  const exportsByName = new Map<string, RegistryEntry>();
  const paths: Record<string, string[]> = {};
  for (const item of registry.items) {
    const entry = pkg.exports?.[`./${item.name}`];
    const typesRel = typeof entry === 'object' && entry?.types ? entry.types : `./dist/${item.name}.d.ts`;
    const resolved = path.resolve(pkgDir, typesRel);
    const info: RegistryEntry = { name: item.name, export: item.export };
    origins.set(portablePath(resolved), info);
    exportsByName.set(item.export, info);
    paths[item.import] = [resolved];
  }
  const rootExport = pkg.exports?.['.'];
  const rootTypesRel = typeof rootExport === 'object' && rootExport?.types ? rootExport.types : './dist/index.d.ts';
  const rootResolved = path.resolve(pkgDir, rootTypesRel);
  let barrelPath: string | undefined;
  if (existsSync(rootResolved)) {
    barrelPath = portablePath(rootResolved);
    paths['open-design-ui'] = [rootResolved];
  }
  paths['open-design-ui/*'] = [path.join(pkgDir, 'dist', '*'), path.join(pkgDir, '*')];
  return { origins, barrelPath, exportsByName, paths, registryTotal: registry.items.length };
}

function createSurfaceCompilerHost(root: string, options: ts.CompilerOptions): ts.CompilerHost {
  const host = ts.createCompilerHost(options);
  const aliasRoots = [
    path.resolve(root, 'packages/opentv-studio/web/src'),
    path.resolve(root, 'packages/opendesign-share-web/src'),
  ].map(dir => ({ dir, normalized: portablePath(dir) + '/' }));

  const mapSurfaceAlias = (moduleName: string, containingFile: string) => {
    if (!moduleName.startsWith('@/')) return moduleName;
    const normalizedContaining = portablePath(path.resolve(containingFile));
    const surface = aliasRoots.find(entry => normalizedContaining.startsWith(entry.normalized));
    if (!surface) return moduleName;
    const target = path.join(surface.dir, moduleName.slice(2));
    const rel = portablePath(path.relative(path.dirname(containingFile), target));
    return rel.startsWith('.') ? rel : './' + rel;
  };

  host.resolveModuleNameLiterals = (moduleLiterals, containingFile, _redirectedReference, compilerOptions) =>
    moduleLiterals.map(literal =>
      ts.resolveModuleName(mapSurfaceAlias(literal.text, containingFile), containingFile, compilerOptions, host),
    );
  return host;
}

function collectBaseUiImports(source: ts.SourceFile) {
  const aliases = new Map<string, { module: string; family: ControlFamily; rootPart: string }>();
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier) || stmt.importClause?.isTypeOnly) continue;
    const specifier = stmt.moduleSpecifier.text;
    const namedBindings = stmt.importClause?.namedBindings;
    if (!namedBindings) continue;

    const trackedModule = TRACKED_BASE_UI_MODULES[specifier];
    if (trackedModule) {
      if (ts.isNamespaceImport(namedBindings)) {
        aliases.set(namedBindings.name.text, { module: specifier, family: trackedModule.family, rootPart: trackedModule.rootPart });
      } else if (ts.isNamedImports(namedBindings)) {
        for (const el of namedBindings.elements) {
          if (el.isTypeOnly) continue;
          const importedName = (el.propertyName ?? el.name).text;
          if (importedName === trackedModule.exportName) {
            aliases.set(el.name.text, { module: specifier, family: trackedModule.family, rootPart: trackedModule.rootPart });
          }
        }
      }
      continue;
    }

    if (specifier === '@base-ui/react' && ts.isNamedImports(namedBindings)) {
      for (const el of namedBindings.elements) {
        if (el.isTypeOnly) continue;
        const importedName = (el.propertyName ?? el.name).text;
        const matched = BASE_UI_BY_ROOT_EXPORT.get(importedName);
        if (matched) {
          aliases.set(el.name.text, { module: matched.module, family: matched.family, rootPart: matched.rootPart });
        }
      }
    }
  }
  return aliases;
}

function sourceHasLibraryBacking(source: ts.SourceFile, refs: LibraryBackingRef[]): boolean {
  for (const stmt of source.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && !stmt.importClause?.isTypeOnly) {
      const specifier = stmt.moduleSpecifier.text;
      const bindings = stmt.importClause?.namedBindings;
      const hasRuntimeBinding = Boolean(
        stmt.importClause?.name ||
        (bindings && ts.isNamespaceImport(bindings)) ||
        (bindings && ts.isNamedImports(bindings) && bindings.elements.some(el => !el.isTypeOnly)),
      );
      if (!hasRuntimeBinding) continue;
      if (refs.some(ref => ref.module === specifier)) return true;
      if (specifier === 'open-design-ui' && bindings) {
        if (ts.isNamespaceImport(bindings)) return true;
        if (ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            if (el.isTypeOnly) continue;
            const imported = (el.propertyName ?? el.name).text;
            if (refs.some(ref => ref.exportName === imported)) return true;
          }
        }
      }
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const specifier = stmt.moduleSpecifier.text;
      if (refs.some(ref => ref.module === specifier)) return true;
      if (specifier === 'open-design-ui' && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (el.isTypeOnly) continue;
          const exported = (el.propertyName ?? el.name).text;
          if (refs.some(ref => ref.exportName === exported)) return true;
        }
      }
    }
  }
  return false;
}

function buildAdapterLookup(root: string, program: ts.Program) {
  const lookup = new Map<string, Map<string, { spec: AdapterSpec; libraryBacked: boolean }>>();
  for (const spec of ADAPTER_SPECS) {
    const abs = path.resolve(root, spec.file);
    if (!existsSync(abs)) continue;
    const source = program.getSourceFile(abs) ?? program.getSourceFile(path.join(root, spec.file));
    const libraryBacked = source ? sourceHasLibraryBacking(source, spec.backing) : false;
    const keys = new Set([portablePath(abs)]);
    try {
      keys.add(portablePath(realpathSync(abs)));
    } catch {
      // Ignore realpath failures on virtual paths.
    }
    for (const key of keys) {
      let byExport = lookup.get(key);
      if (!byExport) {
        byExport = new Map();
        lookup.set(key, byExport);
      }
      byExport.set(spec.exportName, { spec, libraryBacked });
    }
  }
  return lookup;
}

function resolveNativeRole(role: string, tag: string, insideModal: boolean): { family: ControlFamily; value: string; status: string } | undefined {
  if ((role === 'dialog' || role === 'alertdialog') && !insideModal) {
    return { family: 'modal', value: tag + ' role=' + role, status: 'native to review' };
  }
  if (role === 'tablist') return { family: 'tabs', value: tag + ' role=tablist', status: 'native to review' };
  if (role === 'menu') return { family: 'menu', value: tag + ' role=menu', status: 'native to review' };
  return undefined;
}

export async function scan(root: string): Promise<ScanResult> {
  const files = [
    ...PRODUCT_SURFACES.flatMap(surface => filesUnder(root, surface.dir, false)),
    ...CSS_ONLY_DIRECTORIES.flatMap(directory => filesUnder(root, directory, true)),
  ];
  const { origins, barrelPath, exportsByName, paths, registryTotal } = resolveComponentLibrary(root);
  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.Latest,
    jsx: ts.JsxEmit.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths,
    allowJs: true,
    types: [],
    noLib: true,
  };
  const program = ts.createProgram(
    files.filter(file => !file.endsWith('.css')).map(file => path.join(root, file)),
    compilerOptions,
    createSurfaceCompilerHost(root, compilerOptions),
  );
  const checker = program.getTypeChecker();
  const adapterLookup = buildAdapterLookup(root, program);
  const rules = await styleRules(root);
  const sites: ScanResult = [];
  const usedRegistryNames = new Set<string>();

  for (const file of files) {
    const absolute = path.join(root, file);
    const add = (line: number, kind: string, family: string, value: string, status: string, context: string) =>
      sites.push({ file, line, kind, family, value, status, context });
    if (file.endsWith('.css')) {
      postcss.parse(readFileSync(absolute, 'utf8'), { from: absolute }).walkDecls(decl => {
        const status = classifyStyle(decl.prop, decl.value, rules.tokens);
        if (status) add(decl.source!.start!.line, 'css', styleFamily(decl.prop)!, decl.prop + ': ' + decl.value, status,
          decl.parent?.type === 'rule' ? decl.parent.selector : '');
      });
      continue;
    }
    const source = program.getSourceFile(absolute)!;
    const lineAt = (offset: number) => source.getLineAndCharacterOfPosition(offset).line + 1;
    const baseUiAliases = collectBaseUiImports(source);
    const seenClasses = new Set<number>();
    const artwork: [number, number][] = [];

    function inspectJsxTag(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, context: string, insideModal: boolean): boolean {
      const tag = node.tagName.getText(source);
      const line = lineAt(node.getStart(source));
      const role = semanticRole(node, source);
      let enteredModal = false;

      const enforcedNative = nativeControl(node, source);
      if (enforcedNative) {
        add(line, 'control', enforcedNative, tag + (role ? ' role=' + role : ''), nativeStatus(node, role, tag), context);
      } else if (tag === 'input') {
        const typeAttr = stringAttribute(node, 'type', source);
        const typeLower = typeAttr.literal?.toLowerCase();
        if (typeLower === 'number') {
          add(line, 'control', 'input-number', 'input type=number', 'native to review', context);
        } else if (typeLower === 'checkbox') {
          add(line, 'control', 'checkbox', 'input type=checkbox', 'native to review', context);
        } else if (!typeLower || !NON_TEXT_INPUT_TYPES.has(typeLower)) {
          add(line, 'control', 'input', typeLower ? 'input type=' + typeLower : 'input', 'native to review', context);
        }
      } else if (tag === 'dialog') {
        add(line, 'control', 'modal', 'dialog', 'native to review', context);
        enteredModal = true;
      } else if (/^[a-z]/.test(tag)) {
        const roleHit = resolveNativeRole(role, tag, insideModal);
        if (roleHit) {
          add(line, 'control', roleHit.family, roleHit.value, roleHit.status, context);
          if (roleHit.family === 'modal') enteredModal = true;
        }
      } else if (/^[A-Z_$]|\./.test(tag)) {
        const parts = tag.split('.');
        const baseUi = baseUiAliases.get(parts[0]);
        if (baseUi) {
          if (parts.length === 2 && parts[1] === baseUi.rootPart) {
            add(line, 'control', baseUi.family, baseUi.module, 'base-ui primitive', context);
            if (baseUi.family === 'modal') enteredModal = true;
          }
        } else {
          let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node.tagName) ? node.tagName.name : node.tagName);
          if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
          const decl = symbol?.valueDeclaration ?? symbol?.declarations?.[0];
          const origin = decl?.getSourceFile().fileName;
          const normalizedOrigin = origin && portablePath(origin);
          const symbolName = symbol?.getName();
          // TypeScript reports forward slashes even on Windows, so both sides of the lookup are normalised.
          let registryItem = normalizedOrigin ? origins.get(normalizedOrigin) : undefined;
          if (!registryItem && normalizedOrigin && barrelPath && normalizedOrigin === barrelPath && symbolName) {
            registryItem = exportsByName.get(symbolName);
          }

          if (registryItem && symbolName) {
            usedRegistryNames.add(registryItem.name);
            const trackedFamily = TRACKED_LIBRARY_COMPONENTS[`${registryItem.name}:${symbolName}`];
            if (trackedFamily) {
              add(line, 'control', trackedFamily, symbolName, 'library', context);
              if (trackedFamily === 'modal') enteredModal = true;
            }
          } else {
            const adapter = normalizedOrigin && symbolName ? adapterLookup.get(normalizedOrigin)?.get(symbolName) : undefined;
            if (adapter) {
              if (adapter.libraryBacked) {
                add(line, 'control', adapter.spec.family, adapter.spec.displayName, 'library', context);
              } else {
                add(line, 'control', adapter.spec.family, adapter.spec.displayName + ' (legacy)', 'legacy adapter', context);
              }
              if (adapter.spec.family === 'modal') enteredModal = true;
            } else {
              const roleHit = resolveNativeRole(role, tag, insideModal);
              if (roleHit) {
                add(line, 'control', roleHit.family, roleHit.value, roleHit.status, context);
                if (roleHit.family === 'modal') enteredModal = true;
              }
            }
          }
        }
      }

      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr) || attr.name.getText(source) !== 'style' || !attr.initializer || !ts.isJsxExpression(attr.initializer)) continue;
        const expression = attr.initializer.expression;
        if (!expression || !ts.isObjectLiteralExpression(expression)) { add(line, 'inline', 'dynamic', 'style expression', 'unknown', context); continue; }
        for (const property of expression.properties) {
          if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) {
            add(lineAt(property.getStart(source)), 'inline', 'dynamic', 'style spread or method', 'unknown', context);
            continue;
          }
          const key = property.name.getText(source).replace(/^['"]|['"]$/g, '').replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
          const family = styleFamily(key);
          if (!family) continue;
          const initializer = ts.isPropertyAssignment(property) ? property.initializer : property.name;
          const literal = ts.isStringLiteralLike(initializer) ? initializer.text : ts.isNumericLiteral(initializer) ? initializer.text + 'px' : undefined;
          const status = literal === undefined ? 'unknown' : classifyStyle(key, literal, rules.tokens);
          if (status) add(lineAt(property.getStart(source)), 'inline', family, key + ': ' + initializer.getText(source), status, context);
        }
      }

      return enteredModal;
    }

    function visit(node: ts.Node, context: string, insideModal: boolean) {
      if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isVariableDeclaration(node)) && node.name) context = node.name.getText(source);
      if (ts.isJsxElement(node)) {
        if (node.openingElement.tagName.getText(source) === 'svg') {
          artwork.push([node.getStart(source), node.end]);
          return;
        }
        const enteredModal = inspectJsxTag(node.openingElement, context, insideModal);
        const childInsideModal = insideModal || enteredModal;
        for (const attr of node.openingElement.attributes.properties) visit(attr, context, childInsideModal);
        for (const child of node.children) visit(child, context, childInsideModal);
        return;
      }
      if (ts.isJsxSelfClosingElement(node)) {
        if (node.tagName.getText(source) === 'svg') {
          artwork.push([node.getStart(source), node.end]);
          return;
        }
        const enteredModal = inspectJsxTag(node, context, insideModal);
        const childInsideModal = insideModal || enteredModal;
        for (const attr of node.attributes.properties) visit(attr, context, childInsideModal);
        return;
      }
      ts.forEachChild(node, child => visit(child, context, insideModal));
    }

    visit(source, '', false);
    extractClassCandidates(source.text, (item, offset) => {
      if (seenClasses.has(offset) || artwork.some(([from, to]) => offset >= from && offset < to)) return;
      seenClasses.add(offset);
      for (const result of rules.utility(item.base)) add(lineAt(offset), 'utility', result.family, item.raw, result.status, '');
    });
  }

  Object.defineProperty(sites, REGISTRY_META, {
    value: { total: registryTotal, usedNames: [...usedRegistryNames].sort() } satisfies RegistryMeta,
    enumerable: false,
  });
  return sites;
}

function tally(sites: Site[], key: (site: Site) => string) {
  const counts: Record<string, number> = {};
  for (const site of sites) { const group = key(site); counts[group] = (counts[group] ?? 0) + 1; }
  return counts;
}

function metric(hits: number, total: number) {
  return { hits, total, percent: total ? Number((100 * hits / total).toFixed(2)) : null };
}

export function summarize(sites: ScanResult) {
  const controls = sites.filter(site => site.kind === 'control');
  const styles = sites.filter(site => site.kind !== 'control');
  const coverage = (list: Site[]) => metric(list.filter(site => site.status === 'library').length, list.length);
  const styleCounts = tally(styles, site => site.status);
  const detachedRate = (list: Site[]) => metric(list.filter(site => site.status === 'detached').length, list.filter(site => site.status !== 'unknown').length);

  const enforcedControls = controls.filter(site => ENFORCED_FAMILIES.has(site.family));
  const presentFamilies = new Set(controls.map(site => site.family));
  const orderedFamilies = [
    ...CONTROL_FAMILIES.filter(family => presentFamilies.has(family)),
    ...[...presentFamilies].filter(family => !CONTROL_FAMILIES.includes(family as ControlFamily)).sort(),
  ];

  const presentSurfaces = new Set(controls.map(site => surfaceOf(site.file)).filter((s): s is SurfaceName => Boolean(s)));
  const orderedSurfaces = PRODUCT_SURFACES.map(surface => surface.name).filter(name => presentSurfaces.has(name));

  const meta = sites[REGISTRY_META];
  const usedNames = meta ? meta.usedNames : [...new Set(
    controls.filter(site => site.status === 'library').map(site => toKebabName(site.value)),
  )].sort();
  const registryTotal = meta ? meta.total : usedNames.length;

  return {
    coverage: coverage(controls),
    enforcedCoverage: coverage(enforcedControls),
    controls: tally(controls, site => site.status === 'library' ? site.value : site.status),
    deprecatedControls: tally(
      controls.filter(site => site.status === 'library' && DEPRECATED_LIBRARY_CONTROLS.has(site.value)),
      site => site.value,
    ),
    coverageByFamily: Object.fromEntries(orderedFamilies.map(key => [key, coverage(controls.filter(site => site.family === key))])),
    coverageBySurface: Object.fromEntries(orderedSurfaces.map(key => [key, coverage(controls.filter(site => surfaceOf(site.file) === key))])),
    registryAdoption: {
      used: usedNames.length,
      total: registryTotal,
      percent: registryTotal ? Number((100 * usedNames.length / registryTotal).toFixed(2)) : null,
      usedNames,
    },
    detached: detachedRate(styles),
    styles: styleCounts,
    stylesByFamily: Object.fromEntries([...new Set(styles.map(site => site.family))].map(key => [key, detachedRate(styles.filter(site => site.family === key))])),
  };
}

export function difference(current: Site[], other: Site[]) {
  const key = (site: Site) => JSON.stringify([site.file, site.kind, site.family, site.value, site.status, site.context]);
  const remaining = tally(other, key);
  return current.filter(site => {
    const id = key(site);
    if (!remaining[id]) return true;
    remaining[id]--;
    return false;
  });
}

const BASE_ARCHIVE_TARGETS: Array<{ spec: string; matches: (file: string) => boolean }> = [
  { spec: 'studio/src', matches: file => file.startsWith('studio/src/') },
  { spec: 'packages/opentv-studio/web/src', matches: file => file.startsWith('packages/opentv-studio/web/src/') },
  { spec: 'packages/opendesign-studio/src', matches: file => file.startsWith('packages/opendesign-studio/src/') },
  { spec: 'packages/game/src', matches: file => file.startsWith('packages/game/src/') },
  { spec: 'packages/opendesign-share-web/src', matches: file => file.startsWith('packages/opendesign-share-web/src/') },
  { spec: 'packages/workflow-apps-web/src', matches: file => file.startsWith('packages/workflow-apps-web/src/') },
  { spec: 'packages/game-model-preview', matches: file => file.startsWith('packages/game-model-preview/') },
  { spec: ':(glob)web/**/*.css', matches: file => file.startsWith('web/') && file.endsWith('.css') },
  { spec: ':(glob)mcp-ui/**/*.css', matches: file => file.startsWith('mcp-ui/') && file.endsWith('.css') },
  { spec: ':(glob)packages/**/registry.json', matches: file => file.startsWith('packages/') && file.endsWith('/registry.json') },
  { spec: ':(glob)packages/**/*.tsx', matches: file => file.startsWith('packages/') && file.endsWith('.tsx') },
  { spec: ':(glob)packages/**/*.css', matches: file => file.startsWith('packages/') && file.endsWith('.css') },
];

const git = (args: string[], cwd: string) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
export function archivePathspecs(revision: string, cwd?: string) {
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', revision, '--', 'studio/src', 'web', 'mcp-ui', 'packages'], {
    cwd,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  return BASE_ARCHIVE_TARGETS.filter(target => files.some(target.matches)).map(target => target.spec);
}

async function baseSites(root: string, revision: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'openmotion-ui-base-'));
  try {
    const archive = path.join(dir, 'source.tar');
    const specs = archivePathspecs(revision, root);
    if (specs.length > 0) {
      execFileSync('git', ['archive', '--format=tar', '-o', archive, revision, '--', ...specs], { cwd: root });
      execFileSync('tar', ['-xf', archive, '-C', dir]);
    }
    return await scan(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function surfaceDetail(sites: Site[], surface: SurfaceName) {
  const surfaceControls = sites.filter(site => site.kind === 'control' && surfaceOf(site.file) === surface);
  const enforced = surfaceControls.filter(site => ENFORCED_FAMILIES.has(site.family));
  const deprecatedIconButtons = surfaceControls.filter(site => site.status === 'library' && site.value === 'IconButton').length;
  return {
    enforced: metric(enforced.filter(site => site.status === 'library').length, enforced.length),
    deprecatedIconButtons,
  };
}

async function main() {
  const { values } = parseArgs({ options: { base: { type: 'string' }, out: { type: 'string' } } });
  const root = path.resolve(import.meta.dirname, '..');
  const out = values.out ?? path.join(root, 'dist/ui-metrics');
  const revision = git(['rev-parse', 'HEAD'], root);
  const base = values.base && git(['rev-parse', '--verify', '--end-of-options', values.base + '^{commit}'], root);
  const sites = await scan(root);
  const totals = summarize(sites);
  const before = base ? await baseSites(root, base) : undefined;
  const delta = before && { added: difference(sites, before), removed: difference(before, sites) };
  const baseline = before && summarize(before);
  const report = { scope, revision, source: 'working tree', base, totals, baseline, delta, sites };
  const format = (m: ReturnType<typeof metric> | undefined) => !m || m.percent === null ? '— (0/0)' : m.percent + '% (' + m.hits + '/' + m.total + ')';
  const formatRegistry = (r: typeof totals.registryAdoption | undefined) => !r || r.percent === null ? '—' : r.percent + '% (' + r.used + '/' + r.total + ')';

  const surfaceNames = PRODUCT_SURFACES.map(s => s.name).filter(
    name => totals.coverageBySurface[name] || baseline?.coverageBySurface[name],
  );
  const familyNames = [...new Set([
    ...Object.keys(totals.coverageByFamily),
    ...Object.keys(baseline?.coverageByFamily ?? {}),
  ])];

  const md = [
    '# UI adoption and style metrics',
    '',
    scope,
    '',
    'Working tree at ' + revision + (base ? ' compared with ' + base : ''),
    '',
    '| Metric | Current | Base |',
    '| --- | ---: | ---: |',
    '| Component library coverage (overall) | ' + format(totals.coverage) + ' | ' + (baseline ? format(baseline.coverage) : '—') + ' |',
    '| Enforced coverage (Button + Slider) | ' + format(totals.enforcedCoverage) + ' | ' + (baseline ? format(baseline.enforcedCoverage) : '—') + ' |',
    '| Deprecated IconButton occurrences | ' + (totals.deprecatedControls.IconButton ?? 0) + ' | ' + (baseline ? String(baseline.deprecatedControls.IconButton ?? 0) : '—') + ' |',
    '| Registry utilization | ' + formatRegistry(totals.registryAdoption) + ' | ' + (baseline ? formatRegistry(baseline.registryAdoption) : '—') + ' |',
    '| Detached style rate | ' + format(totals.detached) + ' | ' + (baseline ? format(baseline.detached) : '—') + ' |',
    '',
    '## Coverage by surface',
    '',
    '| Surface | Overall | Base | Enforced (Button + Slider) | Deprecated IconButton |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...surfaceNames.map(name => {
      const detail = surfaceDetail(sites, name);
      return '| ' + name + ' | ' + format(totals.coverageBySurface[name]) + ' | ' + (baseline ? format(baseline.coverageBySurface[name]) : '—') + ' | ' + format(detail.enforced) + ' | ' + detail.deprecatedIconButtons + ' |';
    }),
    '',
    '## Coverage by control family',
    '',
    '| Family | Tier | Current | Base |',
    '| --- | --- | ---: | ---: |',
    ...familyNames.map(name =>
      '| ' + name + ' | ' + (ENFORCED_FAMILIES.has(name) ? 'enforced' : 'opt-in') + ' | ' + format(totals.coverageByFamily[name]) + ' | ' + (baseline ? format(baseline.coverageByFamily[name]) : '—') + ' |',
    ),
    '',
    '## Controls and detached styles',
    '',
    ...Object.entries(totals.controls).map(([name, count]) => '- ' + name + ': ' + count),
    '- Registry components adopted (' + totals.registryAdoption.used + '/' + totals.registryAdoption.total + '): ' + (totals.registryAdoption.usedNames.join(', ') || 'none'),
    ...Object.entries(totals.stylesByFamily).filter(([key]) => key !== 'dynamic').map(([name, m]) => '- ' + name + ' detached: ' + format(m)),
    '- Unknown style occurrences: ' + (totals.styles.unknown ?? 0),
    '',
  ];
  const issue = (site: Site) => site.status === 'detached' || (site.kind === 'control' && site.status !== 'library');
  for (const [label, list] of Object.entries(delta ? { 'New findings': delta.added, 'Resolved findings': delta.removed, 'Current findings': sites } : { 'Current findings': sites })) {
    const findings = list.filter(issue);
    md.push('## ' + label + ' (' + findings.length + ')', '', ...findings.slice(0, 12).map(site => '- ' + site.file + ':' + site.line + ' — ' + site.status + ' · ' + site.value.replace(/\s+/g, ' ')), '');
  }
  md.push('Full locations, including unknowns and changes to adopted controls, are in report.json.');
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  writeFileSync(path.join(out, 'report.md'), md.join('\n') + '\n');
  console.log(md.join('\n'));
}
if (import.meta.main) await main();
