import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const defaultRepoRoot = path.resolve(import.meta.dirname, "..");

export type GuardCheckResult = {
  name: string;
  passed: boolean;
  violations: string[];
};

type GuardCheck = {
  name: string;
  run: (rootDir: string) => Promise<GuardCheckResult>;
};

function toRepositoryPath(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).split(path.sep).join("/");
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function stripJsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function extractModuleSpecifiers(source: string): string[] {
  const cleaned = stripJsComments(source);
  const specifiers: string[] = [];
  const patterns = [
    /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/gm,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of cleaned.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

const sourceSkippedDirectories = new Set([
  ".astro",
  ".git",
  ".next",
  ".od",
  ".od-data",
  ".od-e2e",
  ".tmp",
  "build",
  "dist",
  "node_modules",
  "out",
  "reports",
  "test-results",
]);

const residualExtensions = new Set([".js", ".mjs", ".cjs"]);

const residualSkippedDirectories = new Set([
  ".agents",
  ".astro",
  ".claude",
  ".claude-sessions",
  ".codex",
  ".cursor",
  ".git",
  ".od",
  ".od-e2e",
  ".opencode",
  ".task",
  ".tmp",
  ".vite",
  "dist",
  "node_modules",
  "out",
]);

const residualAllowedExactPaths = new Set([
  // esbuild config entrypoints are executed directly by Node before package
  // dist output exists.
  "packages/contracts/esbuild.config.mjs",
  "packages/platform/esbuild.config.mjs",
  "packages/sidecar/esbuild.config.mjs",
  "packages/sidecar-proto/esbuild.config.mjs",
  // Maintainer utility scripts ported from the media branch. They are
  // executed directly by Node and are not loaded by the app runtime.
  "scripts/import-prompt-templates.mjs",
  "scripts/postinstall.mjs",
  "apps/packaged/esbuild.config.mjs",
  // Browser service workers must be served as JavaScript files.
  "apps/web/public/od-notifications-sw.js",
  "scripts/bake-html-ppt-examples.mjs",
  "scripts/scaffold-html-ppt-skills.mjs",
  "scripts/sync-hyperframes-skill.mjs",
  "scripts/verify-media-models.mjs",
  "tools/dev/bin/tools-dev.mjs",
  "tools/dev/esbuild.config.mjs",
  "tools/pack/bin/tools-pack.mjs",
  "tools/pack/esbuild.config.mjs",
  "tools/pack/resources/mac/notarize.cjs",
  // electron-builder hook path; CJS compatibility entry used by tools-pack desktop builds.
  "tools/pack/resources/web-standalone-after-pack.cjs",
]);

const residualAllowedPathPrefixes = [
  "apps/daemon/dist/",
  "apps/web/.next/",
  "apps/web/out/",
  "generated/",
  "e2e/playwright-report/",
  "e2e/reports/html/",
  "e2e/reports/playwright-html-report/",
  "e2e/reports/test-results/",
  "e2e/ui/.od-data/",
  "e2e/ui/reports/playwright-html-report/",
  "e2e/ui/reports/test-results/",
  "e2e/ui/test-results/",
  // Vendored upstream HyperFrames skill helper scripts.
  "skills/hyperframes/scripts/",
  // Vendored upstream html-ppt skill runtime assets (lewislulu/html-ppt-skill).
  "skills/html-ppt/assets/",
  "test-results/",
  "vendor/",
];

function isResidualAllowedPath(repositoryPath: string): boolean {
  if (residualAllowedExactPaths.has(repositoryPath)) return true;
  return residualAllowedPathPrefixes.some((prefix) => repositoryPath.startsWith(prefix));
}

function isResidualSkippedDirectoryName(directoryName: string): boolean {
  return (
    residualSkippedDirectories.has(directoryName) ||
    directoryName === ".next" ||
    directoryName.startsWith(".next-")
  );
}

async function collectRepositoryFiles(
  rootDir: string,
  directory: string,
  skippedDirectoryNames = sourceSkippedDirectories,
): Promise<string[]> {
  if (!(await pathExists(directory))) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (skippedDirectoryNames.has(entry.name) || entry.name.startsWith(".next-")) continue;
      files.push(...(await collectRepositoryFiles(rootDir, fullPath, skippedDirectoryNames)));
      continue;
    }
    if (entry.isFile()) files.push(toRepositoryPath(rootDir, fullPath));
  }

  return files;
}

