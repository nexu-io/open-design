import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';

const environments = ['next-beta-apple', 'next-beta-certum'];
export function requireProtection(info, policies) {
  const rule = info.protection_rules?.find(r => r.type === 'required_reviewers');
  const [branch] = policies.branch_policies ?? [];
  if (info.can_admins_bypass !== false || !rule?.prevent_self_review || !rule.reviewers?.length ||
      info.deployment_branch_policy?.custom_branch_policies !== true ||
      info.deployment_branch_policy.protected_branches !== false ||
      policies.total_count !== 1 || branch?.type !== 'branch' || branch.name !== 'next-beta-rehearsal')
    throw Error('Require independent approval, no admin bypass and an exclusive rehearsal branch');
}

// The only source of public identity pins is the reviewed commit. Never consult
// repository, organization or environment settings for these values.
export function checkPublic(config) {
  const fields = ['recipientCertificate', 'recipientSha256', 'windowsPublisher', 'appleTeamId'];
  const missing = fields.filter(key => typeof config?.[key] !== 'string' || !config[key].trim());
  if (missing.length) throw Error('Missing packaging/rehearsal/public.json fields: ' + missing.join(', '));
  const { recipientCertificate, recipientSha256, windowsPublisher, appleTeamId } = config;
  if (!/^[A-Z0-9]{10}$/.test(appleTeamId)) throw Error('Invalid appleTeamId');
  if (windowsPublisher !== windowsPublisher.trim() || /[\r\n*?]|^CN=/i.test(windowsPublisher))
    throw Error('Expected an exact windowsPublisher SimpleName');
  let cert;
  try { cert = new X509Certificate(recipientCertificate); }
  catch { throw Error('Invalid recipientCertificate'); }
  if (cert.publicKey.asymmetricKeyType !== 'rsa' || !(cert.publicKey.asymmetricKeyDetails.modulusLength >= 3072) ||
      cert.fingerprint256 !== recipientSha256 || Date.now() < Date.parse(cert.validFrom) || Date.now() >= Date.parse(cert.validTo))
    throw Error('Invalid recipientCertificate or recipientSha256 mismatch');
  return { appleTeamId, windowsPublisher, pem: cert.toString() };
}

export function reviewedConfig() {
  const bytes = execFileSync('git', ['show', 'HEAD:packaging/rehearsal/public.json']);
  return checkPublic(JSON.parse(bytes));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Only the protection preflight needs the built-in GitHub token.
  function read(name, suffix = '') {
    if (!environments.includes(name)) throw Error('Unexpected environment');
    const path = 'repos/nexu-io/open-design/environments/' + name + suffix;
    try {
      return JSON.parse(execFileSync('gh', ['api', '--method', 'GET', path],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch { throw Error('Cannot read protected environment settings'); }
  }
  const { pem, appleTeamId, windowsPublisher } = reviewedConfig();
  if (process.argv[2] === 'preflight') {
    for (const name of environments) requireProtection(read(name), read(name, '/deployment-branch-policies'));
  } else if (process.argv[2] === 'check-recipient') {
    if (readFileSync('out/rehearsal/recipient.pem', 'utf8') !== pem) throw Error('Recipient changed after approval');
  } else {
    if (!environments.includes(process.argv[2])) throw Error('Unexpected environment');
    writeFileSync('out/rehearsal/recipient.pem', pem, { flag: 'wx' });
    writeFileSync(process.env.GITHUB_OUTPUT, 'team=' + appleTeamId + '\npublisher=' + windowsPublisher + '\n', { flag: 'a' });
  }
}
