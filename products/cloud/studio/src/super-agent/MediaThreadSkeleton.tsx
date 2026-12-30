import { useI18n } from '../i18n/I18n';
import './mediaConversation.css';

export function MediaTurnSkeleton() {
  const { t } = useI18n();
  return (
    <article aria-busy="true" aria-label={t('Loading…')}>
      <div className="mc-placeholder mc-placeholder-title" />
      <div className="mc-grid mc-placeholder-grid" data-cols="4" aria-hidden="true">
        {[0, 1, 2, 3].map(index => <div key={index} className="mc-placeholder" />)}
      </div>
    </article>
  );
}

export function MediaThreadSkeleton() {
  return (
    <section className="om-sa-stream mc-thread">
      <div className="om-sa-stream-head" aria-hidden="true" />
      <div className="mc-feed">
        <MediaTurnSkeleton />
        <MediaTurnSkeleton />
      </div>
    </section>
  );
}
