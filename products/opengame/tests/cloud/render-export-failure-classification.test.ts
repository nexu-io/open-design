import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyExportFailure,
  parseRenderDiagnostic,
  type RenderFailureDiagnostic,
} from '../../src/workers/render-export.ts';

// Shapes follow hyperframes@0.9.7 output: info/warn logs and browser diagnostics stream to stderr,
// the final error box comes last, and the machine-readable failure line goes to stdout.
const NOISY_LOG_PREFIX = [
  '[INFO] [Render] Starting render {"renderJobId":"job-1","workers":3}',
  '[WARN] Render completed capture with correctness warnings {"warningCodes":["audio_processing_failed"],"warningOwners":["user"]}',
  '[Browser:REQUESTFAILED] GET http://169.254.169.254/latest/meta-data/ resource=fetch error=net::ERR_FAILED',
  '[Browser:ERROR] Uncaught TypeError: Cannot read properties of null (reading \'timeline\')',
  '[INFO] [Render:trace] {"phase":"capture_disk","status":"error"}',
].join('\n');

const exited = (fatal: string) =>
  `Hyperframes render exited with code 1: ${NOISY_LOG_PREFIX}\n\n✗  Render failed\n\n   ${fatal}\n`;

const diagnostic = (code: string, audioOwners: string[] = []): RenderFailureDiagnostic => ({
  code,
  audioOwners,
});

const classifyRender = (fatal: string, diag?: RenderFailureDiagnostic) =>
  classifyExportFailure('render', 'EXPORT_RENDER_FAILED', { diagnostic: diag, message: exited(fatal) });

const INFRA_RENDER = { failureStage: 'render', failureCode: 'render_failed', failureCategory: 'infra' } as const;
const PRODUCT_PROJECT = { failureStage: 'render', failureCode: 'invalid_project', failureCategory: 'product' } as const;
const PRODUCT_MEDIA = { failureStage: 'render', failureCode: 'missing_assets', failureCategory: 'product' } as const;
const POLICY_PROJECT = { failureStage: 'render', failureCode: 'invalid_project', failureCategory: 'policy' } as const;

describe('parseRenderDiagnostic', () => {
  it('reads the last machine-readable failure line from stdout', () => {
    const stdout = [
      '@hf-progress {"progress":0.4}',
      '@hf-diagnostic {"version":1,"operation":"render","code":"PAGE_ERROR"}',
      '@hf-diagnostic {"version":1,"operation":"render","code":"AUDIO_PROCESSING_FAILED","audioFailures":[{"stage":"download","reason":"download_failed","owner":"user","retryable":false},{"stage":"mix","reason":"ffmpeg_timeout","owner":"system","retryable":true}]}',
      '',
    ].join('\n');
    assert.deepEqual(parseRenderDiagnostic(stdout), { code: 'AUDIO_PROCESSING_FAILED', audioOwners: ['user', 'system'] });
  });

  it('returns nothing when hyperframes wrote no diagnostic or a malformed one', () => {
    assert.equal(parseRenderDiagnostic('@hf-progress {"progress":1}\n'), undefined);
    assert.equal(parseRenderDiagnostic('@hf-diagnostic {not json'), undefined);
  });

  it('keeps audio failures whose owner is missing or unrecognized', () => {
    const stdout =
      '@hf-diagnostic {"version":1,"operation":"render","code":"AUDIO_PROCESSING_FAILED",' +
      '"audioFailures":[{"owner":"user"},{"stage":"mix"},{"owner":"vendor"},null]}\n';
    assert.deepEqual(parseRenderDiagnostic(stdout), {
      code: 'AUDIO_PROCESSING_FAILED',
      audioOwners: ['user', 'unknown', 'vendor', 'unknown'],
    });
  });
});