async function collectResidualJavaScript(rootDir: string, directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const residualFiles: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    const repositoryPath = toRepositoryPath(rootDir, fullPath);

    if (entry.isDirectory()) {
      if (isResidualSkippedDirectoryName(entry.name) || isResidualAllowedPath(`${repositoryPath}/`)) {
        continue;
      }

      residualFiles.push(...(await collectResidualJavaScript(rootDir, fullPath)));
      continue;
    }

    if (!entry.isFile() || !residualExtensions.has(path.extname(entry.name))) {
      continue;
    }

    if (isResidualAllowedPath(repositoryPath)) {
      continue;
    }

    residualFiles.push(repositoryPath);
  }

  return residualFiles;
}

export async function checkResidualJavaScript(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const residualFiles = await collectResidualJavaScript(rootDir, rootDir);
  return {
    name: "residual JavaScript",
    passed: residualFiles.length === 0,
    violations: residualFiles.map(
      (filePath) => `${filePath} -> convert to TypeScript or add a documented allowlist entry in scripts/guard.ts`,
    ),
  };
}

const testLayoutScopedDirectories = ["apps", "packages", "tools"];
const testLayoutSkippedDirectories = new Set([".next", ".od-data", "dist", "node_modules", "out", "reports", "test-results"]);

function isTestFile(fileName: string): boolean {
  return /\.test\.tsx?$/.test(fileName);
}

function expectedTestPath(repositoryPath: string): string {
  const [scope, project, ...relativeParts] = repositoryPath.split("/");
  if (!testLayoutScopedDirectories.includes(scope ?? "") || project == null || relativeParts.length === 0) {
    return repositoryPath;
  }

  const normalizedRelativeParts = relativeParts[0] === "src" ? relativeParts.slice(1) : relativeParts;
  return [scope, project, "tests", ...normalizedRelativeParts].join("/");
}

function isAllowedScopedTestPath(repositoryPath: string): boolean {
  const [scope, project, directory] = repositoryPath.split("/");
  return testLayoutScopedDirectories.includes(scope ?? "") && project != null && directory === "tests";
}

async function collectTestLayoutViolations(rootDir: string, directory: string): Promise<string[]> {
  if (!(await pathExists(directory))) return [];
  const entries = await readdir(directory, { withFileTypes: true });
  const violations: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (testLayoutSkippedDirectories.has(entry.name)) continue;
      violations.push(...(await collectTestLayoutViolations(rootDir, fullPath)));
      continue;
    }

    if (!entry.isFile() || !isTestFile(entry.name)) continue;

    const repositoryPath = toRepositoryPath(rootDir, fullPath);
    if (!isAllowedScopedTestPath(repositoryPath)) {
      violations.push(`${repositoryPath} -> ${expectedTestPath(repositoryPath)}`);
    }
  }

  return violations;
}

export async function checkTestLayout(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations = (
    await Promise.all(
      testLayoutScopedDirectories.map((directory) =>
        collectTestLayoutViolations(rootDir, path.join(rootDir, directory)),
      ),
    )
  ).flat();

  return {
    name: "test layout",
    passed: violations.length === 0,
    violations,
  };
}

const e2eSkippedDirectories = new Set([".od-data", "node_modules", "reports", "test-results"]);
const e2eAllowedScripts = ["test", "typecheck"];

export async function checkE2eLayout(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const e2eRoot = path.join(rootDir, "e2e");
  if (!(await pathExists(e2eRoot))) {
    return { name: "e2e layout", passed: true, violations };
  }

  const packageJsonPath = path.join(e2eRoot, "package.json");
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
    scripts?: Record<string, unknown>;
  };
  const scriptNames = Object.keys(packageJson.scripts ?? {}).sort();
  if (scriptNames.join("\0") !== e2eAllowedScripts.join("\0")) {
    violations.push(
      `e2e/package.json scripts must be exactly ${e2eAllowedScripts.join(", ")} (found: ${scriptNames.join(", ")})`,
    );
  }

  for (const repositoryPath of await collectRepositoryFiles(rootDir, e2eRoot, e2eSkippedDirectories)) {
    if (
      repositoryPath === "e2e/package.json" ||
      repositoryPath === "e2e/tsconfig.json" ||
      repositoryPath === "e2e/vitest.config.ts" ||
      repositoryPath === "e2e/playwright.config.ts" ||
      repositoryPath === "e2e/AGENTS.md"
    ) {
      continue;
    }

    if (repositoryPath.startsWith("e2e/specs/")) {
      if (!/\.spec\.ts$/.test(repositoryPath)) {
        violations.push(`${repositoryPath} -> e2e specs must be *.spec.ts`);
      }
      continue;
    }

    if (repositoryPath.startsWith("e2e/tests/")) {
      if (!/\.test\.ts$/.test(repositoryPath)) {
        violations.push(`${repositoryPath} -> e2e tests must be *.test.ts`);
      }
      continue;
    }

    if (repositoryPath.startsWith("e2e/ui/")) {
      const relativePath = repositoryPath.slice("e2e/ui/".length);
      if (relativePath.includes("/") || !/\.test\.ts$/.test(repositoryPath)) {
        violations.push(`${repositoryPath} -> e2e UI files must be flat Playwright *.test.ts files under ui/`);
      }
      continue;
    }

    if (repositoryPath.startsWith("e2e/resources/")) {
      const relativePath = repositoryPath.slice("e2e/resources/".length);
      if (relativePath.includes("/") || !/\.ts$/.test(repositoryPath)) {
        violations.push(`${repositoryPath} -> e2e resources must be flat TypeScript files under resources/`);
      }
      continue;
    }

    if (repositoryPath.startsWith("e2e/lib/")) {
      if (!/\.ts$/.test(repositoryPath)) {
        violations.push(`${repositoryPath} -> e2e lib files must be TypeScript`);
      }
      continue;
    }

    if (repositoryPath.startsWith("e2e/scripts/")) {
      if (repositoryPath !== "e2e/scripts/playwright.ts") {
        violations.push(`${repositoryPath} -> e2e scripts currently allow only scripts/playwright.ts`);
      }
      continue;
    }

    violations.push(
      `${repositoryPath} -> e2e source files must live in specs/, tests/, ui/, resources/, lib/, or scripts/playwright.ts`,
    );
  }

  return {
    name: "e2e layout",
    passed: violations.length === 0,
    violations,
  };
}

