import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const BANNED_ICON_PACKAGES = [
  'lucide-react',
  'react-icons',
  '@heroicons/react',
  '@radix-ui/react-icons',
  '@tabler/icons-react',
  '@phosphor-icons/react',
  '@remixicon/react',
  '@lobehub/icons',
] as const;

const SCAN_DIRS = ['web/src'] as const;

export interface IconLintViolation {
  file: string;
  line: number;
  rule:
    | 'no-banned-icon-package'
    | 'no-odui-icons-barrel'
    | 'valid-odui-icon-subpath'
    | 'no-dynamic-icon-import'
    | 'no-odui-icon-stroke-or-fill-prop';
  message: string;
}

export interface IconLintOptions {
  rootDir: string;
  manifestNames?: ReadonlySet<string>;
  scanDirs?: readonly string[];
}

interface IconsManifest {
  icons: ReadonlyArray<{ name: string; export: string }>;
}

export function loadOduiIconManifestNames(rootDir: string): Set<string> {
  const manifestPath = path.join(rootDir, 'node_modules/open-design-ui/icons-manifest.json');
  const raw = readFileSync(manifestPath, 'utf8');
  const parsed = JSON.parse(raw) as IconsManifest;
  return new Set(parsed.icons.map((entry) => entry.name));
}

function walkSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build') continue;
      files.push(...walkSourceFiles(full));
    } else if (/\.(?:tsx?|jsx?)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      files.push(full);
    }
  }
  return files;
}

