import { useEffect, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import type { ScenarioDefinition, ScenarioId } from '../../../shared/scenarios';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { scenarioCover } from './scenarioCovers';
import './scenarioStyles';
import { RiArrowRightLine } from 'open-design-ui/icons';

const cardSummaries: Record<ScenarioId, { description: string; outputSteps: readonly string[] }> = {
  'motion-full-chain': {
    description: 'Create a complete package from one brief.',
    outputSteps: ['storyboard', 'motion-film', 'soundtrack'],
  },
  'gemini-4-neon': {
    description: 'Let viewers interact right in the browser.',
    outputSteps: ['code-animation', 'stills', 'film'],
  },
  'design-full-chain': {
    description: 'Give your launch a consistent look.',
    outputSteps: ['landing-page', 'page-images', 'promo-video'],
  },
  'black-friday': {
    description: 'Build a campaign around your offer.',
    outputSteps: ['product-images', 'detail-page', 'sales-film'],
  },
  'ai-influencer': {
    description: 'Keep your character consistent throughout the episode.',
    outputSteps: ['persona', 'voice', 'talking-video'],
  },
};

export type ScenarioCardProps = {
  scenario: ScenarioDefinition;
  variant: 'tile' | 'card' | 'compact';
  onStart(): void;
  meta?: ReactNode;
};

export function ScenarioCard({ scenario, variant, onStart, meta }: ScenarioCardProps) {
  const { t } = useI18n();
  const coverSrc = scenarioCover(scenario.id);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [coverSrc]);

  const summary = cardSummaries[scenario.id];
  const outputs = scenario.steps.filter(step => summary.outputSteps.includes(step.id));
  const startAction = variant !== 'compact' && (
    <span className={variant === 'card' ? 'om-cover-action om-scenario-card-cta' : 'om-scenario-card-cta'}>
      <span>{t(variant === 'tile' ? 'Start' : 'Start workflow')}</span>
      <RiArrowRightLine size={14} />
    </span>
  );

  return (
    <article
      className="om-scenario-card"
      data-scenario-card={scenario.id}
      data-variant={variant}
    >
      <Button
        variant="plain"
        type="button"
        className="om-scenario-card-trigger"
        onClick={onStart}
      >
        <div className="om-scenario-card-cover">
          {coverSrc && !imgFailed ? (
            <img
              src={coverSrc}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setImgFailed(true)}
            />
          ) : (
            <CoverPlaceholder fill />
          )}
          {scenario.badge && (
            <span className="om-badge om-scenario-card-badge" data-nav-badge={scenario.badge}>
              {t(scenario.badge === 'Top' ? 'Featured' : scenario.badge)}
            </span>
          )}
          {variant === 'card' && startAction}
        </div>

        <div className="om-scenario-card-body">
          <h3 className="om-scenario-card-title">{t(scenario.title)}</h3>
          <p className="om-scenario-card-subtitle">{t(summary.description)}</p>

          {variant !== 'compact' && (
            <div className="om-scenario-card-outputs" role="group" aria-label={t('Workflow outputs')}>
              {outputs.map(step => (
                <span
                  key={step.id}
                  className="om-scenario-step-chip"
                  data-step-type={step.type}
                  title={t(step.title)}
                >
                  <RemixIcon name={step.icon} size={12} />
                  {variant === 'card' && <span>{t(step.title)}</span>}
                </span>
              ))}
            </div>
          )}

          {variant === 'tile' && startAction}
        </div>
      </Button>

      {meta && <div className="om-scenario-card-meta">{meta}</div>}
    </article>
  );
}
