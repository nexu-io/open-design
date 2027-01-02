import type { ChatSubmission } from '../../../shared/chat-submission';
import type { LexicalComposerContextWithEditor } from '@lexical/react/LexicalComposerContext';
import type { createEmptyHistoryState } from '@lexical/react/LexicalHistoryPlugin';
import { createContext, useEffect, useEffectEvent, useState } from 'react';
import type { ComposerSnapshot } from './composerSnapshot';
import type { nativeSelection } from './nativeComposerDraft';

export const HANDOFF_UPLOAD_TAG = 'game-handoff-upload';

/** One mount's editor, retained while the full conversation surface loads. */
export function createComposerHandoff() {
  return {
    native: {
      current: { text: '', segments: [], mentions: [] } as ComposerSnapshot,
      selection: undefined as ReturnType<typeof nativeSelection>,
      focused: false,
    },
    editor: null as LexicalComposerContextWithEditor | null,
    history: undefined as ReturnType<typeof createEmptyHistoryState> | undefined,
    submit: null as string | null,
    submission: undefined as ChatSubmission | undefined,
    attach: false,
    files: [] as File[],
    consumed: false,
  };
}

export const ComposerHandoff = createContext<ReturnType<typeof createComposerHandoff> | null>(null);

export function useComposerHandoff(
  handoff: ReturnType<typeof createComposerHandoff> | null,
  { active, text, game, uploadReady, submitReady, openAttachments, upload, submit }: {
    active: boolean;
    text: string;
    game: boolean;
    uploadReady: boolean;
    submitReady: boolean;
    openAttachments: () => void;
    upload: (files: File[]) => Promise<boolean | undefined>;
    submit: () => Promise<void>;
  },
) {
  const [awaitingFiles, setAwaitingFiles] = useState(() => Boolean(handoff?.files.length));
  const attach = useEffectEvent(openAttachments);
  const sendFiles = useEffectEvent(upload);
  const send = useEffectEvent(submit);
  useEffect(() => {
    if (!handoff || handoff.consumed) return;
    if (!active) {
      handoff.consumed = true;
      return;
    }
    if (handoff.attach) {
      handoff.attach = false;
      attach();
    }
    if (awaitingFiles) {
      if (!uploadReady || !handoff.files.length) return;
      // Recheck the live draft and submit eligibility on a render after upload completion.
      void sendFiles(handoff.files.splice(0)).then(complete => {
        if (!complete) handoff.submit = null;
        setAwaitingFiles(false);
      });
      return;
    }
    if (handoff.submit !== null && handoff.submit === text && game && submitReady) {
      handoff.consumed = true;
      void send();
    } else if (handoff.submit === null) {
      handoff.consumed = true;
    }
  }, [active, awaitingFiles, game, handoff, submitReady, text, uploadReady]);
}
