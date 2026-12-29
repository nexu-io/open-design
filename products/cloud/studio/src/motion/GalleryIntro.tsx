import { Button } from 'open-design-ui/button';
import type { ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import '../../../packages/design-system/studio/discovery.css';
import { RiAddLine, RiArrowRightUpLine, RiSparklingLine } from 'open-design-ui/icons';

/** The introductory tile participates in the same masonry flow as media cards. */
export function GalleryIntro({ eyebrow, title, description, count, disabled, onSurprise, submitLabel, submitUrl, onSubmit, createAction, afterActions }: {
  eyebrow: string; title: string; description?: string; count: string; disabled: boolean;
  onSurprise: () => void; submitLabel: string; submitUrl: string; onSubmit?: () => void;
  createAction?: { label: string; onClick: () => void };
  afterActions?: ReactNode;
}) {
  const { t } = useI18n();
  const submit = <a className={createAction ? "om-button" : "om-gallery-submit"} href={submitUrl} onClick={onSubmit} target="_blank" rel="noreferrer">{submitLabel}<RiArrowRightUpLine size={15} className="motion-icon" /></a>;
  const surprise = <Button variant="plain" type="button" className={createAction ? "om-nav-item" : "om-gallery-surprise"} disabled={disabled} onClick={onSurprise}><RiSparklingLine size={17} className="motion-icon" />{t('Surprise me')}{!createAction && <RiArrowRightUpLine size={16} className="motion-icon" />}</Button>;
  return <section className="om-gallery-intro">
    <span className="om-gallery-eyebrow">{eyebrow}</span><h1>{title}</h1>
    {description && <p>{description}</p>}
    <div className="om-gallery-intro-actions">
      {createAction ? <>
        <Button size="sm" variant="ghost" type="button" className="om-button h-auto" data-primary onClick={createAction.onClick}><RiAddLine size={16} />{createAction.label}</Button>
        {submit}
        <div className="om-gallery-intro-auxiliary">{surprise}</div>
      </> : <>{surprise}{submit}</>}
    </div>
    {afterActions}
    <small>{count}</small>
  </section>;
}
