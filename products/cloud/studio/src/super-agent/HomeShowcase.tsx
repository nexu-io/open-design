import { StudioShowcase, type MotionRemix } from './StudioShowcase';
import { useI18n } from '../i18n/I18n';
import { FeaturedModelRail } from '../motion/FeaturedModelRail';
import { useExplorePageConfig } from '../motion/explorePageClient';

const prototypePrompt = '帮我设计一个可点击的应用原型。先确认目标用户和核心任务，再设计首页、详情页和操作完成页，并把页面之间的交互串起来。';

export default function HomeShowcase({ active, onOpenModelHub, onOpenGame, onPrototype, onMotionRemix }: {
  active: boolean;
  onOpenModelHub?: (id: string) => void;
  onOpenGame?: (id?: string) => void;
  onMotionRemix?: MotionRemix;
  onPrototype: (prompt: string) => void;
}) {
  const { locale } = useI18n();
  const { config } = useExplorePageConfig(locale, active);
  return (
    <>
      {onOpenModelHub && <FeaturedModelRail active={active} exploreConfig={config} onOpenModelHub={onOpenModelHub}
        updatesTitle={locale.startsWith('zh') ? '最新动态' : 'Latest updates'} />}
      <StudioShowcase active={active} onOpenGame={onOpenGame}
        onMotionRemix={onMotionRemix} onPrototype={() => onPrototype(prototypePrompt)} />
    </>
  );
}
