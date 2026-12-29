import { expect, it } from 'vitest';
import { landingCommit, resolveExternalPendingSubmission } from './optimisticHandoff';

it.each(['pending', 'queued', 'checking'])('hides homepage content during %s without changing ordinary previews', phase => {
  for (const landing of [true, false]) {
    const payload = { prompt: 'a private draft', autoSend: true, ...(landing && { [landingCommit]: () => true }) };
    const preview = resolveExternalPendingSubmission({
      active: true, cloudGuest: false, chatId: null, composerScopeKey: 7,
      pendingExternalHandoff: phase === 'pending' ? { id: 'draft', queuedAt: 1, payload } : null,
      pendingAutoSends: phase === 'pending' ? [] : [
        { id: 1, submissionId: 'draft', scopeKey: 7, queuedAt: 1, inFlight: phase === 'checking', payload },
      ],
    });
    expect(preview?.text).toBe(landing ? undefined : payload.prompt);
  }
});
