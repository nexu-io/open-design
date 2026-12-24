import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';

// GitHub expression equality ignores case. Emit only canonical values after an exact match.
export function selectPlatform(request) {
  return request === 'apple' || request === 'windows' ? request : 'none';
}

export function checkSelectedEnvironment(platform, read) {
  if (selectPlatform(platform) === 'none') return;
  const name = platform === 'apple' ? 'next-beta-apple' : 'next-beta-certum';
  requireProtection(read(name), read(name, '/deployment-branch-policies'));
}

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
export function checkPublic(config, platform) {
  if (selectPlatform(platform) === 'none') throw Error('Unexpected signing platform');
  const apple = platform === 'apple';
  const fields = ['recipientCertificate', 'recipientSha256', apple ? 'appleTeamId' : 'windowsPublisher'];
  const missing = fields.filter(key => typeof config?.[key] !== 'string' || !config[key].trim());
  if (missing.length) throw Error('Missing packaging/rehearsal/public.json fields: ' + missing.join(', '));
  const { recipientCertificate, recipientSha256, windowsPublisher, appleTeamId } = config;
  if (apple && !/^[A-Z0-9]{10}$/.test(appleTeamId)) throw Error('Invalid appleTeamId');
  if (!apple && (windowsPublisher !== windowsPublisher.trim() || /[\r\n*?]|^CN=/i.test(windowsPublisher)))
    throw Error('Expected an exact windowsPublisher SimpleName');
  let cert;
  try { cert = new X509Certificate(recipientCertificate); }
  catch { throw Error('Invalid recipientCertificate'); }
  if (cert.publicKey.asymmetricKeyType !== 'rsa' || !(cert.publicKey.asymmetricKeyDetails.modulusLength >= 3072) ||
      cert.fingerprint256 !== recipientSha256 || Date.now() < Date.parse(cert.validFrom) || Date.now() >= Date.parse(cert.validTo))
    throw Error('Invalid recipientCertificate or recipientSha256 mismatch');
  const pem = cert.toString();
  return apple ? { appleTeamId, pem } : { windowsPublisher, pem };
}

export function reviewedConfig(platform) {
  const bytes = execFileSync('git', ['show', 'HEAD:packaging/rehearsal/public.json']);
  return checkPublic(JSON.parse(bytes), platform);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Only the protection preflight needs the built-in GitHub token.
  function read(name, suffix = '') {
    const path = 'repos/nexu-io/open-design/environments/' + name + suffix;
    try {
      return JSON.parse(execFileSync('gh', ['api', '--method', 'GET', path],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch { throw Error('Cannot read protected environment settings'); }
  }
  const [command, request] = process.argv.slice(2);
  const platform = selectPlatform(request);
  if (command === 'preflight') {
    if (platform !== 'none') {
      reviewedConfig(platform);
      checkSelectedEnvironment(platform, read);
    }
    writeFileSync(process.env.GITHUB_OUTPUT, 'platform=' + platform + '\n', { flag: 'a' });
  } else {
    const { pem, appleTeamId, windowsPublisher } = reviewedConfig(platform);
    if (command === 'check-recipient') {
      if (readFileSync('out/rehearsal/recipient.pem', 'utf8') !== pem) throw Error('Recipient changed after approval');
    } else if (command === 'prepare') {
      writeFileSync('out/rehearsal/recipient.pem', pem, { flag: 'wx' });
      const identity = platform === 'apple' ? 'team=' + appleTeamId : 'publisher=' + windowsPublisher;
      writeFileSync(process.env.GITHUB_OUTPUT, identity + '\n', { flag: 'a' });
    } else throw Error('Unexpected signing command');
  }
}