const webTestSkippedDirectories = new Set([".od-data", "reports", "test-results"]);

export async function checkWebTestLayout(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const webTestsRoot = path.join(rootDir, "apps", "web", "tests");

  for (const repositoryPath of await collectRepositoryFiles(rootDir, webTestsRoot, webTestSkippedDirectories)) {
    if (repositoryPath.startsWith("apps/web/tests/vitest/") || repositoryPath.startsWith("apps/web/tests/playwright/")) {
      violations.push(
        `${repositoryPath} -> web tests should stay lightweight under apps/web/tests/ without vitest/playwright nesting`,
      );
      continue;
    }

    if (/\.(spec|test)\.tsx?$/.test(repositoryPath) && !/\.test\.tsx?$/.test(repositoryPath)) {
      violations.push(`${repositoryPath} -> web Vitest test files must be *.test.ts or *.test.tsx`);
    }
  }

  return {
    name: "web test layout",
    passed: violations.length === 0,
    violations,
  };
}

const toolsRootAllowlist = new Map<string, { kind: "directory" | "file"; required: boolean }>([
  // Keep top-level tools intentionally small. `tools/launcher` was an incoming
  // Windows shim experiment from PR #683 and is not an active repo boundary.
  ["AGENTS.md", { kind: "file", required: false }],
  ["dev", { kind: "directory", required: true }],
  ["pack", { kind: "directory", required: true }],
]);

export async function checkToolsLayout(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const toolsRoot = path.join(rootDir, "tools");
  if (!(await pathExists(toolsRoot))) {
    return { name: "tools layout", passed: true, violations };
  }

  const entries = await readdir(toolsRoot, { withFileTypes: true });
  const seen = new Set<string>();

  for (const entry of entries) {
    const expected = toolsRootAllowlist.get(entry.name);
    const repositoryPath = `tools/${entry.name}${entry.isDirectory() ? "/" : ""}`;

    if (expected == null) {
      violations.push(`${repositoryPath} -> tools/ top-level entries are allowlisted; expected only dev/, pack/, and optional AGENTS.md`);
      continue;
    }

    seen.add(entry.name);
    if (expected.kind === "directory" && !entry.isDirectory()) {
      violations.push(`${repositoryPath} -> expected tools/${entry.name}/ to be a directory`);
    }
    if (expected.kind === "file" && !entry.isFile()) {
      violations.push(`${repositoryPath} -> expected tools/${entry.name} to be a file`);
    }
  }

  for (const [entryName, expected] of toolsRootAllowlist) {
    if (expected.required && !seen.has(entryName)) {
      violations.push(
        `tools/${entryName}${expected.kind === "directory" ? "/" : ""} -> required tools boundary is missing`,
      );
    }
  }

  return {
    name: "tools layout",
    passed: violations.length === 0,
    violations,
  };
}

const forbiddenRootScripts = new Set([
  "dev",
  "dev:all",
  "daemon",
  "preview",
  "start",
  "build",
  "test",
  "e2e",
  "test:e2e",
  "test:ui",
]);

const requiredRootScripts = ["guard", "typecheck", "tools-dev", "tools-pack"];

