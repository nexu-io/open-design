import { isCiBuild } from '../../scripts/ci-env.ts';
import { targets } from '../../apps/desktop/src/cloud-build.ts';

// next-internal uploads publicly accessible artifacts. Only an explicit
// local team build may embed the private target list.
export function teamBuild(target, input) {
  if (input === target) return false;
  if (input !== 'team-' + target || isCiBuild())
    throw Error('Expected a local team build or the exact runner target');
  return true;
}

export const teamModule = 'export const build = "team";\nexport const targets = ' + JSON.stringify(targets) + ';\n';
export const publicModule = 'export const build = "public";\nexport const targets = {};\n';
