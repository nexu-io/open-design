import './gameSessionToolbar.css';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { SessionActions } from '../contexts/SessionActions';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  NEW_VIEWER_TAB_ID,
  artifactCanonicalAddress,
  isPlayableAdArtifact,
  type SuperAgentArtifact,
  type SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import { Popover } from '../components/ui/Popover';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { resourceIcon } from './ResourcePickerDialog';
import { RiAddLine, RiArrowDownSLine, RiArrowLeftLine, RiArrowRightLine, RiCheckLine, RiCloseLine, RiFullscreenExitLine, RiFullscreenLine, RiGlobalLine, RiRefreshLine, RiSearchLine } from 'open-design-ui/icons';

export type GameStudioTabId = 'preview' | 'code' | 'cloud';

export interface GameStudioTabDescriptor {
  id: GameStudioTabId;
  label: string;
  icon: string;
  /** Reserved slots (such as Cloud services) stay off until their backend panel is wired. */
  enabled: boolean;
}

export const GAME_STUDIO_TAB_REGISTRY: readonly GameStudioTabDescriptor[] = [
  { id: 'preview', label: 'Preview', icon: 'eye-line', enabled: true },
  { id: 'code', label: 'Code', icon: 'code-s-slash-line', enabled: true },
  { id: 'cloud', label: 'Cloud', icon: 'cloud-line', enabled: false },
];

export interface GameStudioTopbarProps {
  active: boolean;
  activeView: GameStudioTabId | 'publish' | 'trailer';
  activeArtifact: SuperAgentArtifact | null;
  openTabs: SuperAgentArtifact[];
  showNewTab: boolean;
  expanded: boolean;
  hasCodeView: boolean;
  targetIcon?: string;
  targetDisplayLabel: string;
  addressDraft: string;
  onAddressDraftChange: (next: string) => void;
  onResetAddressDraft?: () => void;
  onSubmitAddress: (raw: string) => void;
  normalizeAddress: (raw: string) => string | null;
  quickOpenItems: SuperAgentResourceAttachment[];
  remoteSuggestions?: SuperAgentResourceAttachment[];
  onSearchQueryChange?: (query: string) => void;
  webTabTitles: Record<string, string>;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
  onOpenResource: (item: SuperAgentResourceAttachment) => void;
  onSelectStudioTab: (tab: GameStudioTabId) => void;
  onToggleExpand: () => void;
  onClosePane: () => void;
  viewerProgressLoading?: boolean;
  compactToolbar?: boolean;
  audioNode?: ReactNode;
  viewportNode?: ReactNode;
  annotateNode?: ReactNode;
  screenshotNode?: ReactNode;
  consoleNode?: ReactNode;
  extraToolsNode?: ReactNode;
  gameBuildStatusNode?: ReactNode;
  browserMenuNode?: ReactNode;
  remixNode?: ReactNode;
  shareNode?: ReactNode;
  runtimeErrorsNode?: ReactNode;
  publishNode?: ReactNode;
  tabIconFor: (artifact: SuperAgentArtifact) => string;
}

function tabSubtitle(item: SuperAgentArtifact, t: (key: string) => string): string {
  if (isPlayableAdArtifact(item)) return t('Ad-revenue game');
  return item.subtitle || artifactCanonicalAddress(item);
}