function getLine(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function isBannedIconSpecifier(specifier: string): boolean {
  return BANNED_ICON_PACKAGES.some(
    (pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`),
  );
}

function collectStringFragments(expr: ts.Expression): string[] {
  const fragments: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      fragments.push(node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      fragments.push(node.head.text);
      for (const span of node.templateSpans) {
        visit(span.expression);
        fragments.push(span.literal.text);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(expr);
  return fragments;
}

function getStringAttrValue(attr: ts.JsxAttribute): string | null {
  if (!attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
  if (
    ts.isJsxExpression(attr.initializer) &&
    attr.initializer.expression &&
    ts.isStringLiteral(attr.initializer.expression)
  ) {
    return attr.initializer.expression.text;
  }
  return null;
}

function isTypeOnlyImportDeclaration(stmt: ts.ImportDeclaration): boolean {
  const clause = stmt.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  if (clause.name) return false;
  if (!clause.namedBindings) return false;
  if (ts.isNamespaceImport(clause.namedBindings)) return false;
  return (
    clause.namedBindings.elements.length > 0 &&
    clause.namedBindings.elements.every((el) => el.isTypeOnly)
  );
}

export function checkIconImports(options: IconLintOptions): IconLintViolation[] {
  const rootDir = path.resolve(options.rootDir);
  const manifestNames = options.manifestNames ?? loadOduiIconManifestNames(rootDir);
  const scanDirs = options.scanDirs ?? SCAN_DIRS;

  const violations: IconLintViolation[] = [];

  const files = scanDirs
    .flatMap((dir) => walkSourceFiles(path.join(rootDir, dir)))
    .sort();

  for (const absFile of files) {
    const relFile = path.relative(rootDir, absFile).split(path.sep).join('/');
    const src = readFileSync(absFile, 'utf8');
    const scriptKind =
      absFile.endsWith('.tsx') || absFile.endsWith('.jsx')
        ? ts.ScriptKind.TSX
        : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(absFile, src, ts.ScriptTarget.Latest, true, scriptKind);

    const oduiLocalIcons = new Map<string, string>(); // localName -> icon subpath

    for (const stmt of sf.statements) {
      if (
        ts.isExportDeclaration(stmt) &&
        stmt.moduleSpecifier &&
        ts.isStringLiteralLike(stmt.moduleSpecifier)
      ) {
        const specifier = stmt.moduleSpecifier.text;
        const line = getLine(sf, stmt.getStart(sf));
        if (isBannedIconSpecifier(specifier)) {
          violations.push({
            file: relFile,
            line,
            rule: 'no-banned-icon-package',
            message: `Disallowed icon re-export from "${specifier}". Use direct subpath imports from "open-design-ui/icons/<name>".`,
          });
        } else if (specifier === 'open-design-ui/icons' && !stmt.isTypeOnly) {
          violations.push({
            file: relFile,
            line,
            rule: 'no-odui-icons-barrel',
            message:
              'Avoid barrel re-exports from "open-design-ui/icons". Use direct subpath imports "open-design-ui/icons/<name>".',
          });
        } else if (specifier.startsWith('open-design-ui/icons/')) {
          const iconName = specifier.slice('open-design-ui/icons/'.length);
          if (iconName !== 'manifest.json' && !manifestNames.has(iconName)) {
            violations.push({
              file: relFile,
              line,
              rule: 'valid-odui-icon-subpath',
              message: `Unknown open-design-ui icon "${iconName}" in re-export. Check node_modules/open-design-ui/icons-manifest.json for valid names.`,
            });
          }
        }
        continue;
      }

      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteralLike(stmt.moduleSpecifier)) continue;
      const specifier = stmt.moduleSpecifier.text;
      const line = getLine(sf, stmt.getStart(sf));

      if (isBannedIconSpecifier(specifier)) {
        violations.push({
          file: relFile,
          line,
          rule: 'no-banned-icon-package',
          message: `Disallowed icon package "${specifier}". Use direct subpath imports from "open-design-ui/icons/<name>".`,
        });
        continue;
      }

      if (specifier === 'open-design-ui/icons') {
        if (!isTypeOnlyImportDeclaration(stmt)) {
          violations.push({
            file: relFile,
            line,
            rule: 'no-odui-icons-barrel',
            message:
              'Avoid runtime barrel imports from "open-design-ui/icons". Import each icon directly via "open-design-ui/icons/<name>" (type-only imports remain allowed).',
          });
        }
        continue;
      }

      if (specifier.startsWith('open-design-ui/icons/')) {
        const iconName = specifier.slice('open-design-ui/icons/'.length);
        if (iconName === 'manifest.json') continue;

        if (!manifestNames.has(iconName)) {
          violations.push({
            file: relFile,
            line,
            rule: 'valid-odui-icon-subpath',
            message: `Unknown open-design-ui icon "${iconName}". Check node_modules/open-design-ui/icons-manifest.json for valid names.`,
          });
          continue;
        }

        const clause = stmt.importClause;
        if (!clause?.name || clause.namedBindings) {
          violations.push({
            file: relFile,
            line,
            rule: 'valid-odui-icon-subpath',
            message: `Use a default import for "${specifier}" (e.g. import RiCloseLine from 'open-design-ui/icons/close-line').`,
          });
          continue;
        }
        if (!clause.isTypeOnly) {
          oduiLocalIcons.set(clause.name.text, iconName);
        }
      }
    }

    const inspectNode = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.arguments.length > 0 &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
      ) {
        const arg = node.arguments[0];
        const line = getLine(sf, node.getStart(sf));
        if (ts.isStringLiteralLike(arg)) {
          const specifier = arg.text;
          if (isBannedIconSpecifier(specifier)) {
            violations.push({
              file: relFile,
              line,
              rule: 'no-banned-icon-package',
              message: `Disallowed dynamic import from "${specifier}". Use direct static imports from "open-design-ui/icons/<name>".`,
            });
          } else if (specifier === 'open-design-ui/icons') {
            violations.push({
              file: relFile,
              line,
              rule: 'no-odui-icons-barrel',
              message:
                'Avoid dynamic barrel import from "open-design-ui/icons". Import each icon directly via "open-design-ui/icons/<name>".',
            });
          } else if (specifier.startsWith('open-design-ui/icons/')) {
            const iconName = specifier.slice('open-design-ui/icons/'.length);
            if (iconName !== 'manifest.json' && !manifestNames.has(iconName)) {
              violations.push({
                file: relFile,
                line,
                rule: 'valid-odui-icon-subpath',
                message: `Unknown open-design-ui icon "${iconName}" in dynamic import. Check node_modules/open-design-ui/icons-manifest.json for valid names.`,
              });
            }
          }
        } else {
          // Reject interpolated or computed dynamic imports/requires targeting icon packages
          // (e.g. import(`open-design-ui/icons/${name}`) or import('lucide-react/' + suffix)).
          const joined = collectStringFragments(arg).join('');
          const hitsOduiIcons =
            joined.includes('open-design-ui/icons') || joined.includes('open-design-ui\\icons');
          const hitsBanned = BANNED_ICON_PACKAGES.some((pkg) => joined.includes(pkg));
          if (hitsBanned) {
            violations.push({
              file: relFile,
              line,
              rule: 'no-banned-icon-package',
              message:
                'Disallowed computed dynamic import targeting a banned icon package. Use direct static imports from "open-design-ui/icons/<name>".',
            });
          } else if (hitsOduiIcons) {
            violations.push({
              file: relFile,
              line,
              rule: 'no-dynamic-icon-import',
              message:
                'Disallowed computed/interpolated dynamic import from "open-design-ui/icons/*". Use a static literal subpath so icons stay manifest-verified and tree-shakable.',
            });
          }
        }
      }

      if (
        oduiLocalIcons.size > 0 &&
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))
      ) {
        const tag = node.tagName;
        if (ts.isIdentifier(tag) && oduiLocalIcons.has(tag.text)) {
          const iconName = oduiLocalIcons.get(tag.text)!;
          for (const prop of node.attributes.properties) {
            if (!ts.isJsxAttribute(prop)) continue;
            const attrName = prop.name.getText(sf);
            if (attrName === 'strokeWidth') {
              violations.push({
                file: relFile,
                line: getLine(sf, prop.getStart(sf)),
                rule: 'no-odui-icon-stroke-or-fill-prop',
                message: `Do not pass "strokeWidth" to fill-based open-design-ui icon <${tag.text}> ("${iconName}").`,
              });
            } else if (attrName === 'fill') {
              const val = getStringAttrValue(prop);
              if (val === 'none' || val === 'currentColor') {
                violations.push({
                  file: relFile,
                  line: getLine(sf, prop.getStart(sf)),
                  rule: 'no-odui-icon-stroke-or-fill-prop',
                  message:
                    val === 'none'
                      ? `Do not pass fill="none" to open-design-ui icon <${tag.text}> ("${iconName}"); Remix icons are fill-based and become invisible.`
                      : `Do not pass fill="currentColor" to <${tag.text}> ("${iconName}"); import the "*-fill" icon variant instead if a solid glyph is needed.`,
                });
              }
            }
          }
        }
      }
      ts.forEachChild(node, inspectNode);
    };
    inspectNode(sf);
  }

  return violations;
}

function main(): void {
  const rootDir = process.cwd();
  const violations = checkIconImports({ rootDir });
  if (violations.length === 0) {
    console.log('Icon import lint passed (0 violations; 100% open-design-ui/icons).');
    return;
  }

  console.error(`Icon import lint failed with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
