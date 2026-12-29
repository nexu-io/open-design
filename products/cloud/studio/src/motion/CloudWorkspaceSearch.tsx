import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Suspense, useEffect, useRef, useState } from 'react';
import type { CreativeStudio, ExploreCommunity } from '../../../shared/studio-catalog';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import type { StudioDestination } from './creativeStudios';
import { reportCommandPaletteOpened } from './pageTracking';

import { CloudWorkspaceSearchResults, loadCloudWorkspaceSearchResults, preloadOnIntent } from './workspaceFeatureImports';
import { RiSearchLine } from 'open-design-ui/icons';

const warmResults = () => preloadOnIntent(loadCloudWorkspaceSearchResults);

export type WorkspaceSearchProps = {
  initialOpenMethod?: 'keyboard' | 'pointer';
  onChoose?: () => void;
  onSkill: (id: string) => void; onScene: (scene: StudioDestination) => void; onStudio: (studio: CreativeStudio) => void;
  onAsset: (id: string, version: string) => void; onCommunity: (community: ExploreCommunity) => void;
  onOpenGame?: (gameId: string) => void;
  onAgentChat?: (chatId: string) => void;
  destination: StudioDestination | null; onLibrary: () => void; onAccount: () => void;
};

export function CloudWorkspaceSearch(props: WorkspaceSearchProps) {
  const { t } = useI18n();
  const { onChoose } = props;
  const [open, setOpen] = useState(Boolean(props.initialOpenMethod));
  const [input, setInput] = useState('');
  const [offset, setOffset] = useState(0);
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      reportCommandPaletteOpened(props.initialOpenMethod ?? 'pointer');
    }
    wasOpenRef.current = open;
  }, [open, props.initialOpenMethod]);
  return <Popover tooltip={onChoose ? undefined : t('Search workspace')} modal={false} open={open} onOpenChange={setOpen} align="end" aria-label={t('Search workspace')} className="om-selection-panel om-workspace-search"
    trigger={<Button onPointerEnter={warmResults} onFocus={warmResults} variant="plain" className={onChoose ? 'om-nav-item om-workspace-search-trigger' : 'om-nav-item om-workspace-search-trigger om-header-icon'} aria-label={t('Search workspace')}><RiSearchLine size={17} />{onChoose && t('Search workspace')}</Button>}>
    {open && <>
      <Input autoFocus size="default" type="search" prefix={<RiSearchLine size={16} className="text-text-muted" />} maxLength={180} value={input} onChange={event => { setInput(event.target.value); setOffset(0); }} placeholder={t('Search workspace')} aria-label={t('Search workspace')} />
      <Suspense fallback={<Skeleton className="om-creative-model-skeleton" />}>
        <CloudWorkspaceSearchResults {...props} query={input.trim().toLocaleLowerCase()} offset={offset} setOffset={setOffset}
          onChoose={() => { setOpen(false); onChoose?.(); }} />
      </Suspense>
    </>}
  </Popover>;
}
