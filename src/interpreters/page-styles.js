/**
 * Reads the page's own stylesheets into plain data: the color rules `state-rules` needs, and which
 * elements each class and attribute can recolor, and which rules differ between two readings. Never fetches: a cross-origin sheet that the browser
 * does not let scripts read only sets `opaque`.
 */

import { isOk, tryCatchResult } from '../foundation/result.js';
import { selectorReach } from '../domain/selector-reach.js';
import { STATE_PROPS, hasStateSelector, hostSelector, restingSelector, skipBlock, splitSelectorList, stateHead } from '../domain/state-rules.js';

// Properties whose value the page may give as one `var()` in a shorthand, leaving the longhand empty
const SHORTHANDS = Object.freeze({
  'background-color': ['background'],
  'border-top-color': ['border-color', 'border-top', 'border'],
  'border-right-color': ['border-color', 'border-right', 'border'],
  'border-bottom-color': ['border-color', 'border-bottom', 'border'],
  'border-left-color': ['border-color', 'border-left', 'border'],
  'outline-color': ['outline'],
});

const EDGE_PROPS = ['top', 'right', 'bottom', 'left'].flatMap((side) => [`border-${side}-width`, `border-${side}-style`]);
// Only visible borders and outlines are painted, so what makes them visible counts too
const COLOR_PROPS = new Set([...STATE_PROPS, 'background-image', 'box-shadow', ...EDGE_PROPS, 'outline-style', 'outline-width']);
// A custom property holding a length or time cannot be part of a color
const MEASURE_RE = /^\s*-?[\d.]+(?:px|r?em|[sdl]?v[hw]|m?s|deg|fr)\s*$/;

// Unreadable sheets may well contain this
const SYSTEM_DARK = '@media (prefers-color-scheme: dark)';

const RULE_TYPE = Object.freeze({ IMPORT: 3, MEDIA: 4, SUPPORTS: 12 });

function readDeclarations(style) {
  const declarations = {};
  const localVars = {};
  const colors = [];
  let setsColorVars = false;
  for (let i = 0; i < style.length; i++) {
    const prop = style[i];
    if (prop.startsWith('--')) {
      localVars[prop] = style.getPropertyValue(prop);
      if (MEASURE_RE.test(localVars[prop])) continue;
      setsColorVars = true;
      colors.push(`${prop}:${localVars[prop]}`);
    } else if (COLOR_PROPS.has(prop)) {
      if (!STATE_PROPS.includes(prop)) {
        colors.push(`${prop}:${style.getPropertyValue(prop)}`);
        continue;
      }
      const source = [prop, ...(SHORTHANDS[prop] || [])].find((name) => style.getPropertyValue(name));
      if (source) {
        declarations[prop] = {
          value: style.getPropertyValue(source),
          important: style.getPropertyPriority(source) === 'important',
        };
      }
      colors.push(`${prop}:${source ? `${style.getPropertyValue(source)}!${style.getPropertyPriority(source)}` : ''}`);
    }
  }
  return { declarations, localVars, setsColorVars, colors };
}

/** The at-rule prelude to repeat around a copied rule; null when the rule cannot be copied safely. */
function groupCondition(rule) {
  if (rule.type === RULE_TYPE.MEDIA) return `@media ${rule.media.mediaText}`;
  if (rule.type === RULE_TYPE.SUPPORTS) return `@supports ${rule.conditionText}`;
  if (typeof rule.containerQuery === 'string') return `@container ${rule.containerName} ${rule.containerQuery}`;
  // `@layer name { … }`; keyframes also have a name, but a non-zero type
  if (rule.type === 0 && typeof rule.name === 'string') return `@layer ${rule.name}`.trim();
  return null;
}

const cssRulesOf = (sheet) => {
  const list = tryCatchResult(() => sheet.cssRules, () => null);
  return isOk(list) ? list.value || null : null;
};

const pageSheets = (doc) =>
  [...Array.from(doc.styleSheets || []), ...Array.from(doc.adoptedStyleSheets || [])].filter((sheet) => {
    const owner = sheet.ownerNode;
    return !(owner && owner.getAttribute && owner.getAttribute('data-safari-boost-style') === '1');
  });

