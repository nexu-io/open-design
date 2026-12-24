import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

type RuleTier = "PERMANENT_PHYSICS" | "TEMPORARY_SCAFFOLD";

interface GuardRuleMeta {
  readonly id: string;
  readonly tier: RuleTier;
  readonly addedAt: string;
  readonly reviewDueAt: string | null;
  readonly exitOracle: string;
}

interface GuardViolation {
  readonly ruleId: string;
  readonly file: string;
  readonly message: string;
}

interface GuardRuleResult {
  readonly meta: GuardRuleMeta;
  readonly passed: boolean;
  readonly violationCount: number;
}

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".git") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function rel(absPath: string): string {
  return relative(REPO_ROOT, absPath).replaceAll("\\", "/");
}

function extractImports(source: string): string[] {
  const results: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (m[1] !== undefined) results.push(m[1]);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const RULES: readonly {
  readonly meta: GuardRuleMeta;
  readonly run: () => GuardViolation[];
}[] = [
  {
    meta: {
      id: "F1-check-4pkg-dag",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent architectural DAG: 4-package tiers + 3-band desktop-adapters + pure contracts/.",
    },
    run() {
      const violations: GuardViolation[] = [];

      // 1. contracts/ must contain zero .ts/.js/.mjs/.cjs
      for (const file of walkFiles(join(REPO_ROOT, "contracts"))) {
        if ([".ts", ".js", ".mjs", ".cjs"].includes(extname(file))) {
          violations.push({
            ruleId: "F1-check-4pkg-dag",
            file: rel(file),
            message: "contracts/ must be pure JSON/data (zero .ts/.js files)",
          });
        }
      }

      // 2. pnpm-workspace.yaml must exclude products/**
      const wsYaml = readFileSync(join(REPO_ROOT, "pnpm-workspace.yaml"), "utf8");
      if (/products\//.test(wsYaml)) {
        violations.push({
          ruleId: "F1-check-4pkg-dag",
          file: "pnpm-workspace.yaml",
          message: "products/** must remain excluded from root pnpm-workspace.yaml",
        });
      }

      // 3. Closed exports check on all 4 packages
      for (const pkgRel of [
        "packages/bridge-contract/package.json",
        "packages/desktop-core/package.json",
        "packages/desktop-adapters/package.json",
        "apps/desktop/package.json",
      ]) {
        const pkg = JSON.parse(readFileSync(join(REPO_ROOT, pkgRel), "utf8")) as { exports?: unknown };
        if (pkg.exports === undefined || typeof pkg.exports !== "object") {
          violations.push({
            ruleId: "F1-check-4pkg-dag",
            file: pkgRel,
            message: "Workspace package must declare closed `exports` map",
          });
        }
      }

      // 4. Tier boundaries across src/ files
      const coreForbidden = new Set([
        "electron",
        "node:fs",
        "node:fs/promises",
        "node:sqlite",
        "node:net",
        "node:http",
        "node:https",
        "node:child_process",
        "@open-design/desktop-adapters",
        "@open-design/desktop-shell",
      ]);

      for (const file of walkFiles(join(REPO_ROOT, "packages/bridge-contract/src"))) {
        if (!file.endsWith(".ts")) continue;
        const imports = extractImports(stripComments(readFileSync(file, "utf8")));
        for (const spec of imports) {
          if (spec.startsWith("@open-design/") || spec === "electron" || spec.startsWith("node:")) {
            violations.push({
              ruleId: "F1-check-4pkg-dag",
              file: rel(file),
              message: `T0 bridge-contract cannot import '${spec}'`,
            });
          }
        }
      }

      for (const file of walkFiles(join(REPO_ROOT, "packages/desktop-core/src"))) {
        if (!file.endsWith(".ts")) continue;
        const imports = extractImports(stripComments(readFileSync(file, "utf8")));
        const r = rel(file);
        for (const spec of imports) {
          if (coreForbidden.has(spec)) {
            violations.push({
              ruleId: "F1-check-4pkg-dag",
              file: r,
              message: `T1 desktop-core must remain 100% pure Node (forbidden import '${spec}')`,
            });
          }
        }
        // 5 slice reducers must never cross-import each other
        const sliceMatch = /^packages\/desktop-core\/src\/reducer\/(boot|session|quit|outbox|updater)\.ts$/.exec(r);
        if (sliceMatch !== null) {
          const selfSlice = sliceMatch[1];
          for (const spec of imports) {
            const targetMatch = /^\.\/(boot|session|quit|outbox|updater)(?:\.js)?$/.exec(spec);
            if (targetMatch !== null && targetMatch[1] !== selfSlice) {
              violations.push({
                ruleId: "F1-check-4pkg-dag",
                file: r,
                message: `Pure slice reducer '${selfSlice}' must not import sibling slice '${targetMatch[1]}'`,
              });
            }
          }
        }
      }

      // 5. packages/desktop-adapters 3-Band Internal DAG
      // Band 0: os-security, redaction (0 sibling band imports)
      // Band 1: storage (Band 0 ONLY — NEVER Band 2)
      // Band 2: transfer, updater, legacy, telemetry (Band 0 + Band 1 ONLY — NO Band 2 <-> Band 2)
      const bandOf = (dirName: string): 0 | 1 | 2 | null => {
        if (dirName === "os-security" || dirName === "redaction") return 0;
        if (dirName === "storage") return 1;
        if (dirName === "transfer" || dirName === "updater" || dirName === "legacy" || dirName === "telemetry") return 2;
        return null;
      };

      for (const file of walkFiles(join(REPO_ROOT, "packages/desktop-adapters/src"))) {
        if (!file.endsWith(".ts")) continue;
        const r = rel(file);
        const m = /^packages\/desktop-adapters\/src\/([^/]+)\//.exec(r);
        if (m === null) continue;
        const srcDir = m[1]!;
        const srcBand = bandOf(srcDir);
        if (srcBand === null) continue;

        const imports = extractImports(stripComments(readFileSync(file, "utf8")));
        for (const spec of imports) {
          const sibMatch = /^\.\.\/([^/]+)(?:\/|$)/.exec(spec);
          if (sibMatch === null) continue;
          const targetDir = sibMatch[1]!;
          const targetBand = bandOf(targetDir);
          if (targetBand === null || targetDir === srcDir) continue;
          if (targetBand >= srcBand) {
            violations.push({
              ruleId: "F1-check-4pkg-dag",
              file: r,
              message: `desktop-adapters 3-band DAG violation: Band ${String(srcBand)} (${srcDir}) cannot import Band ${String(targetBand)} (${targetDir})`,
            });
          }
        }
      }

      return violations;
    },
  },
  {
    meta: {
      id: "F2-check-chokepoints",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent single-chokepoint security boundaries (ipcMain, node:sqlite, async safeStorage, AUTHORIZED_BRAND).",
    },
    run() {
      const violations: GuardViolation[] = [];
      const srcFiles = [
        ...walkFiles(join(REPO_ROOT, "packages")),
        ...walkFiles(join(REPO_ROOT, "apps")),
      ].filter((f) => f.endsWith(".ts") && !rel(f).includes("/tests/"));

      const syncSafeStorageRe = /\b(?:isEncryptionAvailable|encryptString|decryptString)\s*\(/;

      for (const file of srcFiles) {
        const r = rel(file);
        const code = stripComments(readFileSync(file, "utf8"));
        const imports = extractImports(code);

        if (/\bipcMain\b/.test(code) && r !== "apps/desktop/src/ipc-transport.ts") {
          violations.push({
            ruleId: "F2-check-chokepoints",
            file: r,
            message: "Only apps/desktop/src/ipc-transport.ts may touch ipcMain",
          });
        }
        if (imports.includes("node:sqlite") && !r.startsWith("packages/desktop-adapters/src/storage/")) {
          violations.push({
            ruleId: "F2-check-chokepoints",
            file: r,
            message: "Only packages/desktop-adapters/src/storage/ may import node:sqlite",
          });
        }
        if (/\bsafeStorage\b/.test(code) && !r.startsWith("packages/desktop-adapters/src/os-security/")) {
          violations.push({
            ruleId: "F2-check-chokepoints",
            file: r,
            message: "Only packages/desktop-adapters/src/os-security/ may access safeStorage",
          });
        }
        if (syncSafeStorageRe.test(code)) {
          violations.push({
            ruleId: "F2-check-chokepoints",
            file: r,
            message: "Synchronous safeStorage APIs are removed in Electron 46; use *Async()",
          });
        }
        if (/\bAUTHORIZED_BRAND\b/.test(code) && r !== "packages/desktop-core/src/auth/authorize.ts") {
          violations.push({
            ruleId: "F2-check-chokepoints",
            file: r,
            message: "Only packages/desktop-core/src/auth/authorize.ts may declare/use AUTHORIZED_BRAND",
          });
        }
      }

      return violations;
    },
  },
  {
    meta: {
      id: "F3-check-security-and-anticheat",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent OS attack-surface bans + L-1 real-test no-mock + L-2 quarantine cap.",
    },
    run() {
      const violations: GuardViolation[] = [];
      const allCode = [
        ...walkFiles(join(REPO_ROOT, "packages")),
        ...walkFiles(join(REPO_ROOT, "apps")),
      ].filter((f) => f.endsWith(".ts"));

      for (const file of allCode) {
        const r = rel(file);
        const code = stripComments(readFileSync(file, "utf8"));
        const imports = extractImports(code);

        if (imports.includes("node:vm") || imports.includes("node:wasi")) {
          violations.push({
            ruleId: "F3-check-security-and-anticheat",
            file: r,
            message: "node:vm and node:wasi are permanently forbidden",
          });
        }
        if (/protocol\.handle\(\s*["']https["']/.test(code)) {
          violations.push({
            ruleId: "F3-check-security-and-anticheat",
            file: r,
            message: "protocol.handle('https') is forbidden on main window session",
          });
        }
        if (/\.\.\.\s*process\.env\b/.test(code)) {
          violations.push({
            ruleId: "F3-check-security-and-anticheat",
            file: r,
            message: "Spreading ...process.env into child processes is forbidden; use explicit allowlist",
          });
        }
        if (r.endsWith(".real.test.ts")) {
          if (/(?:vi|mock)\.mock(?:Module)?\(\s*["']node:(?:fs|sqlite|child_process)["']/.test(code)) {
            violations.push({
              ruleId: "F3-check-security-and-anticheat",
              file: r,
              message: "L-1 violation: *.real.test.ts must NEVER mock node:fs, node:sqlite, or node:child_process",
            });
          }
        }
      }

      const quarantinePath = join(REPO_ROOT, "e2e/quarantine.json");
      if (existsSync(quarantinePath)) {
        const q = JSON.parse(readFileSync(quarantinePath, "utf8")) as { entries?: unknown[] };
        if (!Array.isArray(q.entries) || q.entries.length > 3) {
          violations.push({
            ruleId: "F3-check-security-and-anticheat",
            file: "e2e/quarantine.json",
            message: "L-2 violation: e2e/quarantine.json must contain <= 3 entries",
          });
        }
      }

      // Cross-track #89 defense: CLOUDFLARE_R2_RELEASES_* sit at repo level for 0.27.x main;
      // forbid next workflows from ever referencing legacy 0.27.x R2 secrets.
      for (const wf of walkFiles(join(REPO_ROOT, ".github/workflows"))) {
        if (!wf.endsWith(".yml") && !wf.endsWith(".yaml")) continue;
        const wfContent = readFileSync(wf, "utf8");
        if (/\bCLOUDFLARE_R2_RELEASES_/.test(wfContent)) {
          violations.push({
            ruleId: "F3-check-security-and-anticheat",
            file: rel(wf),
            message: "next workflows must NEVER reference legacy repo-level CLOUDFLARE_R2_RELEASES_* secrets; use release-next scoped secrets",
          });
        }
      }

      return violations;
    },
  },
  {
    meta: {
      id: "F5-check-error-catalog",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent parity check for 10 algebraic error families (en/zh) and brake denominator exclusions.",
    },
    run() {
      const violations: GuardViolation[] = [];
      const errorsPath = join(REPO_ROOT, "packages/bridge-contract/src/errors.ts");
      const content = readFileSync(errorsPath, "utf8");
      const requiredFamilies = [
        "UNAUTHORIZED",
        "FORBIDDEN",
        "INVALID_INPUT",
        "CONFLICT",
        "LIFECYCLE_CANCELLED",
        "PRECONDITION_FAILED",
        "QUOTA_EXCEEDED",
        "TRANSIENT_IO",
        "EXEC_FAILED",
        "INTERNAL_ERROR",
      ];
      for (const fam of requiredFamilies) {
        if (!content.includes(`${fam}: {`)) {
          violations.push({
            ruleId: "F5-check-error-catalog",
            file: "packages/bridge-contract/src/errors.ts",
            message: `ERROR_CATALOG missing entry for '${fam}'`,
          });
        }
      }
      const enMatches = content.match(/\ben:\s*"[^"]+"/g) ?? [];
      const zhMatches = content.match(/\bzh:\s*"[^"]+"/g) ?? [];
      if (enMatches.length < 10 || zhMatches.length < 10) {
        violations.push({
          ruleId: "F5-check-error-catalog",
          file: "packages/bridge-contract/src/errors.ts",
          message: `Expected >=10 en and >=10 zh error catalog strings, found en=${String(enMatches.length)} zh=${String(zhMatches.length)}`,
        });
      }
      return violations;
    },
  },
  {
    meta: {
      id: "F4-root-hygiene-scaffold",
      tier: "TEMPORARY_SCAFFOLD",
      addedAt: "2026-12-23",
      reviewDueAt: "2027-04-01",
      exitOracle: "Replace AGENTS.md line cap with automated dead-link/path verification on Quarterly Scaffolding Deletion Day (2027-04-01).",
    },
    run() {
      const violations: GuardViolation[] = [];
      const nodeVer = readFileSync(join(REPO_ROOT, ".node-version"), "utf8").trim();
      const mise = readFileSync(join(REPO_ROOT, "mise.toml"), "utf8");
      if (!mise.includes(`node = "${nodeVer}"`)) {
        violations.push({
          ruleId: "F4-root-hygiene-scaffold",
          file: "mise.toml",
          message: `.node-version (${nodeVer}) does not match mise.toml`,
        });
      }
      const agentsLines = readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8").trimEnd().split("\n").length;
      if (agentsLines > 150) {
        violations.push({
          ruleId: "F4-root-hygiene-scaffold",
          file: "AGENTS.md",
          message: `AGENTS.md has ${String(agentsLines)} lines (temporary cap <= 150)`,
        });
      }
      return violations;
    },
  },
];

const jsonMode = process.argv.includes("--json");
const allViolations: GuardViolation[] = [];
const ruleResults: GuardRuleResult[] = [];

for (const rule of RULES) {
  const violations = rule.run();
  allViolations.push(...violations);
  ruleResults.push({
    meta: rule.meta,
    passed: violations.length === 0,
    violationCount: violations.length,
  });
}

const ok = allViolations.length === 0;
if (jsonMode) {
  process.stdout.write(
    `${JSON.stringify({ ok, rules: ruleResults, violations: allViolations }, null, 2)}\n`,
  );
} else {
  for (const r of ruleResults) {
    const status = r.passed ? "PASS" : "FAIL";
    process.stdout.write(`[${status}] ${r.meta.id} (${r.meta.tier})\n`);
  }
  for (const v of allViolations) {
    process.stderr.write(`  - ${v.ruleId} @ ${v.file}: ${v.message}\n`);
  }
}

process.exit(ok ? 0 : 1);