export function GameStudioTopbar({
  active,
  activeView,
  activeArtifact,
  openTabs,
  showNewTab,
  expanded,
  hasCodeView,
  targetIcon,
  targetDisplayLabel,
  addressDraft,
  onAddressDraftChange,
  onResetAddressDraft,
  onSubmitAddress,
  normalizeAddress,
  quickOpenItems,
  remoteSuggestions,
  onSearchQueryChange,
  webTabTitles,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onReload,
  onSelectTab,
  onCloseTab,
  onNewTab,
  onOpenResource,
  onSelectStudioTab,
  onToggleExpand,
  onClosePane,
  viewerProgressLoading = false,
  compactToolbar = false,
  audioNode,
  viewportNode,
  annotateNode,
  screenshotNode,
  consoleNode,
  extraToolsNode,
  gameBuildStatusNode,
  browserMenuNode,
  remixNode,
  shareNode,
  runtimeErrorsNode,
  publishNode,
  tabIconFor,
}: GameStudioTopbarProps) {
  const { t } = useI18n();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [searchTouched, setSearchTouched] = useState(false);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const submittedFromSwitcherRef = useRef(false);

  useEffect(() => {
    setSwitcherOpen(false);
    setSearchTouched(false);
    submittedFromSwitcherRef.current = false;
  }, [active, activeView, activeArtifact?.id, showNewTab]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onWindowBlur = () => {
      if (!submittedFromSwitcherRef.current) {
        onResetAddressDraft?.();
      }
      submittedFromSwitcherRef.current = false;
      setSwitcherOpen(false);
      setSearchTouched(false);
    };
    window.addEventListener('blur', onWindowBlur);
    return () => window.removeEventListener('blur', onWindowBlur);
  }, [switcherOpen, onResetAddressDraft]);

  const visibleTabs = GAME_STUDIO_TAB_REGISTRY.filter(item => item.enabled && (item.id !== 'code' || hasCodeView));
  const viewLabel = activeView === 'publish' ? 'Publish'
    : activeView === 'trailer' ? 'Trailer'
    : visibleTabs.find(item => item.id === activeView)?.label ?? 'Preview';
  const isWebOrNewTab = activeArtifact?.kind === 'web' || showNewTab;
  const trimmedDraft = addressDraft.trim();
  const normalizedDraft = trimmedDraft ? normalizeAddress(trimmedDraft) : null;
  const filterQuery = searchTouched ? trimmedDraft.toLowerCase() : '';
  const showAddressSuggestions = Boolean(
    searchTouched
    && trimmedDraft
    && !/^(?:design|motion|game|export|asset|brand):\/\//i.test(trimmedDraft),
  );
  const remoteSearchQuery = switcherOpen && showAddressSuggestions && !normalizedDraft ? trimmedDraft : '';
  useEffect(() => {
    onSearchQueryChange?.(remoteSearchQuery);
  }, [onSearchQueryChange, remoteSearchQuery]);
  const filteredOpenTabs = useMemo(() => {
    if (!filterQuery) return openTabs;
    return openTabs.filter(tab => {
      const title = `${tab.title} ${tab.kind === 'web' ? (webTabTitles[tab.id] ?? '') : ''}`.toLowerCase();
      const subtitle = tabSubtitle(tab, t).toLowerCase();
      const url = (tab.url ?? '').toLowerCase();
      return title.includes(filterQuery) || subtitle.includes(filterQuery) || url.includes(filterQuery);
    });
  }, [filterQuery, openTabs, webTabTitles, t]);
  const matchedResources = useMemo(() => {
    if (!showAddressSuggestions) return [];
    const q = trimmedDraft.toLowerCase();
    const localMatches = quickOpenItems.filter(item =>
      `${item.title} ${item.subtitle ?? ''}`.toLowerCase().includes(q),
    );
    if (!remoteSuggestions?.length) {
      return localMatches.slice(0, 3);
    }
    const merged: SuperAgentResourceAttachment[] = [];
    const seen = new Set<string>();
    const pushUnique = (item: SuperAgentResourceAttachment) => {
      const key = `${item.kind}:${item.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    };
    const remoteProjects = remoteSuggestions.filter(item => item.tags?.includes('mine'));
    const remoteTemplates = remoteSuggestions.filter(item => !item.tags?.includes('mine'));
    for (const item of remoteProjects) pushUnique(item);
    for (const item of localMatches) pushUnique(item);
    for (const item of remoteTemplates) pushUnique(item);
    return merged.slice(0, 5);
  }, [quickOpenItems, remoteSuggestions, showAddressSuggestions, trimmedDraft]);

  const gameTrigger = useOptionalWorkspaceChrome()?.setGameTriggerHost;
  return (
    <header className="om-sa-viewer-toolbar om-sa-game-studio-bar" data-game-studio>
      <div className="om-sa-game-studio-views">
        {active && expanded && gameTrigger && <span ref={gameTrigger} className="om-sa-sidebar-trigger-host" />}
        <Tabs
          variant="text"
          size="mini"
          value={activeView}
          onValueChange={next => onSelectStudioTab(next as GameStudioTabId)}
          className="contents"
        >
          <TabsList className="om-sa-game-studio-tabs" aria-label={t('Game Studio views')} activateOnFocus>
            {visibleTabs.map(tab => {
              const isActive = activeView === tab.id;
              return (
                <Tooltip key={tab.id} label={t(tab.label)}>
                  <TabsTrigger
                    value={tab.id}
                    aria-label={t(tab.label)}
                    className="om-sa-game-studio-tab"
                    data-tab-id={tab.id}
                    data-active={isActive || undefined}
                    onClick={isActive ? () => onSelectStudioTab(tab.id) : undefined}
                  >
                    <RemixIcon name={tab.icon} size={14} />
                    <span className="om-sa-game-tab-label">{t(tab.label)}</span>
                  </TabsTrigger>
                </Tooltip>
              );
            })}
          </TabsList>
        </Tabs>
        {activeView === 'preview' && (embeddedEditors || !['web', 'motion-project', 'design-project'].includes(activeArtifact?.kind ?? '')) && (
          <>
            <Tooltip label={t('Reload')}>
              <Button size="xs"
                variant="ghost"
                className="motion-icon-button"
                aria-label={t('Reload')}
                disabled={!activeArtifact}
                onClick={onReload}
                icon={<RiRefreshLine size={14} />}
              />
            </Tooltip>
            {audioNode}
          </>
        )}
      </div>

      <div className="om-sa-game-studio-center">
        {activeView === 'preview' ? (
          <>
            <div className="om-sa-game-browser-bar">
              {viewportNode}

              {embeddedEditors && isWebOrNewTab && (
                <div className="om-sa-nav-btns">
                  <Tooltip label={t('Back')}>
                    <Button size="xs"
                      variant="ghost"
                      className="motion-icon-button"
                      aria-label={t('Back')}
                      disabled={activeArtifact?.kind !== 'web' || !canGoBack}
                      onClick={onBack}
                      icon={<RiArrowLeftLine size={14} />}
                    />
                  </Tooltip>
                  <Tooltip label={t('Forward')}>
                    <Button size="xs"
                      variant="ghost"
                      className="motion-icon-button"
                      aria-label={t('Forward')}
                      disabled={activeArtifact?.kind !== 'web' || !canGoForward}
                      onClick={onForward}
                      icon={<RiArrowRightLine size={14} />}
                    />
                  </Tooltip>
                </div>
              )}

              <Popover
                open={switcherOpen}
                onOpenChange={nextOpen => {
                  setSwitcherOpen(nextOpen);
                  setSearchTouched(false);
                  if (nextOpen) {
                    submittedFromSwitcherRef.current = false;
                    onResetAddressDraft?.();
                    requestAnimationFrame(() => urlInputRef.current?.select());
                  } else {
                    if (!submittedFromSwitcherRef.current) {
                      onResetAddressDraft?.();
                    }
                    submittedFromSwitcherRef.current = false;
                  }
                }}
                side="bottom"
                align="center"
                aria-label={t('Switch preview tab or enter URL')}
                tooltip={t('Switch preview tab or enter URL')}
                className="om-sa-game-switcher-popover"
                trigger={
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-game-target-trigger"
                    data-active={switcherOpen || undefined}
                    aria-label={t('Switch preview tab or enter URL')}
                    aria-expanded={switcherOpen}
                  >
                    {targetIcon && <RemixIcon name={targetIcon} size={13} className="om-sa-game-target-icon" />}
                    <span className="om-sa-game-target-label">
                      {targetDisplayLabel || t('New tab')}
                    </span>
                    {openTabs.length > 1 && (
                      <span className="om-sa-game-tab-count" aria-label={t('Open tabs')}>
                        {openTabs.length}
                      </span>
                    )}
                    <RiArrowDownSLine size={13} className="om-sa-device-caret" />
                  </Button>
                }
              >
                <div className="om-sa-game-switcher-body">
                  <form
                    className="om-sa-game-url-form"
                    onSubmit={event => {
                      event.preventDefault();
                      submittedFromSwitcherRef.current = true;
                      setSwitcherOpen(false);
                      onSubmitAddress(addressDraft);
                    }}
                  >
                    {normalizedDraft ? <RiGlobalLine size={14} /> : <RiSearchLine size={14} />}
                    <Input
                      ref={urlInputRef}
                      data-panel-search-input=""
                      className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                      inputClassName="px-0"
                      value={addressDraft}
                      placeholder={t('Search web, artifacts, or enter a URL')}
                      aria-label={t('Artifact address bar')}
                      onChange={event => {
                        setSearchTouched(true);
                        onAddressDraftChange(event.target.value);
                      }}
                    />
                    {addressDraft.length > 0 && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-game-url-clear"
                        aria-label={t('Clear')}
                        onClick={() => {
                          setSearchTouched(true);
                          onAddressDraftChange('');
                          urlInputRef.current?.focus();
                        }}
                      >
                        <RiCloseLine size={12} />
                      </Button>
                    )}
                  </form>

                  <div className="om-sa-game-switcher-scroll">
                    {showAddressSuggestions && (
                      <div className="om-sa-game-switcher-section" role="listbox" aria-label={t('Suggestions')}>
                        {normalizedDraft ? (
                          <Button
                            variant="plain"
                            type="button"
                            className="om-sa-suggest-row"
                            onClick={() => {
                              submittedFromSwitcherRef.current = true;
                              setSwitcherOpen(false);
                              onSubmitAddress(normalizedDraft);
                            }}
                          >
                            <RiGlobalLine size={14} />
                            <span className="om-sa-suggest-query">{normalizedDraft}</span>
                            <small>{t('Open URL')}</small>
                          </Button>
                        ) : (
                          <Button
                            variant="plain"
                            type="button"
                            className="om-sa-suggest-row"
                            onClick={() => {
                              submittedFromSwitcherRef.current = true;
                              setSwitcherOpen(false);
                              onSubmitAddress(trimmedDraft);
                            }}
                          >
                            <RiSearchLine size={14} />
                            <span className="om-sa-suggest-query">{trimmedDraft}</span>
                            <small>{t('Search the web')}</small>
                          </Button>
                        )}
                        {matchedResources.map(item => (
                          <Button
                            key={`game-suggest:${item.kind}:${item.id}`}
                            variant="plain"
                            type="button"
                            className="om-sa-suggest-row"
                            onClick={() => {
                              setSwitcherOpen(false);
                              onOpenResource(item);
                            }}
                          >
                            <RemixIcon name={resourceIcon(item)} size={14} />
                            <span className="om-sa-suggest-query">{item.title}</span>
                            <small>{item.subtitle || item.kind}</small>
                          </Button>
                        ))}
                      </div>
                    )}

                    {filteredOpenTabs.length > 0 && (
                      <div className="om-sa-game-switcher-section">
                        <div className="om-sa-game-tab-list" role="menu" aria-label={t('Viewer tabs')}>
                          {filteredOpenTabs.map(tab => {
                            const isCurrent = !showNewTab && activeArtifact?.id === tab.id;
                            const tabTitle = tab.kind === 'web' ? (webTabTitles[tab.id] || tab.title) : tab.title;
                            return (
                              <div
                                key={tab.id}
                                className="om-sa-game-tab-row"
                                data-active={isCurrent || undefined}
                              >
                                <Button
                                  variant="plain"
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isCurrent}
                                  className="om-sa-game-tab-select"
                                  onClick={() => {
                                    setSwitcherOpen(false);
                                    onSelectTab(tab.id);
                                  }}
                                >
                                  <RemixIcon name={tabIconFor(tab)} size={14} />
                                  <span className="om-sa-game-tab-text">
                                    <strong>{tabTitle}</strong>
                                    <small>{tabSubtitle(tab, t)}</small>
                                  </span>
                                  {isCurrent && <RiCheckLine size={14} className="om-sa-game-tab-check" />}
                                </Button>
                                <Button
                                  variant="plain"
                                  className="om-sa-game-tab-close"
                                  aria-label={t('Close tab')}
                                  onClick={() => {
                                    if (openTabs.length <= 1) {
                                      setSwitcherOpen(false);
                                      setSearchTouched(false);
                                    }
                                    onCloseTab(tab.id);
                                  }}
                                >
                                  <RiCloseLine size={12} />
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {!showNewTab && (
                    <div className="om-sa-game-switcher-footer">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-game-newtab-action"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onNewTab();
                        }}
                      >
                        <RiAddLine size={14} />
                        <span>{t('New tab')}</span>
                      </Button>
                    </div>
                  )}
                </div>
              </Popover>
            </div>

            {(annotateNode || (!compactToolbar && screenshotNode) || consoleNode) && (
              <div className="om-sa-tool-group">
                {annotateNode}
                {!compactToolbar && screenshotNode}
                {consoleNode}
              </div>
            )}
          </>
        ) : (
          <div className="om-sa-game-context-title">
            {activeArtifact && (
              <>
                <span className="om-sa-game-context-name">{activeArtifact.title}</span>
                <span className="om-sa-game-context-sep" aria-hidden="true">·</span>
              </>
            )}
            <span>{t(viewLabel)}</span>
          </div>
        )}
      </div>

      <div className="om-sa-game-studio-actions">
        {activeView === 'preview' ? gameBuildStatusNode : null}
        {activeView === 'preview' ? extraToolsNode : null}
        {remixNode}
        {shareNode}
        {runtimeErrorsNode}
        {publishNode}
        {browserMenuNode}

        {((activeView === 'preview' && (Boolean(gameBuildStatusNode) || Boolean(extraToolsNode))) || remixNode || shareNode || publishNode || browserMenuNode) && (
          <span className="om-sa-toolbar-divider" aria-hidden="true" />
        )}

        <div className="om-sa-viewer-win-actions">
          <Tooltip label={t(expanded ? 'Exit fullscreen' : 'Expand viewer')}>
            <Button size="xs"
              variant="ghost"
              className="motion-icon-button"
              aria-label={t(expanded ? 'Exit fullscreen' : 'Expand viewer')}
              onClick={onToggleExpand}
              icon={(expanded ? <RiFullscreenExitLine size={15} /> : <RiFullscreenLine size={15} />)}
            />
          </Tooltip>
          {!expanded && (
            <Tooltip label={t('Close viewer')}>
              <Button size="xs"
                variant="ghost"
                className="motion-icon-button om-sa-close-viewer"
                aria-label={t('Close viewer')}
                onClick={onClosePane}
                icon={<RiCloseLine size={16} />}
              />
            </Tooltip>
          )}
          <SessionActions viewer />
        </div>
      </div>

      {viewerProgressLoading && (
        <div className="om-sa-viewer-progress" role="progressbar" aria-label={t('Loading…')} />
      )}
    </header>
  );
}
export { NEW_VIEWER_TAB_ID };
