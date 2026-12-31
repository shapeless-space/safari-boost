/**
 * Pure compiler for interactive page states (`:hover`, `:focus`, `:active`, `:checked`).
 *
 * Elements are painted inline from their resting style, which would freeze these states. Painted
 * values therefore read `var(--sb-s-<prop>, <resting paint>)`, and this module mirrors the page's
 * own color rules as rules that set those variables. State rules set the remapped color; resting
 * rules that could outrank them reset the variable, so the page's own cascade picks the winner.
 */

import { isOk } from '../foundation/result.js';
import { contrastRatio, formatCss, parseCssColor, toOklch } from './color.js';
import { decideBackground, decideBorder, decideText } from './surface.js';

export const STATE_VAR_PREFIX = '--sb-s-';

/** Marks the subtree whose own page colors are being read; state colors stay off inside it. */
export const READING_ATTR = 'data-sb-reading';

export const STATE_PROPS = Object.freeze([
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'fill',
  'stroke',
]);

const STATE_RE = /\\.|:(?:hover|focus|focus-visible|focus-within|active|checked)(?![\w-])/g;
const INTERACTIVE_RE = /\b(?:btn|button|input|select|textarea)\b/i;
const IDENT_RE = /(?:[\w-]|\\.|[^\x00-\x7f])+/y;
// Beyond this the copied rules cost more than hover feedback is worth
const MAX_RULES = 4000;

const isState = (token) => token[0] === ':';

// Escapes are matched first, so the colon in a class like `.a\\:hover` is not taken for a state
export const hasStateSelector = (selector) => (selector.match(STATE_RE) || []).some(isState);

/** The selector of the element that a pseudo-element belongs to. */
export const hostSelector = (selector) =>
  selector.replace(/(^|[^\\])::?(?:before|after|first-line|first-letter|placeholder|marker)(?![\w-]).*$/, '$1').trim();

/** The selector without its states and pseudo-element: what it matches when nobody interacts. */
export const restingSelector = (selector) =>
  hostSelector(withoutNegatedStates(selector).replace(STATE_RE, (token) => (isState(token) ? '' : token)));

/** Drops `:not(:hover)` and the like, which hold while nobody interacts. */
export function withoutNegatedStates(selector) {
  let out = '';
  let i = 0;
  while (i < selector.length) {
    const end = selector.startsWith(':not(', i) ? skipBlock(selector, i + 4) : 0;
    if (end && hasStateSelector(selector.slice(i, end))) i = end;
    else out += selector[i++];
  }
  return out;
}

/** Properties that painted elements must let state rules override. */
export function statePropsOf(rules) {
  const props = new Set();
  for (const { selector, declarations } of rules) {
    if (!hasStateSelector(selector)) continue;
    for (const prop of Object.keys(declarations)) props.add(prop);
    if (declarations['background-color']) props.add('color');
  }
  return props;
}

/** Index just past the bracket that closes the one at `open`, skipping strings and escapes. */
export function skipBlock(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (ch === '"' || ch === "'") {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++;
    } else if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && --depth === 0) return i + 1;
  }
  return text.length;
}

/**
 * The start of a selector up to the element that must be in a state, as `.row:hover` in
 * `.row:hover .cell`, or that element's own selector when it is inside `:is()`. Null when the
 * selector can match without any such element, or when the state is inside `:not()` or `:has()`.
 */
export function stateHead(selector) {
  let isFound = false;
  let i = 0;
  while (i < selector.length) {
    const ch = selector[i];
    if (isFound && /[\s>+~]/.test(ch)) return selector.slice(0, i);
    if (ch === '\\') i += 2;
    else if (ch === '(' || ch === '[') {
      const end = skipBlock(selector, i);
      if (!isFound && /:(?:is|where)$/.test(selector.slice(0, i))) {
        const heads = splitSelectorList(selector.slice(i + 1, end - 1)).map(stateHead);
        if (heads.length > 0 && heads.every(Boolean)) return `:is(${heads.join(', ')})`;
      }
      i = end;
    } else {
      isFound = isFound || (ch === ':' && selector.slice(i).search(STATE_RE) === 0);
      i++;
    }
  }
  return isFound ? selector : null;
}

