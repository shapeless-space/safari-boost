/**
 * Pure analysis of which elements can match a selector differently once a class or attribute
 * changes, so that a change repaints those elements instead of everything below the changed one.
 */

import { restingSelector, skipBlock } from './state-rules.js';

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

/** Separates `.x:not(.y):has(.z)` into the plain part `.x`, the arguments `['.y']` and the `:has()` arguments `['.z']`. */
function splitArguments(compound) {
  const args = [];
  const inside = [];
  let plain = '';
  let i = 0;
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === '(') {
      const end = skipBlock(compound, i);
      (/:has$/.test(plain) ? inside : args).push(compound.slice(i + 1, end - 1));
      plain = plain.replace(/::?[\w-]+$/, '');
      i = end;
    } else {
      const end = ch === '\\' ? i + 2 : ch === '[' ? skipBlock(compound, i) : i + 1;
      plain += compound.slice(i, end);
      i = end;
    }
  }
  return { plain: plain || '*', args, inside };
}

const joinCompounds = (compounds) =>
  compounds.map(({ combinator, text }, i) => (i === 0 ? text : combinator === ' ' ? ` ${text}` : ` ${combinator} ${text}`)).join('');

/**
 * For each class and attribute in one selector (not a list): `self` when the changed element can be
 * the match, `within` selects matches below it, `beside` selects matches among and below its siblings,
 * `above` selects ancestors that are the match or contain it (`.above:has(.changed)`).
 */
export function selectorReach(selector) {
  const compounds = splitCompounds(restingSelector(selector));
  return compounds.flatMap(({ text }, i) => {
    const { plain, args, inside } = splitArguments(text);
    const rest = compounds.slice(i + 1);
    const holders = inside.flatMap((arg) =>
      tokensIn(arg).map((token) => ({ token, self: false, within: null, beside: null, above: plain }))
    );
    if (rest.length > 0) {
      const target = joinCompounds(rest);
      const isBeside = '+~'.includes(rest[0].combinator);
      const around = [plain, ...args].flatMap(tokensIn).map((token) => ({
        token,
        self: false,
        within: isBeside ? null : target,
        beside: isBeside ? target : null,
      }));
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
