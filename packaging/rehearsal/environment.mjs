import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';

const environments = ['next-beta-apple', 'next-beta-certum'];
export function requireProtection(info, policies) {
  const rule = info.protection_rules?.find(r => r.type === 'required_reviewers');
  const [branch] = policies.branch_policies ?? [];
  if (!rule?.prevent_self_review || !rule.reviewers?.length ||
      info.deployment_branch_policy?.custom_branch_policies !== true ||
      info.deployment_branch_policy.protected_branches !== false ||
      policies.total_count !== 1 || branch?.type !== 'branch' || branch.name !== 'next-beta-rehearsal')
    throw Error('Missing independent approval or exclusive rehearsal branch protection');
}

export function checkApproval(get, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha) || get('APPROVED_SIGNING_SHA') !== sha)
    throw Error('Environment approval does not match this revision');
  const pem = get('BETA_RECIPIENT_CERT');
  const cert = new X509Certificate(pem);
  if (cert.publicKey.asymmetricKeyType !== 'rsa' || !(cert.publicKey.asymmetricKeyDetails.modulusLength >= 3072) ||
      cert.fingerprint256 !== get('BETA_RECIPIENT_SHA256') || Date.now() < cert.validFromDate || Date.now() >= cert.validToDate)
    throw Error('Invalid internal recipient');
  return cert.toString();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Scope every lookup to a named environment. Never resolve approval data via vars.*.
  function read(name, suffix = '') {
    if (!environments.includes(name)) throw Error('Unexpected environment');
    const path = 'repos/nexu-io/open-design/environments/' + name + suffix;
    try {
      return JSON.parse(execFileSync('gh', ['api', '--method', 'GET', path],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch { throw Error('Cannot read protected environment settings'); }
  }
  if (process.argv[2] === 'preflight') {
    for (const name of environments) requireProtection(read(name), read(name, '/deployment-branch-policies'));
  } else {
    const name = process.argv[2];
    if (!process.env.GH_TOKEN) throw Error('Missing read-only environment access');
    const get = key => read(name, '/variables/' + key).value;
    const cert = checkApproval(get, process.env.GITHUB_SHA);
    writeFileSync('out/rehearsal/recipient.pem', cert, { flag: 'wx' });
    if (name === 'next-beta-certum') {
      const publisher = get('WINDOWS_PUBLISHER');
      if (get('WINDOWS_SIGNER') !== 'ssign' || !publisher?.trim() || /[\r\n*?]|^\s*CN=/i.test(publisher))
        throw Error('Expected exact Windows publisher SimpleName');
      writeFileSync(process.env.GITHUB_OUTPUT, 'publisher=' + publisher + '\n', { flag: 'a' });
    }
  }
}
