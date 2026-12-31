import type { DefaultTreeAdapterTypes } from 'parse5';
import postcss, { type ChildNode, type Declaration } from 'postcss';

type Element = DefaultTreeAdapterTypes.Element;

function parseCss(css: string, inline = false) {
  try {
    return postcss.parse(css);
  } catch (error) {
    // Retry the complete prefix once if the final rule was truncated.
    if (inline || !(error instanceof postcss.CssSyntaxError) || !error.input) return;
    const end = css.lastIndexOf('}', error.input.offset - 1);
    if (end < 0) return;
    try {
      return postcss.parse(css.slice(0, end + 1));
    } catch {
      return;
    }
  }
}

// An unrecognized value must not undo an earlier hiding declaration.
const visibleValues = new Map([
  ['display', /^(?:contents|block|inline|inline-block|(?:inline-|(?:block|inline)\s+)?(?:flex|grid|table|flow-root|flow)|list-item|table-(?:row|cell|caption))$/],
  ['visibility', /^visible$/],
  ['content-visibility', /^(?:visible|auto)$/],
  ['opacity', /^\+?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?%?$/],
  ['font-size', /^(?:(?:xx?-)?small|medium|(?:x{1,3}-)?large|smaller|larger|\+?(?:\d+(?:\.\d+)?|\.\d+)(?:%|px|pt|r?em|ch|ex|vw|vh|vmin|vmax))$/],
]);

function visibility(decl: Declaration) {
  const property = decl.prop.toLowerCase();
  const visible = visibleValues.get(property);
  if (!visible) return;
  const value = decl.value.trim().toLowerCase();
  const hidden = value.includes('(')
    || /^(?:display:none|visibility:(?:hidden|collapse)|content-visibility:hidden)$/.test(property + ':' + value)
    || ((property === 'opacity' || property === 'font-size') && /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?(?:%|[a-z]+)?$/.test(value))
    || (property === 'opacity' && /^-\.?\d/.test(value));
  if (!hidden && !visible.test(value) && !/^(?:initial|unset|inherit)$/.test(value)) return;
  return { property, hidden, important: Boolean(decl.important) };
}

type Effect = NonNullable<ReturnType<typeof visibility>>;

function apply(winners: Map<string, Effect>, effect: Effect) {
  if (effect.important || !winners.get(effect.property)?.important) winners.set(effect.property, effect);
}

function declarations(nodes: ChildNode[]) {
  const winners = new Map<string, Effect>();
  for (const node of nodes) {
    const effect = node.type === 'decl' && visibility(node);
    if (effect) apply(winners, effect);
  }
  return [...winners.values()];
}

type Target = { tag: string; attrs: Map<string, string>; classes: Set<string>; cost: number };
type Compound = { child: boolean; tests: ((target: Target) => boolean)[] };

function attributeTest(match: RegExpExecArray) {
  const [, attr, operator, quoted, single, bare, flag] = match;
  const name = attr.toLowerCase();
  const insensitive = flag?.toLowerCase() === 'i';
  const value = quoted ?? single ?? bare;
  const expected = insensitive ? value.toLowerCase() : value;
  return (target: Target) => {
    const raw = target.attrs.get(name);
    if (raw === undefined) return false;
    if (!operator) return true;
    const actual = insensitive ? raw.toLowerCase() : raw;
    switch (operator) {
      case '=': return actual === expected;
      case '|=': return actual === expected || actual.startsWith(expected + '-');
      case '~=': return !!expected && actual.split(/\s+/).includes(expected);
      case '^=': return !!expected && actual.startsWith(expected);
      case '$=': return !!expected && actual.endsWith(expected);
      case '*=': return !!expected && actual.includes(expected);
      default: return false;
    }
  };
}

// Keep static constraints on dynamic states. Other unsupported syntax makes the
// whole selector uncertain, so it can never override a known hiding rule.
function parseSelector(selector: string) {
  const specificity = [0, 0, 0];
  const parts: Compound[] = [{ child: false, tests: [] }];
  let uncertain = false;
  const token = /\s*>\s*|\s+|[.#]?[\w-]+|:[\w-]+(?:\([^()]*\))?|\[/y;
  const attribute = /\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"\\]*)"|'([^'\\]*)'|([\w-]+))\s*(?:([is])\s*)?)?\]/iy;
  while (token.lastIndex < selector.length) {
    const value = token.exec(selector)?.[0];
    if (!value) return;
    const { tests } = parts.at(-1)!;
    if (/^[\s>]/.test(value)) {
      if (!tests.length || parts.length >= 32) return;
      parts.push({ child: value.includes('>'), tests: [] });
    } else if (value === '[') {
      attribute.lastIndex = token.lastIndex;
      const match = attribute.exec(selector);
      if (!match) return;
      token.lastIndex = attribute.lastIndex;
      tests.push(attributeTest(match));
      specificity[1]++;
    } else if (value.startsWith('.')) {
      const name = value.slice(1);
      tests.push(target => target.classes.has(name));
      specificity[1]++;
    } else if (value.startsWith('#')) {
      const id = value.slice(1);
      tests.push(target => target.attrs.get('id') === id);
      specificity[0]++;
    } else if (value.startsWith(':')) {
      uncertain = true;
    } else {
      const tag = value.toLowerCase();
      tests.push(target => target.tag === tag);
      specificity[2]++;
    }
  }
  if (!parts.at(-1)!.tests.length) return;
  return { parts, specificity, uncertain };
}

