import { expect, it } from 'vitest';
import type { GalleryTemplate } from '../../../shared/catalog';
import { prepareTemplateSearchIndex, rankTemplateSearch } from '../motion/templateSearch';
import { motionDiscoveryGroups, motionSceneGroups, motionSearchItem } from './motionDiscovery';
import { translate, type Translate } from '../i18n/messages';
import { NON_ENGLISH_LOCALES } from '../i18n/manifest';
import terms from './motionSearchTerms.json';
import { motionCards } from './motionStarterCards';
import { getMotionSceneTabs, getStudioPromptStarters } from './studioPromptStarters';

const zh: Translate = (key, values, context) => translate('zh-CN', key, values, context);
const en: Translate = key => key;

it.each(NON_ENGLISH_LOCALES)('localizes every Motion starter and discovery group in %s', locale => {
  const t: Translate = (key, values, context) => translate(locale, key, values, context);
  const originals = getStudioPromptStarters('motion', 'en');
  const cards = getStudioPromptStarters('motion', locale, t);
  expect(cards).toHaveLength(20);
  cards.forEach((card, index) => {
    for (const field of ['label', 'hint', 'prompt'] as const) {
      expect(card[field].trim()).toBeTruthy();
      expect(card[field]).not.toBe(originals[index][field]);
    }
  });
  const items = terms.groups.map(group => item(group.id, group.aliases));
  const groups = motionDiscoveryGroups(items, t);
  expect(groups).toHaveLength(terms.groups.length);
  groups.forEach((group, i) => expect(group.label).not.toBe(terms.groups[i].en));
  expect(motionSceneGroups([], [], t)[0].label).not.toBe('Other');
});

function item(id: string, uses: string[]): GalleryTemplate {
  return { id, title: id, subtitle: '', description: '', author: '', tags: [], collection: 'example', kind: 'prism', uses };
}

it('merges low-volume purposes without duplicate cards or empty tabs', () => {
  const groups = motionDiscoveryGroups([
    item('a', ['商品卖点', '推广广告']), item('b', ['Fundraising']), item('c', ['Feature Overview']),
  ], zh);
  expect(groups.map(group => [group.label, group.items.length])).toEqual([
    ['商业介绍', 1], ['功能介绍', 1], ['推广广告', 1],
  ]);
  expect(motionDiscoveryGroups([], zh)).toEqual([]);
});

it('uses the composer scene order and keeps multi-scene templates out of Other', () => {
  const curated = motionCards.find(card => card.motionScene === 'launch')!.projectTemplate!.id;
  const catalog = [
    item('brand', ['品牌宣传']),
    { ...item('reference', ['Product launch']), hasHtmlProject: false },
    { ...item('release', ['产品发布']), styles: ['Text animation'], ratio: '9:16' },
    item(curated, ['产品演示']),
    item('ingredient', ['商品卖点']),
    item('logo mockup', []),
    { ...item('unrelated', []), description: 'Fade to a logo.' },
  ];
  const tabs = getMotionSceneTabs('en');
  const groups = motionSceneGroups(catalog, tabs, en);
  expect(groups.map(g => g.label)).toEqual([...tabs.map(tab => tab.label), 'Other']);
  const ids = (scene: string) => groups.find(g => g.id === 'motion-' + scene)!.items.map(t => t.id);
  expect(ids('launch')).toEqual([curated, 'release', 'reference', 'brand']);
  expect(ids('explain')).toEqual([curated, 'ingredient']);
  expect(ids('type')).toEqual(['release']);
  expect(ids('social')).toEqual(['release']);
  expect(ids('logo')).toEqual(['logo mockup']);
  expect(ids('other')).toEqual(['unrelated']);
  expect(catalog[0].id).toBe('brand');
});

it('keeps the social category at 9:16 even when the editable project has a different shape', () => {
  const groups = motionSceneGroups([
    { ...item('rounded', []), width: 406, height: 720, hasHtmlProject: false },
    { ...item('portrait', []), width: 1080, height: 1920 },
    { ...item('ratio', []), ratio: '9:16' },
    { ...item('starter-dive', []), width: 1080, height: 1350, ratio: '9:16' },
    { ...item('wide', ['活动推广']), width: 1920, height: 1080 },
    item('unknown', ['活动推广']),
  ], getMotionSceneTabs('en'), en);
  expect(groups.find(g => g.id === 'motion-social')!.items.map(t => t.id)).toEqual(['portrait', 'ratio', 'rounded']);
});

it('indexes brand, orientation and style for Motion search', () => {
  const index = prepareTemplateSearchIndex([
    motionSearchItem({ ...item('a', []), width: 720, height: 1280, brand: 'Apple', styleDescription: '立体数据' }),
    motionSearchItem({ ...item('b', []), width: 1280, height: 720 }),
  ], key => key);
  for (const query of ['Apple', '竖屏', '3D', '数据']) {
    expect(rankTemplateSearch(index, query).map(result => result.item.id)).toEqual(['a']);
  }
  expect(rankTemplateSearch(index, 'zzzzzzz')).toEqual([]);
});
