import { languageNames, locales, systemLanguageLabel, type LanguagePreference } from '../../i18n/locale';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { SelectDropdown } from './SelectDropdown';

const languages = locales.map(value => ({ value, label: languageNames[value] }));

export function LanguageSelect({ compact = false }: { compact?: boolean }) {
  const standalone = useAppStore(s => s.standalone);
  const choice = useAppStore(s => s.languagePreference);
  const locale = useAppStore(s => s.locale);
  const setLocale = useAppStore(s => s.setLocale);
  const t = useI18n();
  return (
    <SelectDropdown
      size="sm"
      placement="bottom-end"
      variant={compact ? 'ghost' : 'secondary'}
      style={compact ? undefined : { minWidth: 170 }}
      ariaLabel={t.app.language}
      testId={compact ? 'locale-toggle-btn' : 'settings-language-select'}
      value={choice}
      onValueChange={value => setLocale(value as LanguagePreference)}
      options={standalone ? [{ value: 'system', label: systemLanguageLabel[locale] }, ...languages] : languages}
    />
  );
}