export async function checkRootScriptsBoundary(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const pkgPath = path.join(rootDir, "package.json");
  if (!(await pathExists(pkgPath))) {
    return { name: "root scripts boundary", passed: true, violations };
  }

  const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { scripts?: Record<string, unknown> };
  const scripts = pkg.scripts ?? {};
  for (const scriptName of Object.keys(scripts)) {
    if (forbiddenRootScripts.has(scriptName) || /^(?:e2e|test):/.test(scriptName)) {
      violations.push(
        `package.json -> forbidden root script "${scriptName}"; use pnpm tools-dev, pnpm tools-pack, or pnpm --filter <package> ...`,
      );
    }
  }
  for (const req of requiredRootScripts) {
    if (!(req in scripts)) {
      violations.push(`package.json -> missing required root script "${req}"`);
    }
  }

  return {
    name: "root scripts boundary",
    passed: violations.length === 0,
    violations,
  };
}

const removedDirectories = ["apps/nextjs", "packages/shared"];
const forbiddenSourceNeedles = [
  { needle: "apps/nextjs", reason: "apps/nextjs has been removed; use apps/web" },
  { needle: "packages/shared", reason: "packages/shared has been removed; use packages/contracts, sidecar-proto, sidecar, or platform" },
  { needle: "@open-design/shared", reason: "@open-design/shared has been removed" },
  { needle: "NEXT_PORT", reason: "NEXT_PORT is forbidden; use OD_PORT and OD_WEB_PORT" },
];
const removedRefsIgnoredFiles = new Set(["scripts/guard.ts", "e2e/tests/guard-enforcement.test.ts"]);

export async function checkRemovedPathsAndRefs(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];

  for (const removedDir of removedDirectories) {
    if (await pathExists(path.join(rootDir, removedDir))) {
      violations.push(`${removedDir}/ -> removed legacy directory must not be restored`);
    }
  }

  const scanRoots = ["apps", "packages", "tools", "e2e", "scripts"];
  for (const base of scanRoots) {
    for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, base))) {
      if (removedRefsIgnoredFiles.has(relPath)) continue;
      if (!/\.(?:ts|tsx|mjs|cjs|js|json)$/.test(relPath)) continue;
      const content = await readFile(path.join(rootDir, relPath), "utf8");
      for (const { needle, reason } of forbiddenSourceNeedles) {
        const pattern = needle === "NEXT_PORT" ? /\bNEXT_PORT\b/ : new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        if (pattern.test(content)) {
          violations.push(`${relPath} -> contains forbidden reference "${needle}" (${reason})`);
        }
      }
    }
  }

  return {
    name: "removed paths and legacy env refs",
    passed: violations.length === 0,
    violations,
  };
}

const forbiddenContractsDependencies = new Set(["next", "express", "better-sqlite3", "electron"]);
const forbiddenContractsImportPatterns = [
  /^next(?:\/|$)/,
  /^express(?:\/|$)/,
  /^better-sqlite3(?:\/|$)/,
  /^electron(?:\/|$)/,
  /^node:/,
  /^@open-design\//,
];
export async function checkContractsPurity(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const contractsRoot = path.join(rootDir, "packages", "contracts");
  if (!(await pathExists(contractsRoot))) {
    return { name: "contracts purity", passed: true, violations };
  }

  const pkgPath = path.join(contractsRoot, "package.json");
  if (await pathExists(pkgPath)) {
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    for (const dep of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]) {
      if (forbiddenContractsDependencies.has(dep) || dep.startsWith("@open-design/")) {
        violations.push(`packages/contracts/package.json -> forbidden dependency "${dep}"`);
      }
    }
  }

  const tsconfigPath = path.join(contractsRoot, "tsconfig.json");
  if (await pathExists(tsconfigPath)) {
    const tsconfig = JSON.parse(await readFile(tsconfigPath, "utf8")) as {
      compilerOptions?: { lib?: string[]; types?: string[] };
    };
    const libs = tsconfig.compilerOptions?.lib ?? [];
    if (libs.some((entry) => /^dom(?:\.|$)/i.test(entry))) {
      violations.push("packages/contracts/tsconfig.json -> compilerOptions.lib must not include DOM");
    }
    const types = tsconfig.compilerOptions?.types ?? [];
    if (types.some((entry) => entry === "node")) {
      violations.push("packages/contracts/tsconfig.json -> compilerOptions.types must not include node");
    }
  }

  for (const relPath of await collectRepositoryFiles(rootDir, path.join(contractsRoot, "src"))) {
    if (!/\.tsx?$/.test(relPath)) continue;
    const raw = await readFile(path.join(rootDir, relPath), "utf8");
    for (const specifier of extractModuleSpecifiers(raw)) {
      if (forbiddenContractsImportPatterns.some((pattern) => pattern.test(specifier))) {
        violations.push(`${relPath} -> packages/contracts must stay pure TypeScript (forbidden import "${specifier}")`);
      }
    }
  }

  return {
    name: "contracts purity",
    passed: violations.length === 0,
    violations,
  };
}

