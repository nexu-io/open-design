import { useCallback, useEffect, useRef, useState, type RefCallback } from 'react';
import { odiClipDuration } from '../../../../packages/design-system/react/OdiAvatar';
import { PersonalAgentAvatar, type AgentExpression } from '../PersonalAgentAvatar';

// React detaches the greeting before attaching the header in the same commit.
// Measure the visible artwork, including its scale and the stream's scroll offset.
export function useOdiIdentityTransition() {
  const greeting = useRef<DOMRect | null>(null);
  return useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    if (node.classList.contains('om-pa-empty-identity')) {
      return () => {
        const rect = node.querySelector('.om-pa-sprig')?.getBoundingClientRect();
        const viewport = node.closest('.om-pa-stream-scroll')?.getBoundingClientRect();
        if (!rect?.width || !viewport || rect.bottom <= viewport.top || rect.top >= viewport.bottom) return;
        greeting.current = rect;
        // Do not carry the origin across loading, account changes or navigation.
        queueMicrotask(() => { greeting.current = null; });
      };
    }

    const from = greeting.current;
    if (!from) return;
    greeting.current = null;
    const to = node.querySelector('.om-pa-sprig')?.getBoundingClientRect();
    if (!to?.width) return;
    node.style.setProperty('--om-pa-from-x', (from.left - to.left + (from.width - to.width) / 2) + 'px');
    node.style.setProperty('--om-pa-from-y', (from.top - to.top + (from.height - to.height) / 2) + 'px');
    node.style.setProperty('--om-pa-from-scale', String(from.width / to.width));
    node.dataset.arriving = 'true';
  }, []);
}

export function useOdiReactions(composerText: string) {
  const [typing, setTyping] = useState(false);
  const [reaction, setReaction] = useState<{ mood: 'happy' | 'concerned' } | null>(null);
  useEffect(() => {
    if (!typing) return;
    const timer = window.setTimeout(() => setTyping(false), 900);
    return () => window.clearTimeout(timer);
  }, [typing, composerText]);

  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), odiClipDuration(reaction.mood));
    return () => window.clearTimeout(timer);
  }, [reaction]);

  return { typing, setTyping, reaction, setReaction };
}

export function OdiIdentity({ identityRef, isEmptyThread, displayName, avatarExpression, statusText, dot }: {
  identityRef: RefCallback<HTMLDivElement>;
  isEmptyThread: boolean;
  displayName: string;
  avatarExpression: AgentExpression;
  statusText: string;
  dot: string;
}) {
  return (
    <div ref={identityRef} className={isEmptyThread ? 'om-pa-empty-identity' : 'om-pa-identity-stack'}>
      <PersonalAgentAvatar greeting={isEmptyThread} name={displayName} expression={avatarExpression} />
      <div className="om-pa-identity-info">
        <span className="om-pa-state-dot" data-state={dot} aria-hidden="true" />
        <span className="om-subtitle om-pa-identity-title-row">
          <span>{displayName}</span>
        </span>
        <span className="om-eyebrow om-pa-identity-meta" role="status" aria-live="polite">
          <span>{statusText}</span>
        </span>
      </div>
    </div>
  );
}
