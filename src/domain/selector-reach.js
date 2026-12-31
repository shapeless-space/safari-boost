/**
 * Pure analysis of which elements can match a selector differently once a class or attribute
 * changes, so that a change repaints those elements instead of everything below the changed one.
 */

import { restingSelector, skipBlock, splitSelectorList } from './state-rules.js';

const TOKEN_RE =
  /\.((?:[\w-]|\\.|[^\x00-\x7f])+)|\[\s*([\w-]+)|:(disabled|enabled|read-only|read-write|required|optional)(?![\w-])/g;

// Pseudo-classes that follow an attribute
const ATTRIBUTE_OF = Object.freeze({
  disabled: 'disabled',
  enabled: 'disabled',
  'read-only': 'readonly',
  'read-write': 'readonly',
  required: 'required',
  optional: 'required',
});

export const classToken = (name) => `.${name}`;
export const attributeToken = (name) => `[${name}`;

const tokensIn = (text) =>
  Array.from(text.matchAll(TOKEN_RE), ([, className, attribute, pseudo]) =>
    className ? classToken(className.replace(/\\(.)/g, '$1')) : attributeToken(attribute || ATTRIBUTE_OF[pseudo])
  );

/** Splits `a.b > c` into `[{ combinator: '', text: 'a.b' }, { combinator: '>', text: 'c' }]`. */
function splitCompounds(selector) {
  const compounds = [{ combinator: '', text: '' }];
  let i = 0;
  while (i < selector.length) {
    const gap = /^\s*([\s>+~])\s*/.exec(selector.slice(i, i + 16));
    if (gap) {
      compounds.push({ combinator: gap[1].trim() || ' ', text: '' });
      i += gap[0].length;
      continue;
    }
    const ch = selector[i];
    const end = ch === '\\' ? i + 2 : ch === '(' || ch === '[' ? skipBlock(selector, i) : i + 1;
    compounds[compounds.length - 1].text += selector.slice(i, end);
    i = end;
  }
  return compounds.map(({ combinator, text }) => ({ combinator, text: text || '*' }));
}

/** Separates `.x:not(.y)` into the plain part `.x` and the arguments `['.y']`. */
function splitArguments(compound) {
  const args = [];
  let plain = '';
  let i = 0;
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === '(') {
      const end = skipBlock(compound, i);
      args.push(compound.slice(i + 1, end - 1));
      plain = plain.replace(/::?[\w-]+$/, '');
      i = end;
    } else {
      const end = ch === '\\' ? i + 2 : ch === '[' ? skipBlock(compound, i) : i + 1;
      plain += compound.slice(i, end);
      i = end;
    }
  }
  return { plain: plain || '*', args };
}

/**
 * Takes every `:has()` out of a compound, also out of `:not(:has(.x))`. `outside` is the compound
 * without them, and `holder` matches every element that could have them, so it leaves out a `:not()`
 * that contained one. `inside` holds their arguments as `{ arg, holder }`, where `holder` is only set
 * when the element with the `:has()` is around the compound: `.card` in `:is(.card:has(.x) .item)`.
 */
function takeHas(compound) {
  const inside = [];
  let outside = '';
  let holder = '';
  let i = 0;
  while (i < compound.length) {
    const [name] = /^:(?:has|not|is|where)(?=\()/.exec(compound.slice(i, i + 7)) || [];
    const end = name ? skipBlock(compound, i + name.length) : 0;
    const arg = name ? compound.slice(i + name.length + 1, end - 1) : '';
    if (name === ':has') inside.push(...splitSelectorList(arg).map((part) => ({ arg: part, holder: null })));
    else if (name && arg.includes(':has(')) {
      const nested = splitSelectorList(arg).map(takeHasFromCompounds);
      const rest = nested.map((part) => part.outside).filter((part) => part !== '*');
      inside.push(...nested.flatMap((part) => part.inside));
      if (rest.length > 0) outside += `${name}(${rest.join(', ')})`;
      if (name !== ':not') holder += `${name}(${nested.map((part) => part.holder).join(', ')})`;
    } else {
      const text = compound.slice(i, name ? end : compound[i] === '\\' ? i + 2 : i + 1);
      outside += text;
      holder += text;
      i += text.length;
      continue;
    }
    i = end;
  }
  return { outside, inside, holder: holder || '*' };
}

function takeHasFromCompounds(selector) {
  const compounds = splitCompounds(selector);
  const parts = compounds.map(({ text }) => takeHas(text));
  const last = parts[parts.length - 1];
  const join = (texts) => joinCompounds(compounds.map(({ combinator }, i) => ({ combinator, text: texts[i] || '*' })));
  return {
    outside: join(parts.map((part) => part.outside)),
    holder: join(parts.map((part) => (part === last ? part.holder : part.outside))),
    inside: parts.flatMap((part) => part.inside.map(({ arg, holder }) => ({ arg, holder: holder || (part === last ? null : part.holder) }))),
  };
}

/** How a `:has()` argument looks sideways: at the next sibling, at any later one, or not at all. */
const siblingsOf = (arg) => {
  const [, first, rest] = /^\s*([+~]?)([^]*)$/.exec(arg);
  return first === '+' && /[+~]/.test(rest) ? '~' : first || null;
};

const joinCompounds = (compounds) =>
  compounds.map(({ combinator, text }, i) => (i === 0 ? text : combinator === ' ' ? ` ${text}` : ` ${combinator} ${text}`)).join('');

/**
 * For each class and attribute in one selector (not a list): `self` when the changed element can be
 * the match, `within` selects matches below it, `beside` selects matches among and below its siblings,
 * and `above` describes matches of `:has()`, which are found from a holder around the changed element:
 * `{ holder, sibling, within, beside }`, where `sibling` also allows the holder right before it (`+`)
 * or any before it (`~`), and
 * `within` or `beside` select the matches from the holder when it is not the match itself.
 */
export function selectorReach(selector) {
  const compounds = splitCompounds(restingSelector(selector));
  return compounds.flatMap(({ text }, i) => {
    const { outside, inside, holder } = takeHas(text);
    const { plain, args } = splitArguments(outside);
    const rest = compounds.slice(i + 1);
    const target = rest.length > 0 ? joinCompounds(rest) : null;
    const isBeside = target !== null && '+~'.includes(rest[0].combinator);
    const within = isBeside ? null : target;
    const beside = isBeside ? target : null;
    const holders = inside.flatMap(({ arg, holder: around }) => {
      const sibling = siblingsOf(arg);
      const above = around
        ? { holder: around, sibling, within: joinCompounds([{ combinator: '', text: outside }, ...rest]), beside: null }
        : { holder, sibling, within, beside };
      return tokensIn(arg).map((token) => ({ token, self: false, within: null, beside: null, above }));
    });
    if (target !== null) {
      const around = [plain, ...args].flatMap(tokensIn).map((token) => ({ token, self: false, within, beside }));
      return [...around, ...holders];
    }
    const direct = tokensIn(plain).map((token) => ({ token, self: true, within: null, beside: null }));
    // `.x:is(.dark *)`: the changed element can be an ancestor of the match
    const nested = args.flatMap((arg) =>
      tokensIn(arg).map((token) => ({ token, self: true, within: /[\s>+~]/.test(arg.trim()) ? plain : null, beside: null }))
    );
    return [...direct, ...nested, ...holders];
  });
}