const genericPackages = ["sidecar", "platform"];
const forbiddenGenericDeps = new Set([
  "@open-design/sidecar-proto",
  "@open-design/daemon",
  "@open-design/web",
  "@open-design/desktop",
  "@open-design/packaged",
]);
const forbiddenGenericLiterals = ["--od-stamp-", "OD_PORT", "OD_WEB_PORT", "tools-dev", "tools-pack"];

export async function checkGenericPackagesNeutrality(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];

  for (const pkgName of genericPackages) {
    const pkgRoot = path.join(rootDir, "packages", pkgName);
    if (!(await pathExists(pkgRoot))) continue;

    const pkgJsonPath = path.join(pkgRoot, "package.json");
    if (await pathExists(pkgJsonPath)) {
      const pkg = JSON.parse(await readFile(pkgJsonPath, "utf8")) as {
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
      };
      for (const dep of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]) {
        if (forbiddenGenericDeps.has(dep)) {
          violations.push(`packages/${pkgName}/package.json -> generic package must not depend on "${dep}"`);
        }
      }
    }

    for (const relPath of await collectRepositoryFiles(rootDir, path.join(pkgRoot, "src"))) {
      if (!/\.tsx?$/.test(relPath)) continue;
      const raw = await readFile(path.join(rootDir, relPath), "utf8");
      for (const specifier of extractModuleSpecifiers(raw)) {
        if (forbiddenGenericDeps.has(specifier) || [...forbiddenGenericDeps].some((d) => specifier.startsWith(`${d}/`))) {
          violations.push(`${relPath} -> generic package must not import "${specifier}"`);
        }
      }
      const cleaned = stripJsComments(raw);
      for (const literal of forbiddenGenericLiterals) {
        if (cleaned.includes(literal)) {
          violations.push(`${relPath} -> generic package must not hardcode Open Design token "${literal}"`);
        }
      }
    }
  }

  return {
    name: "generic packages neutrality",
    passed: violations.length === 0,
    violations,
  };
}

export async function checkCrossAppPrivateImports(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const appsRoot = path.join(rootDir, "apps");
  if (!(await pathExists(appsRoot))) {
    return { name: "cross-app private imports", passed: true, violations };
  }

  const appEntries = await readdir(appsRoot, { withFileTypes: true });
  const appNames = appEntries.filter((e) => e.isDirectory()).map((e) => e.name);

  for (const appName of appNames) {
    const appDir = path.join(appsRoot, appName);
    for (const relPath of await collectRepositoryFiles(rootDir, appDir)) {
      if (!/\.tsx?$/.test(relPath)) continue;
      const raw = await readFile(path.join(rootDir, relPath), "utf8");
      const fileDir = path.dirname(path.join(rootDir, relPath));

      for (const specifier of extractModuleSpecifiers(raw)) {
        if (specifier.startsWith(".")) {
          const resolvedRel = toRepositoryPath(rootDir, path.resolve(fileDir, specifier));
          const match = resolvedRel.match(/^apps\/([^/]+)\/(src|tests)(?:\/|$)/);
          if (match?.[1] && match[1] !== appName) {
            violations.push(
              `${relPath} -> app "${appName}" must not import private ${match[2]}/ of app "${match[1]}" ("${specifier}")`,
            );
          }
        }

        if (appName === "web" && (relPath.startsWith("apps/web/src/") || relPath.startsWith("apps/web/app/"))) {
          if (
            specifier === "@open-design/daemon" ||
            specifier.startsWith("@open-design/daemon/") ||
            specifier === "better-sqlite3" ||
            specifier === "express"
          ) {
            violations.push(`${relPath} -> apps/web must not import daemon/privileged dependency "${specifier}"`);
          }
        }

        if (appName === "daemon" && relPath.startsWith("apps/daemon/src/")) {
          if (specifier === "@open-design/web" || specifier.startsWith("@open-design/web/")) {
            violations.push(`${relPath} -> apps/daemon must not import "${specifier}"`);
          }
        }
      }
    }
  }

  return {
    name: "cross-app private imports",
    passed: violations.length === 0,
    violations,
  };
}