export function splitSelectorList(selectorList) {
  const parts = [];
  let start = 0;
  let i = 0;
  while (i < selectorList.length) {
    const ch = selectorList[i];
    if (ch === '\\') i += 2;
    else if (ch === '(' || ch === '[') i = skipBlock(selectorList, i);
    else if (ch === ',') {
      parts.push(selectorList.slice(start, i).trim());
      start = ++i;
    } else i++;
  }
  parts.push(selectorList.slice(start).trim());
  return parts.filter(Boolean);
}

/** CSS specificity packed into one comparable number (ids, then classes, then types). */
export function selectorSpecificity(selector) {
  const ID = 1e6;
  const CLASS = 1e3;
  let total = 0;
  let i = 0;
  const ident = () => {
    IDENT_RE.lastIndex = i;
    const hit = IDENT_RE.exec(selector);
    if (hit) i = IDENT_RE.lastIndex;
    return hit ? hit[0].toLowerCase() : '';
  };
  const args = () => {
    if (selector[i] !== '(') return null;
    const end = skipBlock(selector, i);
    const inner = selector.slice(i + 1, end - 1);
    i = end;
    return inner;
  };
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '[') {
      total += CLASS;
      i = skipBlock(selector, i);
    } else if (ch === '#' || ch === '.') {
      i++;
      ident();
      total += ch === '#' ? ID : CLASS;
    } else if (ch === ':') {
      const isElement = selector[i + 1] === ':';
      i += isElement ? 2 : 1;
      const name = ident();
      const inner = args();
      if (isElement || ['before', 'after', 'first-line', 'first-letter'].includes(name)) total += 1;
      else if (inner !== null && ['is', 'not', 'has'].includes(name)) {
        total += Math.max(0, ...splitSelectorList(inner).map(selectorSpecificity));
      } else if (name !== 'where') total += CLASS;
    } else if (ident()) total += 1;
    else i++;
  }
  return total;
}

/** Substitutes `var()` references; returns null when one cannot be resolved. */
export function expandVars(value, lookup) {
  let out = value;
  for (let pass = 0; pass < 12; pass++) {
    const at = out.indexOf('var(');
    if (at < 0) return out.trim();
    const end = skipBlock(out, at + 3);
    const inner = out.slice(at + 4, end - 1);
    const comma = inner.indexOf(',');
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const found = lookup(name).trim() || (comma < 0 ? '' : inner.slice(comma + 1).trim());
    if (!found) return null;
    out = out.slice(0, at) + found + out.slice(end);
  }
  return null;
}

/** Adds the "not being read" condition without changing specificity; pseudo-elements must stay last. */
function outsideReading(selector) {
  const element = /(^|[^\\])(?=:(?::|before\b|after\b|first-line\b|first-letter\b))/.exec(selector);
  const end = element ? element.index + element[1].length : selector.length;
  return `${selector.slice(0, end)}:where(:not([${READING_ATTR}], [${READING_ATTR}] *))${selector.slice(end)}`;
}

const cssOf = (decision) => (decision._tag === 'RemapSolid' ? decision.css : null);

