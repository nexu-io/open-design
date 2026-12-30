import { StudioShowcase, type MotionRemix } from './StudioShowcase';
import { useI18n } from '../i18n/I18n';
import { FeaturedModelRail } from '../motion/FeaturedModelRail';
import { useExplorePageConfig } from '../motion/explorePageClient';

export default function HomeShowcase({ active, onOpenModelHub, onOpenGame, onPrototype, onMotionRemix }: {
  active: boolean;
  onOpenModelHub?: (id: string) => void;
  onOpenGame?: (id?: string) => void;
  onMotionRemix?: MotionRemix;
  onPrototype: (prompt: string) => void;
}) {
  const { t, locale } = useI18n();
  const { config } = useExplorePageConfig(locale, active);
  return (
    <>
      {onOpenModelHub && <FeaturedModelRail active={active} exploreConfig={config} onOpenModelHub={onOpenModelHub}
        updatesTitle={t('Latest updates')} />}
      <StudioShowcase active={active} onOpenGame={onOpenGame}
        onMotionRemix={onMotionRemix} onPrototype={() => onPrototype(t('Help me design a clickable app prototype. First clarify who will use it and their main task. Then connect the home, detail and completion screens into a working flow.'))} />
    </>
  );
}