export async function checkSidecarBusinessIsolation(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const webBusinessRoots = ["apps/web/src", "apps/web/app"];
  for (const relRoot of webBusinessRoots) {
    for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, relRoot))) {
      if (!/\.tsx?$/.test(relPath)) continue;
      const raw = await readFile(path.join(rootDir, relPath), "utf8");
      for (const specifier of extractModuleSpecifiers(raw)) {
        if (
          specifier.startsWith("@open-design/sidecar") ||
          specifier === "@open-design/platform" ||
          specifier.startsWith("@open-design/platform/")
        ) {
          violations.push(`${relPath} -> web business code must not import sidecar/platform package "${specifier}"`);
        }
      }
    }
  }

  for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, "apps/daemon/src"))) {
    if (!/\.tsx?$/.test(relPath)) continue;
    if (relPath.startsWith("apps/daemon/src/sidecar/")) continue;
    const raw = await readFile(path.join(rootDir, relPath), "utf8");
    for (const specifier of extractModuleSpecifiers(raw)) {
      if (specifier.startsWith("@open-design/sidecar")) {
        violations.push(`${relPath} -> daemon business code must not import sidecar package "${specifier}"`);
      }
    }
  }

  return {
    name: "sidecar business isolation",
    passed: violations.length === 0,
    violations,
  };
}

const stampLiteralAllowedPrefixes = [
  "packages/sidecar-proto/src/",
  "packages/sidecar-proto/tests/",
  "packages/platform/tests/",
];
const stampLiteralIgnoredFiles = new Set(["scripts/guard.ts", "e2e/tests/guard-enforcement.test.ts"]);

export async function checkNoHandbuiltStampArgs(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  for (const base of ["apps", "packages", "tools", "e2e", "scripts"]) {
    for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, base))) {
      if (stampLiteralIgnoredFiles.has(relPath)) continue;
      if (stampLiteralAllowedPrefixes.some((prefix) => relPath.startsWith(prefix))) continue;
      if (!/\.(?:ts|tsx|mjs|cjs|js)$/.test(relPath)) continue;
      const cleaned = stripJsComments(await readFile(path.join(rootDir, relPath), "utf8"));
      if (cleaned.includes("--od-stamp-")) {
        violations.push(
          `${relPath} -> do not hand-build --od-stamp-* args; use createProcessStampArgs with OPEN_DESIGN_SIDECAR_CONTRACT`,
        );
      }
    }
  }

  return {
    name: "no hand-built stamp args",
    passed: violations.length === 0,
    violations,
  };
}

export async function checkLandingPageBoundaries(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const landingRoot = path.join(rootDir, "apps", "landing-page");
  if (!(await pathExists(landingRoot))) {
    return { name: "landing-page boundaries", passed: true, violations };
  }

  if (await pathExists(path.join(landingRoot, "src"))) {
    violations.push("apps/landing-page/src/ -> landing-page must keep source under app/, not src/");
  }

  const pkgPath = path.join(landingRoot, "package.json");
  if (await pathExists(pkgPath)) {
    const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    for (const dep of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]) {
      if (dep.startsWith("@open-design/")) {
        violations.push(`apps/landing-page/package.json -> landing-page must not depend on "${dep}"`);
      }
    }
  }

  const astroConfigPath = path.join(landingRoot, "astro.config.ts");
  if (await pathExists(astroConfigPath)) {
    const configSource = await readFile(astroConfigPath, "utf8");
    if (!/output\s*:\s*["']static["']/.test(configSource)) {
      violations.push("apps/landing-page/astro.config.ts -> must keep output: 'static'");
    }
  }

  for (const relPath of await collectRepositoryFiles(rootDir, path.join(landingRoot, "app"))) {
    if (!/\.(?:ts|tsx|astro)$/.test(relPath)) continue;
    const raw = await readFile(path.join(rootDir, relPath), "utf8");
    for (const specifier of extractModuleSpecifiers(raw)) {
      if (specifier.startsWith("@open-design/")) {
        violations.push(`${relPath} -> landing-page must not import product package "${specifier}"`);
      }
    }
  }

  const publicAssetsDir = path.join(landingRoot, "public", "assets");
  for (const relPath of await collectRepositoryFiles(rootDir, publicAssetsDir)) {
    if (/\.(?:png|jpe?g|webp)$/i.test(relPath)) {
      violations.push(
        `${relPath} -> do not commit mirrored bitmap assets under apps/landing-page/public/assets/; serve via R2 in app/image-assets.ts`,
      );
    }
  }

  return {
    name: "landing-page boundaries",
    passed: violations.length === 0,
    violations,
  };
}

