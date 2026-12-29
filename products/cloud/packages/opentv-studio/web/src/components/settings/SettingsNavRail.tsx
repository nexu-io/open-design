import { useMemo, useRef, useState } from 'react';
import RiArchiveStackLine from 'open-design-ui/icons/archive-stack-line';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiBankCardLine from 'open-design-ui/icons/bank-card-line';
import { SettingsSearch } from './SettingsSearch';
import RiComputerLine from 'open-design-ui/icons/computer-line';
import RiEqualizerLine from 'open-design-ui/icons/equalizer-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import RiMicLine from 'open-design-ui/icons/mic-line';
import RiPaletteLine from 'open-design-ui/icons/palette-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiQuestionLine from 'open-design-ui/icons/question-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiShieldLine from 'open-design-ui/icons/shield-line';
import RiSlideshow3Line from 'open-design-ui/icons/slideshow-3-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { Button } from 'open-design-ui/button';
import { Menu } from 'open-design-ui/menu';
import { settingsNavFor } from '../../i18n/settings-nav';
import { useAppStore, type SettingsSection } from '../../store/useAppStore';

type NavGroupKey = 'personal' | 'modelsConnections' | 'preferences' | 'resources';

interface NavItemDef {
  id: SettingsSection;
  testId?: string;
  icon: typeof RiUserLine;
}

interface NavGroupDef {
  id: NavGroupKey;
  items: NavItemDef[];
}

const NAV_GROUPS: NavGroupDef[] = [
  {
    id: 'personal',
    items: [
      { id: 'account', icon: RiUserLine },
      { id: 'usage', icon: RiBankCardLine },
    ],
  },
  {
    id: 'modelsConnections',
    items: [
      { id: 'providers', testId: 'settings-nav-models', icon: RiArchiveStackLine },
      { id: 'local-h3', testId: 'settings-nav-local-h3', icon: RiSlideshow3Line },
      { id: 'openskydive', testId: 'settings-nav-openskydive', icon: RiMicLine },
      { id: 'defaults', testId: 'settings-nav-defaults', icon: RiStackLine },
      { id: 'local', testId: 'settings-nav-agents', icon: RiComputerLine },
      { id: 'mcp', testId: 'settings-nav-mcp', icon: RiPlugLine },
    ],
  },
  {
    id: 'preferences',
    items: [
      { id: 'general', icon: RiEqualizerLine },
      { id: 'appearance', icon: RiPaletteLine },
      { id: 'privacy', icon: RiShieldLine },
    ],
  },
  {
    id: 'resources',
    items: [
      { id: 'help', icon: RiQuestionLine },
      { id: 'about', icon: RiInformationLine },
    ],
  },
];

interface SettingsNavRailProps {
  windowsUpdates: boolean;
  section: SettingsSection;
  onSelectSection: (section: SettingsSection) => void;
  onClose: () => void;
}

export function SettingsNavRail({ windowsUpdates, section, onSelectSection, onClose }: SettingsNavRailProps) {
  const locale = useAppStore((s) => s.locale);
  const voiceEnabled = useAppStore(s => s.runtimeConfig.killSwitches?.openSkydive !== false);
  const t = useMemo(() => settingsNavFor(locale === 'zh-CN' ? 'zh-CN' : 'en-US', windowsUpdates),
    [locale, windowsUpdates]);
  const [navSearch, setNavSearch] = useState('');
  const navSearchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredGroups = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    const groups = voiceEnabled ? NAV_GROUPS : NAV_GROUPS.map(group => ({
      ...group, items: group.items.filter(item => item.id !== 'openskydive'),
    }));
    if (!q) return groups;
    return groups.map((g) => {
      const groupTitle = t.nav.groups[g.id].toLowerCase();
      if (groupTitle.includes(q)) return g;
      return {
        ...g,
        items: g.items.filter((item) => {
          const label = t.nav.items[item.id].toLowerCase();
          const keywords = t.nav.keywords[item.id].toLowerCase();
          return label.includes(q) || keywords.includes(q);
        }),
      };
    }).filter((g) => g.items.length > 0);
  }, [navSearch, t, voiceEnabled]);

  const clearNavSearch = () => {
    setNavSearch('');
    navSearchInputRef.current?.focus();
  };

  return (
    <aside className="otv-sc-nav" aria-label={t.nav.navigationAria}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        style={{ alignSelf: 'flex-start', flexShrink: 0 }}
        icon={<RiArrowLeftLine size={14} aria-hidden="true" />}
        data-testid="settings-go-back"
        aria-label={t.nav.goBack}
        onClick={onClose}
      >
        <span>{t.nav.goBack}</span>
      </Button>

      <SettingsSearch
        inputRef={navSearchInputRef}
        placeholder={t.searchPlaceholder}
        value={navSearch}
        onChange={setNavSearch}
        testId="settings-nav-search"
      />

      {filteredGroups.length > 0 ? (
        <Menu
          mode="vertical"
          variant="subtle"
          size="md"
          value={section}
          onValueChange={(value) => onSelectSection(value as SettingsSection)}
          aria-label={t.nav.sectionsAria}
        >
          {filteredGroups.map((group) => (
            <Menu.Group key={group.id} label={t.nav.groups[group.id]}>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <Menu.Item
                    key={item.id}
                    value={item.id}
                    icon={<Icon size={14} aria-hidden="true" />}
                    data-testid={item.testId ?? `settings-nav-${item.id}`}
                  >
                    {t.nav.items[item.id]}
                  </Menu.Item>
                );
              })}
            </Menu.Group>
          ))}
        </Menu>
      ) : (
        <div className="otv-sc-nav-empty" data-testid="settings-nav-empty">
          <RiSearchLine size={18} className="otv-sc-nav-empty-icon" aria-hidden="true" />
          <div className="otv-sc-nav-empty-status" role="status">
            <div className="otv-sc-nav-empty-title">{t.noMatchingSettings}</div>
            <div className="otv-sc-nav-empty-desc">{t.noMatchingSettingsHint}</div>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="settings-nav-empty-clear"
            onClick={clearNavSearch}
          >
            <span>{t.clearSearch}</span>
          </Button>
        </div>
      )}
    </aside>
  );
}