type Rule = NonNullable<ReturnType<typeof parseSelector>> & { effects: Effect[] };

function styleRules(style: Element, rules: Rule[], excludeUncertain: boolean) {
  const media = style.attrs.find(attr => attr.name === 'media')?.value.trim().toLowerCase();
  const css = style.childNodes.map(child => 'value' in child ? child.value : '').join('');
  const hasMedia = Boolean(media && media !== 'all');
  const pending = (parseCss(css)?.nodes ?? []).map(node => ({ node, conditional: hasMedia })).reverse();
  while (pending.length) {
    const { node, conditional } = pending.pop()!;
    if (node.type !== 'rule' && node.type !== 'atrule') continue;
    const nested = conditional || node.type !== 'atrule' || node.name.toLowerCase() !== 'media' || !/^all$/i.test(node.params);
    if (node.nodes) {
      for (let i = node.nodes.length - 1; i >= 0; --i) pending.push({ node: node.nodes[i]!, conditional: nested });
    }
    if (node.type !== 'rule') continue;
    const effects = declarations(node.nodes);
    if (!effects.length) continue;
    const mayHide = effects.some(effect => effect.hidden);
    for (const selector of node.selectors) {
      const parsed = parseSelector(selector);
      const uncertain = conditional || !parsed || parsed.uncertain;
      if (uncertain && (!excludeUncertain || !mayHide)) continue;
      rules.push({ parts: parsed?.parts ?? [], specificity: parsed?.specificity ?? [0, 0, 0], effects, uncertain });
    }
  }
}

export function hiddenByStyle(root: DefaultTreeAdapterTypes.Document, excludeUncertain: boolean) {
  const rules: Rule[] = [];
  const pending = root.childNodes.slice().reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (!('tagName' in node)) continue;
    if (node.tagName === 'style') {
      styleRules(node, rules, excludeUncertain);
      continue;
    }
    for (let i = node.childNodes.length - 1; i >= 0; --i) pending.push(node.childNodes[i]!);
  }
  // Stable sorting preserves source order among equally specific selectors.
  rules.sort(({ specificity: a }, { specificity: b }) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

  // One budget per document, including ancestor searches and compound tests.
  let remaining = 100_000;
  const targets = new WeakMap<Element, Target>();
  function matches(element: Element, parts: Compound[], index = parts.length - 1): boolean {
    if (index < 0) return true;
    const { tests, child } = parts[index]!;
    let target = targets.get(element);
    if (!target) {
      const attrs = new Map(element.attrs.map(attr => [attr.name, attr.value]));
      // Attribute comparisons can scan the entire value.
      const cost = 1 + element.attrs.reduce((sum, attr) => sum + Math.floor(attr.value.length / 256), 0);
      target = { tag: element.tagName, attrs, classes: new Set(attrs.get('class')?.split(/\s+/)), cost };
      targets.set(element, target);
    }
    remaining -= tests.length * target.cost;
    if (remaining < 0 || !tests.every(test => test(target))) return false;
    if (!index) return true;
    let parent = element.parentNode;
    while (parent && 'tagName' in parent) {
      if (matches(parent, parts, index - 1)) return true;
      if (child || remaining < 0) break;
      parent = parent.parentNode;
    }
    return false;
  }

  return (element: Element) => {
    const winners = new Map<string, Effect>();
    for (const rule of rules) {
      const matched = matches(element, rule.parts);
      if (remaining < 0) {
        if (excludeUncertain) return true;
        break;
      }
      if (!matched) continue;
      if (rule.uncertain) return true;
      for (const effect of rule.effects) apply(winners, effect);
    }
    const inline = element.attrs.find(attr => attr.name === 'style');
    if (inline) {
      const parsed = parseCss(inline.value, true);
      if (!parsed && excludeUncertain) return true;
      for (const effect of declarations(parsed?.nodes ?? [])) apply(winners, effect);
    }
    return [...winners.values()].some(effect => effect.hidden);
  };
}