const forbiddenE2eUiImports = [/^vitest(?:\/|$)/, /^@testing-library\//, /^jsdom(?:\/|$)/, /^react(?:-dom)?(?:\/|$)/];
const forbiddenE2eNodeImports = [/^@testing-library\//, /^jsdom(?:\/|$)/, /^react(?:-dom)?(?:\/|$)/];

export async function checkE2eImportLanes(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];

  for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, "e2e", "ui"), e2eSkippedDirectories)) {
    if (!/\.ts$/.test(relPath)) continue;
    const raw = await readFile(path.join(rootDir, relPath), "utf8");
    for (const specifier of extractModuleSpecifiers(raw)) {
      if (forbiddenE2eUiImports.some((pattern) => pattern.test(specifier))) {
        violations.push(`${relPath} -> e2e/ui/ is Playwright-only (forbidden import "${specifier}")`);
      }
    }
  }

  for (const lane of ["specs", "tests"]) {
    for (const relPath of await collectRepositoryFiles(
      rootDir,
      path.join(rootDir, "e2e", lane),
      e2eSkippedDirectories,
    )) {
      if (!/\.ts$/.test(relPath)) continue;
      const raw = await readFile(path.join(rootDir, relPath), "utf8");
      for (const specifier of extractModuleSpecifiers(raw)) {
        if (forbiddenE2eNodeImports.some((pattern) => pattern.test(specifier))) {
          violations.push(`${relPath} -> e2e/${lane}/ is Node Vitest-only (forbidden import "${specifier}")`);
        }
      }
    }
  }

  return {
    name: "e2e import lanes",
    passed: violations.length === 0,
    violations,
  };
}

const forbiddenPackResourceRefs = ["apps/web/public", "docs/assets", "docs/screenshots"];

export async function checkToolsPackResourceBoundary(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, "tools", "pack", "src"))) {
    if (!/\.tsx?$/.test(relPath)) continue;
    const cleaned = stripJsComments(await readFile(path.join(rootDir, relPath), "utf8"));
    for (const needle of forbiddenPackResourceRefs) {
      if (cleaned.includes(needle)) {
        violations.push(`${relPath} -> tools/pack must read resources from tools/pack/resources/, not "${needle}"`);
      }
    }
  }

  return {
    name: "tools/pack resource boundary",
    passed: violations.length === 0,
    violations,
  };
}

export async function checkDeviceFramesContract(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const framesDir = path.join(rootDir, "assets", "frames");
  if (!(await pathExists(framesDir))) {
    return { name: "device frames contract", passed: true, violations };
  }

  for (const relPath of await collectRepositoryFiles(rootDir, framesDir)) {
    if (!relPath.endsWith(".html")) continue;
    const html = await readFile(path.join(rootDir, relPath), "utf8");
    if (/https?:\/\//i.test(html)) {
      violations.push(`${relPath} -> device frames must be self-contained with no external http(s) URLs`);
    }
    if (!html.includes("screen")) {
      violations.push(`${relPath} -> device frame must implement the ?screen= query contract`);
    }
  }

  return {
    name: "device frames contract",
    passed: violations.length === 0,
    violations,
  };
}

export async function checkContractsEsmSpecifiers(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  const contractsSrc = path.join(rootDir, "packages", "contracts", "src");
  for (const relPath of await collectRepositoryFiles(rootDir, contractsSrc)) {
    if (!relPath.endsWith(".ts")) continue;
    const raw = await readFile(path.join(rootDir, relPath), "utf8");
    for (const specifier of extractModuleSpecifiers(raw)) {
      if (specifier.startsWith(".") && !specifier.endsWith(".js")) {
        violations.push(
          `${relPath} -> relative specifier "${specifier}" must use an explicit .js extension for NodeNext compatibility`,
        );
      }
    }
  }
  return {
    name: "contracts ESM specifiers",
    passed: violations.length === 0,
    violations,
  };
}

