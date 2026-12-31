import { act } from 'react';
import { beforeEach, vi } from 'vitest';
import * as home from './CreationHome';
import { getStudioPromptStarters, type StudioPromptStarter } from './studioPromptStarters';

// Exercise template draft and sign-in restoration independently of the retired card row.
beforeEach(() => {
  const spy = vi.spyOn(home, 'CreationHome');
  return () => { spy.mockRestore(); };
});

export async function seedHomeDraft(label: string) {
  const starter = getStudioPromptStarters('default', 'en').find(item => item.label === label);
  const props = vi.mocked(home.CreationHome).mock.lastCall?.[0];
  if (!starter || !props || !('onHomePrompt' in props)) throw new Error(`Missing home draft fixture: ${label}`);
  const apply: (text: string, starter: StudioPromptStarter) => void = props.onHomePrompt;
  await act(async () => apply(starter.prompt, starter));
}
