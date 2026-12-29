import { isEditableTemplate, type GalleryTemplate } from '../../../shared/catalog';
import { discoveryPurposes } from '../motion/templateDiscoveryTaxonomy';
import { motionCards, type MotionScene } from './motionStarterCards';

import type { Translate } from '../i18n/messages';
import searchTerms from './motionSearchTerms.json';

function motionPurposes(item: GalleryTemplate) {
  return new Set([...discoveryPurposes(item), ...(item.uses ?? [])].map(value => value.toLowerCase()));
}

export function motionDiscoveryGroups(items: GalleryTemplate[], t: Translate) {
  const indexed = items.map(item => ({ item, purposes: motionPurposes(item) }));
  return searchTerms.groups.map(({ id, en, aliases }) => ({
    id: 'motion-' + id,
    label: t(en, undefined, 'Motion discovery'),
    items: indexed.filter(({ purposes }) => aliases.some(alias => purposes.has(alias.toLowerCase()))).map(({ item }) => item),
  })).filter(group => group.items.length > 0);
}

function sceneMatch(item: GalleryTemplate, labels: string, scene: MotionScene) {
  if (scene === 'social') {
    // Video encoders can round the width by a pixel (e.g. 406 × 720).
    const portrait = item.width && item.height
      ? Math.abs(item.width * 16 - item.height * 9) <= 16
      : item.ratio === '9:16';
    return portrait ? 'direct' : null;
  }
  switch (scene) {
    case 'explain':
      return /产品演示|产品讲解|功能介绍|商品卖点|概念讲解|流程讲解|product demo|explainer|feature (overview|showcase)|selling points?/i.test(labels) ? 'direct' : null;
    case 'launch':
      if (/产品发布|新品发布|产品宣传|product launch|3d product|(?:3d|三维)产品/i.test(labels)) return 'direct';
      return /品牌宣传|brand promotion|brand & company films/i.test(labels) ? 'related' : null;
    case 'logo':
      return /标志|字标|图标动效|图标变形|品牌标识|logo|wordmark|brand mark|icon (animation|morph)/i.test(labels) ? 'direct' : null;
    case 'type':
      return /文字动效|排字动效|动态排版|打字效果|数据动效|文字主视觉|text animation|typography|kinetic type|typewriter|animated (text|data)/i.test(labels) ? 'direct' : null;
  }
}

export function motionSceneGroups(catalog: GalleryTemplate[], tabs: readonly { scene: MotionScene; label: string }[], t: Translate) {
  // Match titles and metadata, not incidental mentions in a video's script.
  const indexed = catalog.map(item => ({
    item,
    labels: [item.title, ...item.tags ?? [], ...item.styles ?? [], ...item.searchAliases ?? [], ...motionPurposes(item)].join(' '),
  }));
  const matched = new Set<string>();
  const scenes = tabs.map(({ scene, label }) => {
    const curated = new Set<string>(motionCards.filter(card => card.motionScene === scene).map(card => card.projectTemplate.id));
    const direct: GalleryTemplate[] = [];
    const related: GalleryTemplate[] = [];
    for (const { item, labels } of indexed) {
      const match = scene !== 'social' && curated.has(item.id) ? 'direct' : sceneMatch(item, labels, scene);
      if (!match) continue;
      (match === 'direct' ? direct : related).push(item);
      matched.add(item.id);
    }
    // Prefer editable projects within each tier, preserving catalog order for ties.
    const prioritize = (a: GalleryTemplate, b: GalleryTemplate) => Number(isEditableTemplate(b)) - Number(isEditableTemplate(a))
      || Number(curated.has(b.id)) - Number(curated.has(a.id));
    return { id: 'motion-' + scene, label, items: [...direct.sort(prioritize), ...related.sort(prioritize)] };
  });
  // Membership is independent across scenes. Only "Other" excludes every earlier match.
  return [...scenes, { id: 'motion-other', label: t('Other'), items: catalog.filter(item => !matched.has(item.id)) }];
}

export function motionSearchItem(item: GalleryTemplate) {
  const aliases = [...item.searchAliases ?? [], item.brand ?? ''];
  if (item.width && item.height) {
    if (item.height > item.width) aliases.push(...searchTerms.portrait);
    if (item.height < item.width) aliases.push(...searchTerms.landscape);
  }
  if (/立体|三维|3d/i.test([item.title, item.description, item.styleDescription, ...item.styles ?? []].join(' '))) {
    aliases.push(...searchTerms.threeDimensional);
  }
  return { ...item, searchAliases: aliases };
}