const legacyTsNocheckAllowlist = new Set([
  "apps/daemon/src/acp.ts",
  "apps/daemon/src/agents.ts",
  "apps/daemon/src/artifact-manifest.ts",
  "apps/daemon/src/claude-design-import.ts",
  "apps/daemon/src/claude-stream.ts",
  "apps/daemon/src/cli.ts",
  "apps/daemon/src/copilot-stream.ts",
  "apps/daemon/src/craft.ts",
  "apps/daemon/src/db.ts",
  "apps/daemon/src/deploy.ts",
  "apps/daemon/src/design-system-preview.ts",
  "apps/daemon/src/design-system-showcase.ts",
  "apps/daemon/src/design-systems.ts",
  "apps/daemon/src/document-preview.ts",
  "apps/daemon/src/frontmatter.ts",
  "apps/daemon/src/json-event-stream.ts",
  "apps/daemon/src/lint-artifact.ts",
  "apps/daemon/src/mcp.ts",
  "apps/daemon/src/media-config.ts",
  "apps/daemon/src/media-models.ts",
  "apps/daemon/src/media.ts",
  "apps/daemon/src/pi-rpc.ts",
  "apps/daemon/src/project-watchers.ts",
  "apps/daemon/src/projects.ts",
  "apps/daemon/src/prompt-templates.ts",
  "apps/daemon/src/qoder-stream.ts",
  "apps/daemon/src/runs.ts",
  "apps/daemon/src/server.ts",
  "apps/daemon/src/skills.ts",
  "apps/daemon/tests/acp.test.ts",
  "apps/daemon/tests/agents.test.ts",
  "apps/daemon/tests/connectors-routes.test.ts",
  "apps/daemon/tests/craft.test.ts",
  "apps/daemon/tests/json-event-stream.test.ts",
  "apps/daemon/tests/lint-artifact.test.ts",
  "apps/daemon/tests/live-artifacts-routes.test.ts",
  "apps/daemon/tests/mcp-extract-refs.test.ts",
  "apps/daemon/tests/mcp-get-artifact.test.ts",
  "apps/daemon/tests/mcp-get-file.test.ts",
  "apps/daemon/tests/mcp-install-info.test.ts",
  "apps/daemon/tests/mcp-resolve-project.test.ts",
  "apps/daemon/tests/origin-validation.test.ts",
  "apps/daemon/tests/pi-rpc.test.ts",
  "apps/daemon/tests/project-status.test.ts",
  "apps/daemon/tests/project-watchers.test.ts",
  "apps/daemon/tests/qoder-stream.test.ts",
  "apps/daemon/tests/server-cors.test.ts",
  "apps/daemon/tests/skill-id-aliases.test.ts",
  "apps/daemon/tests/sse-response.test.ts",
  "apps/daemon/tests/transcript-export.test.ts",
]);

export async function checkNoNewTsNocheck(rootDir = defaultRepoRoot): Promise<GuardCheckResult> {
  const violations: string[] = [];
  for (const base of ["apps", "packages", "tools", "e2e", "scripts"]) {
    for (const relPath of await collectRepositoryFiles(rootDir, path.join(rootDir, base))) {
      if (!/\.tsx?$/.test(relPath)) continue;
      if (relPath === "scripts/guard.ts" || relPath === "e2e/tests/guard-enforcement.test.ts") continue;
      const content = await readFile(path.join(rootDir, relPath), "utf8");
      if (/^\s*\/\/\s*@ts-nocheck\b/m.test(content) && !legacyTsNocheckAllowlist.has(relPath)) {
        violations.push(`${relPath} -> new @ts-nocheck directives are forbidden; type the module instead`);
      }
    }
  }
  return {
    name: "no new @ts-nocheck",
    passed: violations.length === 0,
    violations,
  };
}

export const guardChecks: GuardCheck[] = [
  { name: "residual JavaScript", run: checkResidualJavaScript },
  { name: "test layout", run: checkTestLayout },
  { name: "e2e layout", run: checkE2eLayout },
  { name: "web test layout", run: checkWebTestLayout },
  { name: "tools layout", run: checkToolsLayout },
  { name: "root scripts boundary", run: checkRootScriptsBoundary },
  { name: "removed paths and legacy env refs", run: checkRemovedPathsAndRefs },
  { name: "contracts purity", run: checkContractsPurity },
  { name: "contracts ESM specifiers", run: checkContractsEsmSpecifiers },
  { name: "generic packages neutrality", run: checkGenericPackagesNeutrality },
  { name: "cross-app private imports", run: checkCrossAppPrivateImports },
  { name: "sidecar business isolation", run: checkSidecarBusinessIsolation },
  { name: "no hand-built stamp args", run: checkNoHandbuiltStampArgs },
  { name: "landing-page boundaries", run: checkLandingPageBoundaries },
  { name: "e2e import lanes", run: checkE2eImportLanes },
  { name: "tools/pack resource boundary", run: checkToolsPackResourceBoundary },
  { name: "device frames contract", run: checkDeviceFramesContract },
  { name: "no new @ts-nocheck", run: checkNoNewTsNocheck },
];

export async function runAllGuards(rootDir = defaultRepoRoot): Promise<GuardCheckResult[]> {
  const results: GuardCheckResult[] = [];
  for (const check of guardChecks) {
    results.push(await check.run(rootDir));
  }
  return results;
}

const isMain = process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const results: GuardCheckResult[] = [];
  for (const check of guardChecks) {
    try {
      const result = await check.run(defaultRepoRoot);
      results.push(result);
      if (result.passed) {
        console.log(`PASS: ${result.name}`);
      } else {
        console.error(`FAIL: ${result.name}`);
        for (const violation of result.violations) {
          console.error(`- ${violation}`);
        }
      }
    } catch (error) {
      console.error(`Guard check failed unexpectedly: ${check.name}`);
      console.error(error);
      results.push({ name: check.name, passed: false, violations: [String(error)] });
    }
  }

  if (results.some((r) => !r.passed)) {
    process.exitCode = 1;
  }
}
