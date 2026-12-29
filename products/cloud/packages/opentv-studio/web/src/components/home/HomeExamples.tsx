import { use, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from 'open-design-ui/dropdown';
import RiFilmLine from 'open-design-ui/icons/film-line';
import { PortalContainer } from '../../productRoot';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { focusComposerExample } from '../common/composerMotion';
import type { useExampleReplacement } from '../common/useExampleReplacement';
import { PillRail } from './PillRail';

interface HomeExamplesProps {
  prompt: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  example: ReturnType<typeof useExampleReplacement>;
  busy: boolean;
  adapting: boolean;
  onAdapt?: () => void;
}

export function HomeExamples({ prompt, inputRef, example, busy, adapting, onAdapt }: HomeExamplesProps) {
  const { home: t } = useI18n();
  const portal = use(PortalContainer);
  const quickStarters = [
    { id: 'short-drama', ...t.quickPills.shortDrama },
    { id: 'comic-drama', ...t.quickPills.comicDrama },
    { id: 'product-promo', ...t.quickPills.productPromo },
    { id: 'xianxia-opening', ...t.quickPills.xianxiaOpening },
    { id: 'low-cost-video', ...t.quickPills.lowCostVideo },
  ];

  return (
    <>
      {example.undo && (
        <Button type="button" size="sm" variant="plain" disabled={busy} onClick={example.undo}>
          {example.appended ? t.undoAppend : t.undoReplacement}
        </Button>
      )}
      <PillRail>
        {onAdapt && <Button
          type="button"
          variant="plain"
          className={`otv-composer-query-pill${adapting ? " active" : ""}`}
          aria-pressed={adapting}
          data-testid="home-adapt-drama-btn"
          disabled={busy}
          onClick={() => {
            trackUiClick('home_composer', 'starter_pill', { option_value: 'remake', position: 0 });
            onAdapt();
          }}
        >
          <RiFilmLine size={13} aria-hidden="true" className="otv-composer-query-pill-icon" />
          <span>{t.quickPills.remake}</span>
        </Button>}
        {quickStarters.map((item, idx) => {
          const isSelected = prompt.trim() === item.prompt.trim();
          const apply = (append = false) => {
            if (!append && adapting) onAdapt?.();
            example.apply({ title: '', text: append ? prompt + '\n' + item.prompt : item.prompt }, append);
            focusComposerExample(inputRef.current, !isSelected);
          };
          const pill = (
            <Button
              key={item.id}
              type="button"
              variant="plain"
              disabled={busy}
              className={`otv-composer-query-pill${isSelected ? ' active' : ''}`}
              aria-pressed={isSelected}
              onClick={() => {
                trackUiClick('home_composer', 'starter_pill', {
                  option_value: item.id,
                  position: idx + 1,
                });
                if (example.canInsert) apply();
              }}
            >
              <span>{item.label}</span>
            </Button>
          );
          if (example.canInsert) return pill;
          return (
            <Dropdown key={item.id}>
              <DropdownTrigger render={pill} />
              <DropdownContent container={portal} placement="bottom-start" positionerClassName="otv-od-positioner">
                <DropdownItem onClick={() => apply(true)}>{t.appendExample}</DropdownItem>
                <DropdownItem onClick={() => apply()}>{t.replaceExample}</DropdownItem>
              </DropdownContent>
            </Dropdown>
          );
        })}
      </PillRail>
    </>
  );
}
