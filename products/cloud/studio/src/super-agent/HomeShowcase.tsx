import { StudioShowcase, type MotionRemix } from './StudioShowcase';
import { useI18n } from '../i18n/I18n';
import { HorizontalRail } from '../motion/HorizontalRail';
import { ModelHubCard } from '../motion/ModelHubCard';
import { modelHubCards } from '../motion/modelHubCards';
const featuredModels = modelHubCards.filter(hub => ['seedance-2-6', 'nano-banana-3', 'happywan'].includes(hub.id));
const prototypePrompt = '帮我设计一个可点击的应用原型。先确认目标用户和核心任务，再设计首页、详情页和操作完成页，并把页面之间的交互串起来。';

export default function HomeShowcase({ active, onOpenModelHub, onOpenGame, onPrototype, onProductImage, onMotionRemix }: {
  active: boolean;
  onOpenModelHub?: (id: string) => void;
  onOpenGame?: (id?: string) => void;
  onMotionRemix?: MotionRemix;
  onProductImage?: (file: File) => void;
  onPrototype: (prompt: string) => void;
}) {
  const { locale } = useI18n();
  return (
    <>
      <div className="om-home-updates">
        <h2>{locale.startsWith('zh') ? '最新动态' : 'Latest updates'}</h2>
        <HorizontalRail hideArrows label={locale.startsWith('zh') ? '精选模型' : 'Featured models'}
          viewportClassName="om-home-row om-home-row-studios om-creation-models">
          {featuredModels.map(hub => (
            <ModelHubCard key={hub.id} hub={hub} active={active} onOpen={() => onOpenModelHub?.(hub.id)} />
          ))}
        </HorizontalRail>
      </div>
      <StudioShowcase active={active} onOpenGame={onOpenGame}
        onMotionRemix={onMotionRemix} onProductImage={onProductImage} onPrototype={() => onPrototype(prototypePrompt)} />
    </>
  );
}
