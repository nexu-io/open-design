import { PromptInput } from 'open-design-ui/prompt-input';
import { type ComponentPropsWithRef, useContext, useState } from 'react';
import { HomePromptInput } from '../composer/HomePromptInput';
import { ComposerHandoff, createComposerHandoff } from './ComposerHandoff';

export function ComposerSurface({ motion, home, ...props }: ComponentPropsWithRef<'div'> & { motion: boolean; home?: boolean }) {
  // Switching the Motion wrapper remounts the editor subtree. Keep the editor
  // that received the restored draft, including its template text and mentions.
  const handoff = useContext(ComposerHandoff);
  const [surfaceEditor] = useState(createComposerHandoff);
  const composer = (
    <ComposerHandoff.Provider value={handoff ?? surfaceEditor}>
      <div {...props} />
    </ComposerHandoff.Provider>
  );
  if (home) return <HomePromptInput>{composer}</HomePromptInput>;
  if (!motion) return composer;

  // PromptInput 0.3 has no editor slot. Keep Lexical, its mentions and the existing
  // submission controls together. DockableModeComposer owns focus and collapsing.
  return <PromptInput mode="page" className="om-sa-motion-prompt" tools={composer} disabled />;
}