function remapStateColors(rule, stateParts, theme, lookup, sample) {
  const resolved = {};
  for (const [prop, { value }] of Object.entries(rule.declarations)) {
    const expanded = expandVars(value, (name) => rule.localVars[name] || lookup(name));
    const parsed = expanded === null ? null : parseCssColor(expanded);
    if (parsed && isOk(parsed)) resolved[prop] = parsed.value;
  }
  if (Object.keys(resolved).length === 0) return {};
  const resting = sample(restingSelector(stateParts[0]));
  const isInteractive = resting ? resting.isInteractive : INTERACTIVE_RE.test(stateParts.join());
  const bgDecision = resolved['background-color'] && decideBackground(resolved['background-color'], theme, { isInteractive });
  const ownBg = bgDecision && (bgDecision._tag === 'RemapSolid' ? bgDecision.color : bgDecision._tag === 'Preserve' && resolved['background-color']);
  const backdrop = ownBg && ownBg.a > 0.5 ? ownBg : (resting && resting.backdrop) || theme.colors.bg1;

  const css = {};
  for (const [prop, color] of Object.entries(resolved)) {
    let mapped;
    if (prop === 'background-color') mapped = cssOf(bgDecision);
    else if (prop.startsWith('border-') || prop === 'outline-color') mapped = cssOf(decideBorder(color, backdrop, theme));
    // Without a known backdrop, light ink on a light theme belongs to a dark element we cannot see
    else if (!ownBg && !resting && !theme.isDark && toOklch(color).L > 0.85) mapped = null;
    else mapped = cssOf(decideText(color, backdrop, theme));
    css[prop] = mapped === null ? formatCss(color) : mapped;
  }
  // Only the background changes: keep the resting ink unless the new background would swallow it
  const onElement = !stateParts.some((part) => part.includes('::'));
  if (onElement && backdrop === ownBg && !resolved.color && resting && resting.ink && contrastRatio(resting.ink, ownBg) < 4.5) {
    const ink = cssOf(decideText(resting.color, ownBg, theme));
    if (ink) css.color = ink;
  }
  return css;
}

/**
 * @param rules page rules in cascade order: `{ selector, declarations: { prop: { value, important } }, conditions, localVars }`
 * @param lookup resolves a custom property on the document root, or returns ''
 * @param sample describes one element matching a resting selector as
 *   `{ isInteractive, backdrop, color, ink }`, or returns null
 * @returns the stylesheet, the properties that have at least one state rule, and the state rules
 *   whose colors were all `copied` into it; others have colors that depend on the element
 */
export function compileStateRules(rules, theme, lookup, sample = () => null) {
  const weakest = new Map();
  const copied = new Set();
  const prepared = rules.map((rule) => {
    const parts = splitSelectorList(rule.selector);
    const stateParts = parts.filter(hasStateSelector);
    const colors = stateParts.length > 0 ? remapStateColors(rule, stateParts, theme, lookup, sample) : {};
    if (stateParts.length > 0 && Object.keys(rule.declarations).every((prop) => colors[prop])) copied.add(rule);
    for (const prop of Object.keys(colors)) {
      const spec = Math.min(...stateParts.map(selectorSpecificity));
      weakest.set(prop, Math.min(spec, weakest.get(prop) ?? Infinity));
    }
    return { rule, stateParts, restingParts: parts.filter((part) => !hasStateSelector(part)), colors };
  });

  const out = [];
  const emit = (rule, selectors, body) => {
    if (selectors.length === 0 || body.length === 0) return;
    const open = rule.conditions.map((condition) => `${condition} { `).join('');
    out.push(`${open}${selectors.join(', ')} { ${body.join(' ')} }${' }'.repeat(rule.conditions.length)}`);
  };

  for (const { rule, stateParts, restingParts, colors } of prepared) {
    const bang = (prop) => ((rule.declarations[prop] || rule.declarations['background-color']).important ? ' !important' : '');
    emit(
      rule,
      stateParts.map(outsideReading),
      Object.entries(colors).flatMap(([prop, css]) => [
        `${STATE_VAR_PREFIX}${prop}: ${css}${bang(prop)};`,
        `${prop}: ${css}${bang(prop)};`,
      ])
    );

    const layered = rule.conditions.some((condition) => condition.startsWith('@layer'));
    const contested = Object.keys(rule.declarations).filter((prop) => weakest.has(prop));
    for (const prop of contested) {
      const rivals = restingParts.filter(
        (part) => layered || rule.declarations[prop].important || selectorSpecificity(part) >= weakest.get(prop)
      );
      emit(rule, rivals, [`${STATE_VAR_PREFIX}${prop}: initial${bang(prop)};`]);
    }
  }

  return weakest.size === 0 || out.length > MAX_RULES
    ? { css: '', props: new Set(), copied: new Set() }
    : { css: out.join('\n'), props: new Set(weakest.keys()), copied };
}
