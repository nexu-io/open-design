import { Button } from 'open-design-ui/button';
import { RiArrowUpLine } from 'open-design-ui/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from 'open-design-ui/tooltip';
import { PromptInput } from 'open-design-ui/prompt-input';
import type { ReactNode } from 'react';
import './homePromptInput.css';

// Like Motion, keep the controlled editor and its actions together in tools.
// PromptInput's own textarea only supports an uncontrolled plain-text draft.
export function HomePromptInput({ children }: { children: ReactNode }) {
  return <PromptInput mode="page" className="om-home-prompt max-w-none" disabled tools={children} />;
}

export function HomeInspirationIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
      <g transform="rotate(-14 12 12)">
        <rect x="3" y="3" width="18" height="18" rx="4" strokeWidth="1.9" />
        <path d="M8 8h.01M12 12h.01M16 16h.01" strokeWidth="3.1" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function HomeSendButton({ label, loading, disabled, disabledHint, onClick }: {
  label: string;
  loading: boolean;
  disabled: boolean;
  disabledHint?: string;
  onClick: () => void;
}) {
  // Scope out the Studio shell's transparent disabled state in both composers.
  const hint = disabled && disabledHint;
  const button = (
    <span data-odui-surface="studio" className="inline-flex">
      <Button type="button" className="om-sa-send-btn" data-sending={loading || undefined} variant="primary" size="md" icon={<RiArrowUpLine />}
        aria-label={label} title={hint ? undefined : label} aria-description={hint || undefined} loading={loading} disabled={disabled} onClick={onClick} />
    </span>
  );
  if (!hint) return button;
  // Disabled buttons cannot receive focus and may ignore pointer events.
  return <Tooltip>
    <TooltipTrigger render={<span className="inline-flex [&_button]:pointer-events-none" tabIndex={0} aria-label={label}>{button}</span>} />
    <TooltipContent positionerClassName="z-200">{hint}</TooltipContent>
  </Tooltip>;
}
