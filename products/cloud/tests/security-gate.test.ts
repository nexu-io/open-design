import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkSecurity,
  parseInlineWaiver,
  scanFileContent,
} from '../scripts/check-security.ts';

describe('repository security gate', () => {
  it('blocks L0 dangerous execution and query primitives', () => {
    const vmRes = scanFileContent('src/example.ts', "import vm from 'node:vm';\n");
    assert.ok(vmRes.findings.some((f) => f.ruleId === 'forbid-node-vm' && f.tier === 'L0'));

    const vmDynamicRes = scanFileContent('src/example.ts', "const vm = await import('node:vm');\n");
    assert.ok(vmDynamicRes.findings.some((f) => f.ruleId === 'forbid-node-vm' && f.tier === 'L0'));

    const vmSideEffectRes = scanFileContent('src/example.ts', "import 'node:vm';\n");
    assert.ok(vmSideEffectRes.findings.some((f) => f.ruleId === 'forbid-node-vm' && f.tier === 'L0'));

    const shellRes = scanFileContent('src/example.ts', "spawn('ls', ['-la'], { shell: true });\n");
    assert.ok(shellRes.findings.some((f) => f.ruleId === 'forbid-shell-true' && f.tier === 'L0'));

    const shellTwoArgRes = scanFileContent('src/example.ts', "spawn('ls', { shell: true });\n");
    assert.ok(shellTwoArgRes.findings.some((f) => f.ruleId === 'forbid-shell-true' && f.tier === 'L0'));

    const sqlRes = scanFileContent('src/example.ts', 'db.execute(sql.raw(userInput));\n');
    assert.ok(sqlRes.findings.some((f) => f.ruleId === 'forbid-sql-raw' && f.tier === 'L0'));

    const k8sListRes = scanFileContent('deploy/k8s/api.yaml', '            - name: AUTH_MODE\n              value: dev\n');
    assert.ok(k8sListRes.findings.some((f) => f.ruleId === 'forbid-k8s-dev-auth' && f.tier === 'L0'));

    const k8sBoolRes = scanFileContent('deploy/k8s/api.yaml', '            - name: ALLOW_INSECURE_DEV_AUTH\n              value: "true"\n');
    assert.ok(k8sBoolRes.findings.some((f) => f.ruleId === 'forbid-k8s-dev-auth' && f.tier === 'L0'));

    const k8sReversedRes = scanFileContent('deploy/k8s/api.yaml', '            - value: "1"\n              name: ALLOW_INSECURE_DEV_AUTH\n');
    assert.ok(k8sReversedRes.findings.some((f) => f.ruleId === 'forbid-k8s-dev-auth' && f.tier === 'L0'));

    const k8sFlowRes = scanFileContent('deploy/k8s/api.yaml', '            - { name: AUTH_MODE, value: dev }\n');
    assert.ok(k8sFlowRes.findings.some((f) => f.ruleId === 'forbid-k8s-dev-auth' && f.tier === 'L0'));

    const k8sSafeRes = scanFileContent(
      'deploy/k8s/api.yaml',
      '            - name: AUTH_MODE\n              value: production\n            - name: OTHER_ENV\n              value: dev\n            - name: ALLOW_INSECURE_DEV_AUTH\n              value: "false"\n',
    );
    assert.equal(k8sSafeRes.findings.length, 0);

    const k8sInlineRes = scanFileContent('deploy/k8s/api.yaml', 'AUTH_MODE: dev\n');
    assert.ok(k8sInlineRes.findings.some((f) => f.ruleId === 'forbid-k8s-dev-auth' && f.tier === 'L0'));
  });

  it('rejects waivers on L0 rules and expired or malformed waivers on L1 rules', () => {
    const now = new Date('2026-12-18T00:00:00Z');

    const l0Waived = scanFileContent(
      'src/example.ts',
      "// security-waiver: temporary (owner: @sec, expires: 2027-01-01)\nimport vm from 'node:vm';\n",
      now,
    );
    assert.equal(l0Waived.waiverErrors.length, 1);
    assert.match(l0Waived.waiverErrors[0].message, /cannot be waived/i);

    const expired = parseInlineWaiver(
      ['// security-waiver: legacy (owner: @sec, expires: 2026-01-01)', 'sharp(buf)'],
      1,
      now,
    );
    assert.equal(expired.valid, false);
    assert.match(expired.error ?? '', /Expired security-waiver/);

    const malformed = parseInlineWaiver(['// security-waiver: trust me', 'sharp(buf)'], 1, now);
    assert.equal(malformed.valid, false);
    assert.match(malformed.error ?? '', /Malformed security-waiver/);

    const validL1 = scanFileContent(
      'src/workers/example.ts',
      '// security-waiver: tracked fix #1234 (owner: @sec, expires: 2027-06-01)\nconst out = await sharp(buf).png().toBuffer();\n',
      now,
    );
    assert.equal(validL1.findings.length, 0);
    assert.equal(validL1.waiverErrors.length, 0);
  });

  it('flags worker secret inheritance, direct game-projects import, and unsafe browser/media calls', () => {
    const workerEnv = scanFileContent(
      'src/workers/bad.ts',
      "spawn('node', ['x.js'], { env: process.env });\n",
    );
    assert.ok(workerEnv.findings.some((f) => f.ruleId === 'forbid-worker-full-env-inherit'));

    const workerImport = scanFileContent(
      'src/workers/bad.ts',
      "const u = new URL('../../game-projects.ts', import.meta.url).href;\n",
    );
    assert.ok(workerImport.findings.some((f) => f.ruleId === 'forbid-worker-direct-game-projects-import'));

    const noSandbox = scanFileContent(
      'src/workers/bad.ts',
      "puppeteer.launch({ args: ['--no-sandbox'] });\n",
    );
    assert.ok(noSandbox.findings.some((f) => f.ruleId === 'forbid-browser-no-sandbox'));

    const designNoSandbox = scanFileContent(
      'design-projects.ts',
      "args.push('--no-sandbox');\n",
    );
    assert.ok(designNoSandbox.findings.some((f) => f.ruleId === 'forbid-browser-no-sandbox'));

    const ffmpegUnsafe = scanFileContent(
      'gateway/bad.ts',
      "spawn('ffmpeg', ['-i', inputPath, outputPath]);\n",
    );
    assert.ok(ffmpegUnsafe.findings.some((f) => f.ruleId === 'require-ffmpeg-protocol-whitelist'));

    const ffmpegAdjacent = scanFileContent(
      'gateway/bad.ts',
      "spawn('ffmpeg', ['-protocol_whitelist', 'file', '-i', a, b]);\nspawn('ffmpeg', ['-i', c, d]);\n",
    );
    assert.equal(ffmpegAdjacent.findings.filter((f) => f.ruleId === 'require-ffmpeg-protocol-whitelist').length, 1);
    assert.equal(ffmpegAdjacent.findings[0].line, 2);

    const ffmpegSafe = scanFileContent(
      'gateway/good.ts',
      "spawn('ffmpeg', ['-protocol_whitelist', 'file', '-i', inputPath, outputPath]);\n",
    );
    assert.equal(ffmpegSafe.findings.length, 0);

    const ffmpegScopedVarSafe = scanFileContent(
      'gateway/good.ts',
      [
        'function safe(cond: boolean, input: string, output: string) {',
        "  const args = ['-protocol_whitelist', 'file'];",
        "  args.push('-i', input, output);",
        '  if (cond) {',
        "    const args = ['-i', 'unrelated'];",
        '    void args;',
        '  }',
        '  if (args.length > 0) {',
        "    spawn('ffmpeg', args);",
        '  }',
        '}',
      ].join('\n') + '\n',
    );
    assert.equal(ffmpegScopedVarSafe.findings.length, 0);

    const ffmpegTwoFunctions = scanFileContent(
      'gateway/bad.ts',
      [
        'function safe(a: string, outA: string) {',
        "  const args = ['-protocol_whitelist', 'file', '-i', a, outA];",
        "  spawn('ffmpeg', args);",
        '}',
        'function bad(b: string, outB: string) {',
        "  const args = ['-i', b, outB];",
        "  spawn('ffmpeg', args);",
        '}',
      ].join('\n') + '\n',
    );
    const twoFnFindings = ffmpegTwoFunctions.findings.filter(
      (f) => f.ruleId === 'require-ffmpeg-protocol-whitelist',
    );
    assert.equal(twoFnFindings.length, 1);
    assert.equal(twoFnFindings[0].line, 7);

    const ffmpegParamShadow = scanFileContent(
      'gateway/bad.ts',
      [
        "const args = ['-protocol_whitelist', 'file', '-i', 'a', 'b'];",
        'function bad(args: string[]): void {',
        "  spawn('ffmpeg', args);",
        '}',
      ].join('\n') + '\n',
    );
    assert.equal(
      ffmpegParamShadow.findings.filter((f) => f.ruleId === 'require-ffmpeg-protocol-whitelist').length,
      1,
    );

    const ffmpegReassigned = scanFileContent(
      'gateway/bad.ts',
      [
        'function bad(a: string, b: string, out: string) {',
        "  let args = ['-protocol_whitelist', 'file', '-i', a, out];",
        "  args = ['-i', b, out];",
        "  spawn('ffmpeg', args);",
        '}',
      ].join('\n') + '\n',
    );
    assert.equal(
      ffmpegReassigned.findings.filter((f) => f.ruleId === 'require-ffmpeg-protocol-whitelist').length,
      1,
    );

    const ffmpegBranchReassigned = scanFileContent(
      'gateway/bad.ts',
      [
        'function bad(cond: boolean, a: string, b: string, out: string) {',
        "  let args = ['-protocol_whitelist', 'file', '-i', a, out];",
        '  if (cond) {',
        "    args = ['-i', b, out];",
        '  }',
        "  spawn('ffmpeg', args);",
        '}',
      ].join('\n') + '\n',
    );
    assert.equal(
      ffmpegBranchReassigned.findings.filter((f) => f.ruleId === 'require-ffmpeg-protocol-whitelist').length,
      1,
    );

    const sharpUnsafe = scanFileContent('src/workers/bad.ts', 'await sharp(rawBytes).webp().toBuffer();\n');
    assert.ok(sharpUnsafe.findings.some((f) => f.ruleId === 'require-sharp-pixel-limit'));

    const sharpAdjacent = scanFileContent(
      'src/workers/bad.ts',
      'const a = sharp(bufA).png();\nconst b = sharp(bufB, { limitInputPixels: 4096 * 4096 }).png();\n',
    );
    assert.equal(sharpAdjacent.findings.filter((f) => f.ruleId === 'require-sharp-pixel-limit').length, 1);
    assert.equal(sharpAdjacent.findings[0].line, 1);

    const sharpSafe = scanFileContent(
      'src/workers/good.ts',
      'await sharp(rawBytes, { limitInputPixels: 4096 * 4096 }).webp().toBuffer();\n',
    );
    assert.equal(sharpSafe.findings.length, 0);

    const sharpCanvas = scanFileContent(
      'src/workers/good.ts',
      'await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();\n',
    );
    assert.equal(sharpCanvas.findings.length, 0);

    const raw500 = scanFileContent(
      'src/routes/bad.ts',
      'return c.json({ error: error.message }, 500);\n',
    );
    assert.ok(raw500.findings.some((f) => f.ruleId === 'forbid-500-raw-error-message'));

    const raw500Multiline = scanFileContent(
      'src/routes/bad.ts',
      "return c.json(\n  {\n    code: 'INTERNAL_ERROR',\n    error: err instanceof Error ? err.message : 'Internal server error',\n  },\n  500,\n);\n",
    );
    assert.ok(raw500Multiline.findings.some((f) => f.ruleId === 'forbid-500-raw-error-message'));

    const latestQuoted = scanFileContent(
      'deploy/k8s/api.yaml',
      '          image: "ghcr.io/nexu-io/app:latest"\n          image: ghcr.io/nexu-io/worker:latest # pending pin\n          image: \'ghcr.io/nexu-io/job:v1.2.3\'\n',
    );
    assert.equal(latestQuoted.findings.filter((f) => f.ruleId === 'forbid-deploy-latest-tag').length, 2);
  });

  it('passes against the current repository and committed baseline', async () => {
    await checkSecurity();
  });
});
