import assert from 'node:assert/strict';

// Remove only the two exact, approved secret-bearing steps before checking
// the original single signing step. No other use of reporting inputs is valid.
export function checkReporting(job, beta, apple) {
  const target = apple ? '${{ matrix.target }}' : 'win32-x64';
  const build = '          node packaging/internal/build.mjs ' + target;
  const version = '          node packaging/rehearsal/version.mjs' + (apple ? ' "${{ matrix.version }}"' : '');
  const expected = [
    '      - name: Package the ' + (beta ? 'selected architecture' : 'isolated rehearsal'),
    '        shell: bash',
    '        env:',
    '          OD_INTERNAL_OUT: out/rehearsal',
    beta ? '          OD_BETA_DESKTOP_SENTRY_DSN: ${{ secrets.OD_BETA_DESKTOP_SENTRY_DSN }}'
      : "          OD_TEST_DESKTOP_SENTRY_DSN: ${{ vars.OD_TEST_DESKTOP_REPORTING == 'true' && secrets.OD_TEST_DESKTOP_SENTRY_DSN || '' }}",
    '        run: |',
    ...(beta ? ['          mkdir -p out/rehearsal', build, '          node packaging/rehearsal/label.mjs'] : [version, build]),
    '      - name: Export matching private source maps',
    '        id: maps',
    '        run: node packaging/internal/private-maps.mjs export',
    '      - name: Upload private source maps',
    "        if: steps.maps.outputs.ready == 'true'",
    '        continue-on-error: true',
    '        timeout-minutes: 4',
    '        env:',
    '          SENTRY_AUTH_TOKEN: ${{ secrets.SENTRY_AUTH_TOKEN }}',
    '          SENTRY_ORG: ${{ vars.SENTRY_ORG }}',
    '          SENTRY_PROJECT: ${{ vars.SENTRY_PROJECT }}',
    '        run: node packaging/internal/private-maps.mjs upload',
    '      - name: ',
  ].join('\n');
  assert.ok(job.includes(expected));
  const rest = job.replace(expected, '      - name: ');
  assert.doesNotMatch(rest, /SENTRY|OD_TEST_DESKTOP_REPORTING|private-maps|desktop-symbols|secrets\s*\[/i);
  const signing = rest.split('      - name: ').filter(step => step.includes('secrets.'));
  assert.equal(signing.length, 1);
  assert.ok(signing[0].startsWith(apple ? 'Developer ID, notarization and Gatekeeper\n' : 'Sign Windows payload and both NSIS executables\n'));
  assert.ok(job.indexOf(expected) < job.indexOf(signing[0]));
}
