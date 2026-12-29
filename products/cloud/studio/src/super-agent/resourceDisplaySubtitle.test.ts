import { expect, it } from 'vitest';
import { translate } from '../i18n/I18n';
import { resourceDisplaySubtitle } from './ResourcePickerDialog';

it('preserves Motion template brand names such as Linear in zh-CN instead of translating to 线性 (OPEND-8440)', () => {
  const label = resourceDisplaySubtitle(
    { id: 'tpl-linear', kind: 'motion-template', title: 'Launch Reel', subtitle: 'Linear' },
    (key, values) => translate('zh-CN', key, values),
  );
  expect(label).toBe('Linear');
});
