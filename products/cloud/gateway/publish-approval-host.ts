import { execFile } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { PublishApproval } from '../shared/publish-approval.ts';

const run = promisify(execFile);
const macDialog = `
on run argv
  set result to display dialog (item 1 of argv) with title "Studio publication" buttons {"Cancel", "Approve"} default button "Cancel" cancel button "Cancel" giving up after 90
  if gave up of result is false and button returned of result is "Approve" then return "approved"
end run
`;

let prompting = false;

export async function confirmPublishInDesktop(record: PublishApproval): Promise<boolean> {
  if (prompting) return false;
  const action = record.action === 'deploy' ? 'Publish a public link for' : 'Take the public link offline for';
  const summary = Object.entries(record.parameters)
    .filter(([key, value]) => key !== 'publicationDigest' && value !== undefined)
    .map(([key, value]) => key + ': ' + String(value).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' '));
  const message = `${action} ${record.kind} project ${record.project}?\n\n${summary.join('\n')}`;
  prompting = true;
  try {
    if (process.platform === 'darwin') {
      const { stdout } = await run('/usr/bin/osascript', ['-e', macDialog, '--', message], { timeout: 95_000 });
      return stdout.trim() === 'approved';
    }
    if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
      await run('zenity', ['--question', '--title=Studio publication', '--default-cancel', '--ok-label=Approve',
        '--timeout=90', '--no-markup', '--text=' + message], { timeout: 95_000 });
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    prompting = false;
  }
}

export function matchesPublishOperator(input: string | null, credential: string | undefined) {
  if (!input || !credential) return false;
  const received = Buffer.from(input);
  const expected = Buffer.from(credential);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
