export const workspaceRetryKey = 'om:sa-workspace-retry';

// Attach the owner to a request without including private state in its JSON. Shared with mounted Game.
export const generationSubmission = Symbol('generationSubmission');

export type ChatOwner = { user: string; workspace?: string };
type Binding = { owner?: ChatOwner };

export type ChatSubmission = {
  binding: Binding;
  initial?: Promise<ChatOwner | undefined>;
  unconfirmed?: boolean;
  /** Recheck the live page after asynchronous binding, immediately before a handoff write. */
  canDispatch?: (submission: ChatSubmission) => boolean;
  /** Shared only within this mount and signed-in lifetime. A logout retires all pending drafts. */
  session?: { revision: number };
  ownerMismatch?: { revision?: number };
};

/** One binding per verified session scope. Cold starts and guests acquire their first owner exactly once. */
export function createChatOwners() {
  let binding: Binding = {};
  let session = { revision: 0 };
  return {
    capture(guest = false, resolve?: () => Promise<ChatOwner | undefined>): ChatSubmission {
      // Start a cold read at the user action, before waiting for an upload, save or queue.
      if (binding.owner || !resolve || guest) return { binding, session };
      // The click's own response can arrive after a newer account has already been published.
      const initial = resolve().catch(() => {
        console.warn('Could not read the current account for chat submission');
        return undefined;
      });
      return { binding, initial, session };
    },
    update(user?: string, workspace?: string) {
      if (!user) {
        session = { revision: 0 };
        if (binding.owner) binding = {};
        return;
      }
      session.revision++;
      if (binding.owner?.user === user && binding.owner.workspace === workspace) return;
      if (binding.owner) binding = {};
      binding.owner = { user, workspace };
    },
    /** Retire earlier clicks without forgetting the owner, so later clicks by that owner still match. */
    renew() {
      binding = { ...binding };
    },
  };
}

export function manualSubmission(original: ChatSubmission | undefined) {
  if (original?.unconfirmed) return;
  return original;
}

export async function chatHeaders(submission?: ChatSubmission): Promise<Record<string, string>> {
  if (!submission) return {};
  if (submission.initial) {
    const owner = await submission.initial;
    if (owner) submission.binding = { owner };
    else submission.unconfirmed = true;
    submission.initial = undefined;
  }
  const { binding } = submission;
  if (submission.unconfirmed || !binding.owner) throw new Error('Could not update account');
  return {
    'x-studio-draft-state': binding.owner.workspace ? 'owned' : 'user-only',
    'x-studio-draft-user-id': binding.owner.user,
    ...(binding.owner.workspace && { 'x-studio-draft-workspace-id': binding.owner.workspace }),
  };
}

export function parseWorkspaceRetry(raw: string | null) {
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    if (typeof saved?.user === 'string' && typeof saved.workspace === 'string' &&
      typeof saved.route === 'string' && typeof saved.text === 'string' && Date.now() < saved.expires) {
      return saved as Required<ChatOwner> & { route: string; text: string; expires: number; card?: string; queueId?: string };
    }
  } catch {
    // fail-open: Invalid session data is discarded without blocking a new chat.
  }
}