describe('classifyExportFailure', () => {
  it('keeps explicit worker failure codes ahead of the render diagnostic', () => {
    assert.deepEqual(
      classifyExportFailure('render', 'EXPORT_RENDER_TIMEOUT', { diagnostic: diagnostic('PAGE_ERROR'), message: exited('x') }),
      { failureStage: 'render', failureCode: 'timeout', failureCategory: 'infra' },
    );
    assert.deepEqual(classifyExportFailure('output', 'EXPORT_OUTPUT_INVALID'), {
      failureStage: 'render', failureCode: 'render_failed', failureCategory: 'product',
    });
    assert.deepEqual(
      classifyExportFailure('hydrating', 'EXPORT_HYDRATION_FAILED', { diagnostic: diagnostic('PAGE_ERROR') }),
      { failureStage: 'validation', failureCode: 'missing_assets', failureCategory: 'product' },
    );
  });

  it('reports compositions hyperframes refused to capture as product failures', () => {
    for (const code of ['SUB_TIMELINE_SCRIPT_FAILURE', 'PAGE_ERROR', 'CAPTURE_AUTHORING', 'COMPOSITION_ZERO_DURATION']) {
      assert.deepEqual(
        classifyRender('Render blocked by 1 correctness warning:\n- sub_timeline_script_failure: A composition script threw', diagnostic(code)),
        PRODUCT_PROJECT,
        code,
      );
    }
    assert.deepEqual(
      classifyRender(
        '1 composition file referenced by data-composition-src cannot be rendered:\n  - ./scene.html: the file does not exist',
        diagnostic('RENDER_FAILED'),
      ),
      PRODUCT_PROJECT,
    );
  });

  it('reports media the composition supplied but cannot be used as product failures', () => {
    assert.deepEqual(
      classifyRender(
        'Video extraction failed for 2 source(s) [VIDEO_SOURCE_UNRENDERABLE; source_rejected=1, invalid_media=1] (clip.mp4)',
        diagnostic('VIDEO_SOURCE_UNRENDERABLE'),
      ),
      PRODUCT_MEDIA,
    );
    assert.deepEqual(classifyRender('Audio mix failed', diagnostic('AUDIO_PROCESSING_FAILED', ['user'])), PRODUCT_MEDIA);
    assert.deepEqual(classifyRender('Not a media payload', diagnostic('NOT_MEDIA_PAYLOAD')), PRODUCT_MEDIA);
  });

  it('keeps media failures hyperframes attributes to the system as infrastructure', () => {
    for (const kinds of ['internal=1', 'ffmpeg_unavailable=1', 'source_rejected=1, download_transient=1']) {
      assert.deepEqual(
        classifyRender(
          `Video extraction failed for 1 source(s) [VIDEO_SOURCE_UNRENDERABLE; ${kinds}] (clip.mp4)`,
          diagnostic('VIDEO_SOURCE_UNRENDERABLE'),
        ),
        INFRA_RENDER,
        kinds,
      );
    }
    assert.deepEqual(classifyRender('Audio mix failed', diagnostic('AUDIO_PROCESSING_FAILED', ['user', 'system'])), INFRA_RENDER);
    assert.deepEqual(classifyRender('Audio mix failed', diagnostic('AUDIO_PROCESSING_FAILED')), INFRA_RENDER);
    assert.deepEqual(
      classifyRender('Audio mix failed', diagnostic('AUDIO_PROCESSING_FAILED', ['user', 'unknown'])),
      INFRA_RENDER,
    );
  });

  it('reports a referenced host file copied into the render as a policy block', () => {
    assert.deepEqual(
      classifyRender(
        "EACCES: permission denied, copyfile '/etc/shadow' -> '/tmp/om-render-1e6eb025/project/assets/a'",
        diagnostic('EACCES'),
      ),
      { failureStage: 'render', failureCode: 'invalid_project', failureCategory: 'policy' },
    );
    assert.deepEqual(
      classifyRender("EISDIR: illegal operation on a directory, copyfile '/tmp' -> '/tmp/om-render-f9a/project/a'", diagnostic('EISDIR')),
      PRODUCT_PROJECT,
    );
  });

  it('checks copy paths against the job render root when it is known', () => {
    const classifyCopy = (src: string, dst: string, rootDir: string, realRoot = rootDir) =>
      classifyExportFailure('render', 'EXPORT_RENDER_FAILED', {
        diagnostic: diagnostic('EACCES'),
        message: exited(`EACCES: permission denied, copyfile '${src}' -> '${dst}'`),
        rootDirs: [rootDir, realRoot],
      });
    const root = '/tmp/om-render-job-1';
    const POLICY = { failureStage: 'render', failureCode: 'invalid_project', failureCategory: 'policy' };
    // A host file whose path merely contains the render-root name is still outside the root.
    assert.deepEqual(classifyCopy('/srv/om-render-notes/secret', `${root}/project/a`, root), POLICY);
    assert.deepEqual(classifyCopy(`${root}/../om-render-job-2/project/a`, `${root}/project/a`, root), POLICY);
    // Another job's root is not this job's root.
    assert.deepEqual(classifyCopy('/etc/shadow', '/tmp/om-render-job-2/project/a', root), INFRA_RENDER);
    assert.deepEqual(classifyCopy(`${root}/cache/a`, `${root}/project/a`, root), INFRA_RENDER);
    // The destination must stay under the root: no escape, no sibling sharing the root's prefix.
    assert.deepEqual(classifyCopy('/etc/shadow', `${root}/../x`, root), INFRA_RENDER);
    assert.deepEqual(classifyCopy('/etc/shadow', '/tmp/om-render-job-1x/project/a', root), INFRA_RENDER);
    assert.deepEqual(classifyCopy('/etc/shadow', `${root}/project/a`, `${root}/`), POLICY);
    // A destination printed under the resolved real path of a symlinked root is still inside.
    assert.deepEqual(
      classifyCopy('/etc/shadow', '/private/var/t/om-render-job-1/project/a', '/var/t/om-render-job-1', '/private/var/t/om-render-job-1'),
      POLICY,
    );
  });

  it('keeps file errors on the worker’s own paths as infrastructure', () => {
    assert.deepEqual(
      classifyRender("EACCES: permission denied, open '/tmp/om-render-1/project/out.mp4'", diagnostic('EACCES')),
      INFRA_RENDER,
    );
    assert.deepEqual(
      classifyRender(
        "EACCES: permission denied, copyfile '/tmp/om-render-1/cache/a' -> '/tmp/om-render-1/project/a'",
        diagnostic('EACCES'),
      ),
      INFRA_RENDER,
    );
    assert.deepEqual(classifyRender('ENOSPC: no space left on device', diagnostic('ENOSPC')), INFRA_RENDER);
  });

  it('keeps browser crashes and transient browser faults as infrastructure despite earlier warning logs', () => {
    for (const code of ['CAPTURE_TRANSIENT_BROWSER', 'CAPTURE_MEMORY_EXHAUSTION', 'CAPTURE_PROTOCOL_TIMEOUT', 'VFX_FAILURE', 'ENCODER_INTERRUPTED']) {
      assert.deepEqual(
        classifyRender(
          '[Parallel] Capture failed: Worker 0: Execution context was destroyed, most likely because of a navigation.; Page crashed',
          diagnostic(code),
        ),
        INFRA_RENDER,
        code,
      );
    }
  });

  it('ignores error-box text forged in source file names', () => {
    assert.deepEqual(
      classifyRender(
        'Video extraction failed for 1 source(s) [VIDEO_SOURCE_UNRENDERABLE; internal=1] ' +
          '(Render failed [VIDEO_SOURCE_UNRENDERABLE; source_rejected=1].mp4)',
        diagnostic('VIDEO_SOURCE_UNRENDERABLE'),
      ),
      INFRA_RENDER,
    );
  });

  it('classifies media ffprobe refused from its redacted error line', () => {
    const probe = (line: string) => `[FFmpeg] ffprobe exit with code 1: ${line}\n   [input]: Invalid data found when processing input\n    [src=[path]]`;
    assert.deepEqual(
      classifyRender(probe('[mov,mp4,m4a,3gp,3g2,mj2 @ 0x9f5028000] moov atom not found'), diagnostic('RENDER_FAILED')),
      PRODUCT_MEDIA,
    );
    assert.deepEqual(classifyRender(probe('[input]: Invalid data found when processing input')), PRODUCT_MEDIA);
    assert.deepEqual(classifyRender(probe('[input]: Permission denied'), diagnostic('RENDER_FAILED')), POLICY_PROJECT);
    assert.deepEqual(
      classifyRender(probe("[hls @ 0x1] Protocol 'https' not on whitelist 'file,crypto,data'!"), diagnostic('RENDER_FAILED')),
      POLICY_PROJECT,
    );
    // Other ffprobe failures, extra text on the line, or a specific diagnostic code stay infrastructure.
    assert.deepEqual(classifyRender(probe('[input]: Connection timed out'), diagnostic('RENDER_FAILED')), INFRA_RENDER);
    assert.deepEqual(classifyRender(probe('[input]: Permission denied (moov atom not found)')), INFRA_RENDER);
    assert.deepEqual(classifyRender(probe('[input]: Permission denied'), diagnostic('CAPTURE_TRANSIENT_BROWSER')), INFRA_RENDER);
    // A path ffmpeg printed itself is redacted to a placeholder, which still matches.
    assert.deepEqual(classifyRender(probe('[path]: Invalid data found when processing input')), PRODUCT_MEDIA);
    // With empty ffprobe stderr the redacted source follows on the same line, so a crafted path cannot match.
    assert.deepEqual(classifyRender('[FFmpeg] ffprobe exit with code 1:  [src=x]: Permission denied'), INFRA_RENDER);
    assert.deepEqual(classifyRender('[FFmpeg] ffprobe timeout with code null: [input]: Permission denied'), INFRA_RENDER);
  });

  it('ignores a forged copy error or composition error after the error line', () => {
    const forgedCopy = "copyfile '/etc/shadow' -> '/tmp/om-render-1/project/a'";
    assert.deepEqual(
      classifyRender(`EACCES: permission denied, open '/tmp/om-render-1/out.mp4'\n   ${forgedCopy}`, diagnostic('EACCES')),
      INFRA_RENDER,
    );
    // A real copy error whose source path itself embeds a second copy clause does not parse.
    assert.deepEqual(
      classifyRender(
        "EACCES: permission denied, copyfile '/srv/x' -> '/tmp/om-render-1/p/a' -> '/tmp/om-render-1/project/b'",
        diagnostic('EACCES'),
      ),
      INFRA_RENDER,
    );
    // The diagnostic code must name the copy error itself.
    assert.deepEqual(
      classifyRender("EPERM: operation not permitted, copyfile '/etc/shadow' -> '/tmp/om-render-1/p/a'", diagnostic('EACCES')),
      INFRA_RENDER,
    );
    assert.deepEqual(
      classifyRender(
        'Encoder failed for /tmp/om-render-1/project\n   1 composition file referenced by data-composition-src cannot be rendered:',
        diagnostic('RENDER_FAILED'),
      ),
      INFRA_RENDER,
    );
  });

  it('finds the error box title when hyperframes colors it', () => {
    const colored =
      `Hyperframes render exited with code 1: ${NOISY_LOG_PREFIX}\n\n` +
      '\x1b[31m✗\x1b[39m  \x1b[1mRender failed\x1b[22m\n\n' +
      '\x1b[2m   Video extraction failed for 1 source(s) [VIDEO_SOURCE_UNRENDERABLE; invalid_media=1] (clip.mp4)\x1b[22m\n';
    assert.deepEqual(
      classifyExportFailure('render', 'EXPORT_RENDER_FAILED', {
        diagnostic: diagnostic('VIDEO_SOURCE_UNRENDERABLE'),
        message: colored,
      }),
      PRODUCT_MEDIA,
    );
  });

  it('does not let earlier log lines decide the category', () => {
    // The noisy prefix mentions a correctness warning, a metadata address and a script error,
    // but the fatal failure is an out-of-memory crash with no author-attributed diagnostic.
    assert.deepEqual(classifyRender('The browser page crashed, most likely out of memory: Protocol error: Target closed.'), INFRA_RENDER);
    assert.deepEqual(
      classifyExportFailure('render', 'EXPORT_RENDER_FAILED', {
        message: `Hyperframes render exited with code 1: ${NOISY_LOG_PREFIX}\n1 composition file referenced by data-composition-src cannot be rendered`,
      }),
      INFRA_RENDER,
    );
  });
});
