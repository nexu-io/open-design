import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { RiCloseLine } from 'open-design-ui/icons';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { ResourceThumbnail, resourceDisplaySubtitle, resourceDisplayTitle } from './ResourcePickerDialog';
import { skillDisplay } from './skillDisplay';
import './skillDetail.css';

export function SkillDetail({ item, children, onClose, busy, menuOpen }: {
  item: SuperAgentResourceAttachment;
  children: ReactNode;
  onClose: () => void;
  busy: boolean;
  menuOpen: boolean;
}) {
  const { locale, t } = useI18n();
  const display = skillDisplay(item, locale);
  const title = useId();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLElement>('[contenteditable=true]')?.focus({ preventScroll: true });
  }, []);
  // The editor is a portal. Its React events follow the stream, not the dialog.
  useLayoutEffect(() => {
    const root = ref.current!;
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || menuOpen) return;
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const stops = [...root.querySelectorAll<HTMLElement>('button:enabled, [contenteditable=true], [tabindex="0"]')]
          .filter(node => node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length);
        const first = stops[0];
        const last = stops.at(-1);
        if (first && last && document.activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }
    root.addEventListener('keydown', handleKey);
    return () => root.removeEventListener('keydown', handleKey);
  }, [busy, menuOpen, onClose]);
  // Escape the route slot’s layout containment while retaining the agent theme.
  return createPortal(<div className="om-super-agent om-creation-skill-dialog" ref={ref} onMouseDown={event => {
    if (event.target === event.currentTarget && !busy && !menuOpen) onClose();
  }}>
    <div role="dialog" aria-modal="true" aria-labelledby={title} className="om-creation-skill-dialog-panel">
      <div className="om-creation-skill-dialog-art" aria-hidden="true">
        <div className="om-creation-skill-dialog-backdrop"><ResourceThumbnail item={item} iconSize={0} /></div>
        <ResourceThumbnail item={item} iconSize={72} />
      </div>
      <div className="om-creation-skill-dialog-body">
        <Button variant="ghost" className="om-creation-skill-dialog-close" type="button" aria-label={t('Close')}
          icon={<RiCloseLine size={18} />} disabled={busy} onClick={onClose} />
        <small>{t('Skill library')}　/　{item.kind === 'workflow' ? t('Workflows') : item.kind === 'design-skill' ? t('Design skills') : t('Skill')}</small>
        <h2 id={title}>{resourceDisplayTitle(display, t)}</h2>
        <p>{resourceDisplaySubtitle(display, t)}</p>
        <div className="om-creation-skill-dialog-label">{t('Creative request')}</div>
        {children}
      </div>
    </div>
  </div>, document.body);
}