const mediaOf = (sheet) => (sheet.media && sheet.media.mediaText) || '';

/** Changes when sheets or top-level rules come, go or switch off, including by scripts that never touch the DOM. */
export function pageStylesVersion(doc) {
  return pageSheets(doc)
    .map((sheet) => `${sheet.disabled ? '-' : ''}${(cssRulesOf(sheet) || { length: 'x' }).length}${mediaOf(sheet)}`)
    .join();
}

/** Whether a reading already holds everything in `sheet`; imported and unreadable parts can arrive later. */
export function hasReadSheet(pageStyles, sheet) {
  const list = sheet && pageStyles.sheets.has(sheet) ? cssRulesOf(sheet) : null;
  return Boolean(list) && !Array.from(list).some((rule) => rule.type === RULE_TYPE.IMPORT);
}

/** One selector for all; `:is()` skips those this browser cannot parse instead of rejecting the whole list. */
export const isAnyOf = (selectors) => (selectors.length > 0 ? `:is(${selectors.join(', ')})` : '');

function nestSelector(selector, parent) {
  if (!parent) return selector;
  return selector.includes('&') ? selector.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${selector}`;
}

/**
 * The color rules that are new, gone or in a different order between two readings, as
 * `{ selector, isInherited }`. An entry is `null` for a sheet that scripts may not read.
 */
export function changedColorRules(before, after) {
  const onlyIn = (a, b) => Array.from(a.colorRules).filter(([key]) => !b.colorRules.has(key)).map(([, rule]) => rule);
  const was = Array.from(before.colorRules.keys()).filter((key) => after.colorRules.has(key));
  const is = Array.from(after.colorRules.keys()).filter((key) => before.colorRules.has(key));
  let start = 0;
  let end = is.length;
  while (start < end && was[start] === is[start]) start++;
  while (end > start && was[end - 1] === is[end - 1]) end--;
  const moved = is.slice(start, end).map((key) => after.colorRules.get(key));
  return [...onlyIn(before, after), ...onlyIn(after, before), ...moved];
}

/** Drops `:not(:hover)` and the like, which hold while nobody interacts. */
function withoutNegatedStates(selector) {
  let out = '';
  let i = 0;
  while (i < selector.length) {
    const end = selector.startsWith(':not(', i) ? skipBlock(selector, i + 4) : 0;
    if (end && hasStateSelector(selector.slice(i, end))) i = end;
    else out += selector[i++];
  }
  return out;
}

/** The elements a rule paints while nobody interacts with them; empty when it only styles a state. */
export const restingTargets = (selectorList) =>
  splitSelectorList(selectorList)
    .map(withoutNegatedStates)
    .filter((selector) => !hasStateSelector(selector))
    .map(restingSelector)
    // `.a > ::before` belongs to any child of `.a`
    .map((selector) => (/(^|[\s>+~])$/.test(selector) ? `${selector}*` : selector));

const HAS_CHECKED_RE = /:checked(?![\w-])/;
// Copied state rules carry plain colors only: no images, shadows, or borders that appear
const UNCOPIED_RE = /^(?:(?:background-image|box-shadow):(?!\s*(?:none|initial)?\s*$)|.*-(?:width|style):)/;

/** Each selector of a list that needs a state to match, as `{ selector, head }` (see `stateHead`). */
const stateTargets = (selectorList) =>
  splitSelectorList(selectorList)
    .filter((selector) => HAS_CHECKED_RE.test(selector) || hasStateSelector(withoutNegatedStates(selector)))
    .map(hostSelector)
    .filter(hasStateSelector)
    .map((selector) => ({ selector: /[\s>+~]$/.test(selector) ? `${selector} *` : selector, head: stateHead(selector) }));

export function readPageStyles(doc) {
  const rules = [];
  const colorRules = new Map();
  const rulesByMedia = new Map();
  const containerRules = [];
  const stateRules = [];
  const toggleRules = [];
  const reachByToken = new Map();
  const pseudoHosts = new Set();
  let opaque = false;

  // `setsVars`: descendants that match nothing themselves can still use the variables it sets
  function indexReach(selector, setsVars) {
    for (const { token, self, within, beside, above } of splitSelectorList(selector).flatMap(selectorReach)) {
      if (!reachByToken.has(token)) reachByToken.set(token, { self: false, setsVars: false, within: null, beside: null, above: null });
      const reach = reachByToken.get(token);
      reach.self = reach.self || self;
      reach.setsVars = reach.setsVars || setsVars;
      if (within) (reach.within ||= new Set()).add(within);
      if (beside) (reach.beside ||= new Set()).add(beside);
      if (above) (reach.above ||= new Map()).set(Object.values(above).join('\n'), above);
    }
  }

  // `.a > ::before` is generated by any child of `.a`
  function indexPseudoHosts(selector) {
    for (const part of splitSelectorList(selector)) {
      const hit = /^(.*?)::?(?:before|after)\b/.exec(part);
      if (hit) pseudoHosts.add(/(^|[\s>+~])$/.test(hit[1]) ? `${hit[1]}*` : hit[1]);
    }
  }

  function addColorRule(key, rule, conditions) {
    // A repeated rule can win over what came between, so each copy counts
    let copy = 0;
    while (colorRules.has(`${copy} ${key}`)) copy++;
    colorRules.set(`${copy} ${key}`, rule);
    for (const condition of conditions) {
      if (condition.startsWith('@container')) containerRules.push(rule);
      if (!condition.startsWith('@media') || /\bprint\b/.test(condition)) continue;
      const media = condition.slice('@media '.length);
      if (!rulesByMedia.has(media)) rulesByMedia.set(media, []);
      rulesByMedia.get(media).push(rule);
    }
  }

  function readRules(list, conditions, parent) {
    for (const rule of Array.from(list)) {
      // Declarations directly inside a nested `@media` have no selector of their own
      if (rule.style && (rule.selectorText !== undefined || parent)) {
        const selector = rule.selectorText === undefined ? parent : nestSelector(rule.selectorText, parent);
        const { declarations, localVars, colors, setsColorVars } = readDeclarations(rule.style);
        const content = rule.style.getPropertyValue('content');
        if (colors.length > 0) indexReach(selector, setsColorVars);
        if (content) indexPseudoHosts(selector);
        const copy = { selector, declarations, conditions, localVars };
        if (colors.length > 0 || content) {
          const canCopy = !content && !setsColorVars && !colors.some((color) => UNCOPIED_RE.test(color));
          const isInherited = setsColorVars || Boolean(declarations.color);
          addColorRule([...conditions, selector, ...colors, content].join('\n'), { selector, isInherited }, conditions);
          for (const target of stateTargets(selector)) {
            stateRules.push({ ...target, isInherited });
            if (HAS_CHECKED_RE.test(target.selector)) toggleRules.push({ selector: target.selector, copy: canCopy ? copy : null });
          }
        }
        if (Object.keys(declarations).length > 0) rules.push(copy);
        if (rule.cssRules && rule.cssRules.length > 0) readRules(rule.cssRules, conditions, selector);
      } else if (rule.type === RULE_TYPE.IMPORT) {
        const layer = typeof rule.layerName === 'string' ? [`@layer ${rule.layerName}`.trim()] : [];
        if (rule.styleSheet) readSheet(rule.styleSheet, [...conditions, ...layer]);
      } else if (rule.cssRules) {
        const condition = groupCondition(rule);
        if (condition) readRules(rule.cssRules, [...conditions, condition], parent);
      }
    }
  }

  function readSheet(sheet, conditions) {
    if (sheet.disabled) return;
    const list = cssRulesOf(sheet);
    const media = mediaOf(sheet);
    if (!list) {
      opaque = true;
      addColorRule(`unreadable\n${sheet.href}\n${media}`, null, [...conditions, `@media ${media || 'all'}`, SYSTEM_DARK]);
      return;
    }
    readRules(list, media ? [...conditions, `@media ${media}`] : conditions, '');
  }

  const sheets = new Set(pageSheets(doc));
  for (const sheet of sheets) readSheet(sheet, []);
  const pseudoHostSelector = isAnyOf(Array.from(pseudoHosts));
  return Object.freeze({ sheets, rules, colorRules, rulesByMedia, containerRules, stateRules, toggleRules, reachByToken, pseudoHostSelector, opaque, version: pageStylesVersion(doc) });
}
