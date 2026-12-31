/**
 * DOM Interpreter: executes pure `RenderPlan` and `SurfaceDecision` ADTs against a `DomPort`.
 * Records every element's original inline styles, computed snapshot, and applied paint so that
 * re-theming starts from the page's own styles and teardown never clobbers later page writes.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, isOk, tryCatchResult } from '../foundation/result.js';
import { compositeOver, parseCssColor } from '../domain/color.js';
import {
  decideBackground,
  decideBackgroundImage,
  decideBlendMode,
  decideBorder,
  decideBoxShadow,
  decideText,
  decideVectorPaint,
  gradientBackdrop,
  isProtectedMedia,
} from '../domain/surface.js';
import { attributeToken, classToken } from '../domain/selector-reach.js';
import { READING_ATTR, STATE_VAR_PREFIX, compileStateRules, statePropsOf } from '../domain/state-rules.js';
import { changedColorRules, hasReadSheet, isAnyOf, pageStylesVersion, readPageStyles, restingTargets } from './page-styles.js';
import { PSEUDO_NAMES, STYLE_IDS, compileStateResetCss, compileStylesheets, pseudoVar } from './stylesheet.js';

export const DomError = defineAdt('DomError', {
  DocumentUnavailable: () => ({ code: 'DOM_UNAVAILABLE', message: 'Document root is unavailable' }),
  ExecutionFailed: (message) => ({ code: 'DOM_EXECUTION_FAILED', message }),
});

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'TITLE',
  'HEAD',
  'NOSCRIPT',
  'TEMPLATE',
  'BR',
  'WBR',
]);

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);

const VECTOR_TAGS = new Set(['PATH', 'RECT', 'CIRCLE', 'ELLIPSE', 'LINE', 'POLYGON', 'POLYLINE', 'TEXT', 'TSPAN', 'USE']);

const SIDES = Object.freeze(['Top', 'Right', 'Bottom', 'Left']);

const NO_BORDERS = Object.freeze([]);

const TRACKED_PROPS = Object.freeze([
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'background-image',
  'box-shadow',
  'mix-blend-mode',
  'outline-color',
  'text-decoration-color',
  'fill',
  'stroke',
]);

const TRANSITION_GUARD_CSS = '*, *::before, *::after { transition: none !important; }';

// A page script that animates colors inline would otherwise trigger a repaint on every frame.
// Past this many per window, one repaint at the end of the window picks up the latest color.
const MAX_INLINE_REPAINTS = 30;
const INLINE_REPAINT_WINDOW_MS = 1000;

// States that pass by themselves, and the events after which one of them, or `:checked`, may have ended
const PASSING_STATES = Object.freeze([':hover', ':focus-within', ':active']);
const STATE_EVENTS = Object.freeze([
  'pointerover', 'pointerout', 'pointerup', 'pointercancel', 'dragend', 'focusin', 'focusout', 'keyup', 'change', 'reset', 'click',
]);
// Options are many, and hardly ever styled by what is selected
const STATE_HOLDERS = `:is(${PASSING_STATES.join(', ')}, :checked:not(option))`;

// Attributes that usually come with a color change, for sheets we cannot read
const STATE_ATTRS = new Set(['aria-selected', 'aria-current', 'aria-expanded', 'aria-checked']);

// Unreadable sheets could react to any class. Guessing is only worth it below this many elements
const MAX_GUESSED_ELEMENTS = 300;

const NO_INLINE_PROPS = Object.freeze(
  Object.fromEntries(TRACKED_PROPS.map((prop) => [prop, Object.freeze({ value: '', priority: '' })]))
);

// Reading a pseudo-element is slow. Readable sheets say which elements have one; when a sheet is
// unreadable, only this many elements per pass are checked blindly, in document order.
const MAX_BLIND_PSEUDO_READS = 2000;

const PAGE_STYLES_REFRESH_MS = 1000;

const SHEET_TAGS = new Set(['STYLE', 'LINK']);

// Attributes that switch a stylesheet on or off, such as the `media="print"` lazy-loading trick
const SHEET_ATTRS = new Set(['media', 'disabled', 'rel', 'href', 'type']);

// Matching a long selector list is slower than reading the whole page again
const MAX_MATCHED_RULES = 200;

// Pages can load many unreadable sheets in a row; each could recolor anything
const FULL_REREAD_INTERVAL_MS = 250;

// Page scripts can change rules without touching the DOM, usually in answer to a click or a key
const INPUT_CHECK_MS = 150;
const RESIZE_END_MS = 300;

// A page that removes our stylesheets this many times without a pause between is left alone
const MAX_ROOT_REPAIRS = 10;
const ROOT_REPAIR_PAUSE_MS = 1000;

const isInteractiveElement = (el) =>
  INTERACTIVE_TAGS.has(String(el.tagName).toUpperCase()) || el.getAttribute('role') === 'button';

function restoreProp(el, cssProp, orig) {
  if (orig && orig.value) {
    el.style.setProperty(cssProp, orig.value, orig.priority || '');
  } else {
    el.style.removeProperty(cssProp);
  }
}

function upsertStyle(doc, id, css, { first = false } = {}) {
  const existing = doc.getElementById(id);
  if (!css || !css.trim()) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }
  const el = existing || doc.createElement('style');
  if (!existing) {
    el.id = id;
    el.setAttribute('data-safari-boost-style', '1');
    const host = doc.head || doc.documentElement;
    if (host && first && host.firstChild) host.insertBefore(el, host.firstChild);
    else if (host) host.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
}

function removeAllStyles(doc) {
  for (const id of Object.values(STYLE_IDS)) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
}

/**
 * Factory creating a DOM interpreter bound to `{ doc, win }` port.
 */
export function createDomInterpreter({ doc, win }) {
  let snapshots = new WeakMap();
  const mappedElements = new Set();

  let activeTheme = null;
  let activeProfile = null;
  let observerHandle = null;
  let eventHandles = [];
  const mediaHandles = new Map();
  const switchedRules = [];
  const queuedStyleChecks = new Set();
  let resizeCount = 0;
  let isRootDamaged = false;
  let rootRepairs = 0;
  let rootRepairedAt = 0;
  let activeCustomCss = '';
  const pendingNodes = new Set();
  const removedNodes = new Set();
  let frameScheduled = false;
  let internalMutation = false;
  const restyledNodes = new Set();
  const readInState = new Map();
  // `:checked` rules to follow, as `{ selector, matches, isNeeded }`
  let followedToggles = [];
  let inheritedInk = null;
  let mayHaveChangedStates = false;
  let inlineRepaints = new WeakMap();
  let pageStyles = null;
  let sheetsChanged = false;
  let stylesReadAt = 0;
  let fullyReadAt = 0;
  let isFullRereadQueued = false;
  let hasUnsampledStates = false;
  // Checking for stale styles visits every sheet, so one batch of mutations checks once
  let foundStale = null;
  let stateProps = new Set();
  let artworkPaints = new Map();
  let blindPseudoReads = 0;

  function capturePseudo(el, name) {
    const computed = win.getComputedStyle(el, `::${name}`);
    if (!computed || !computed.content || computed.content === 'none' || computed.content === 'normal') return null;
    const copy = {
      hasText: computed.content !== '""',
      backgroundColor: computed.backgroundColor || '',
      backgroundImage: computed.backgroundImage || 'none',
      color: computed.color || '',
      isArrow: parseFloat(computed.width) === 0 && parseFloat(computed.height) === 0,
    };
    for (const side of SIDES) {
      copy[`border${side}Color`] = computed[`border${side}Color`] || '';
      copy[`border${side}Width`] = computed[`border${side}Width`] || '0px';
    }
    return copy;
  }

  // Each property read from a computed style costs time, so optional parts are only read when present
  function readComputed(el, computed) {
    const outlineStyle = computed.outlineStyle || 'none';
    const hasOutline = outlineStyle !== 'none' && outlineStyle !== 'auto' && parseFloat(computed.outlineWidth) > 0;
    const isUnderlined = (computed.textDecorationLine || 'none') !== 'none';
    const isVector = VECTOR_TAGS.has(String(el.tagName).toUpperCase());
    return {
      backgroundColor: computed.backgroundColor || '',
      color: computed.color || '',
      borders:
        computed.borderWidth === '0px'
          ? NO_BORDERS
          : SIDES.filter((side) => parseFloat(computed[`border${side}Width`]) > 0).map((side) => [
              `border-${side.toLowerCase()}-color`,
              computed[`border${side}Color`] || '',
            ]),
      backgroundImage: computed.backgroundImage || 'none',
      boxShadow: computed.boxShadow || 'none',
      mixBlendMode: computed.mixBlendMode || 'normal',
      fontSize: computed.fontSize || '16px',
      outlineColor: hasOutline ? computed.outlineColor || '' : null,
      textDecorationColor: isUnderlined ? computed.textDecorationColor || '' : null,
      fill: isVector ? computed.fill || 'none' : null,
      stroke: isVector ? computed.stroke || 'none' : null,
    };
  }

  function captureSnapshot(el, readPseudo) {
    const existing = snapshots.get(el);
    if (existing) return existing;

    const computed = win.getComputedStyle(el) || {};
    const hadStyleAttr = el.hasAttribute('style');
    const inlineProps = hadStyleAttr
      ? Object.fromEntries(
          TRACKED_PROPS.map((prop) => [prop, { value: el.style.getPropertyValue(prop), priority: el.style.getPropertyPriority(prop) }])
        )
      : NO_INLINE_PROPS;

    const record = {
      hadStyleAttr,
      inlineProps,
      applied: new Map(),
      computed: readComputed(el, computed),
      pseudo: readPseudo ? Object.fromEntries(PSEUDO_NAMES.map((name) => [name, capturePseudo(el, name)])) : null,
      effectiveBgColor: null,
    };
    if (inheritedInk) {
      record.computed = withPageInk(record.computed);
      record.pseudo = withPageInk(record.pseudo);
    }
    snapshots.set(el, record);
    return record;
  }

  function isPaintable(node) {
    if (!node || node.nodeType !== 1 || !node.style) return false;
    const tag = String(node.tagName || '').toUpperCase();
    return !SKIP_TAGS.has(tag) && tag !== 'HTML' && tag !== 'BODY' && node.getAttribute('data-safari-boost-style') !== '1';
  }

  function walkElements(node, visit) {
    if (!node || node.nodeType !== 1) return;
    visit(node);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) walkElements(children[i], visit);
  }

  /**
   * Removes paint that came with an element rather than from us, such as on a `cloneNode()` copy.
   * The marks say what was painted and which inline values the page had there.
   */
  function stripCopiedPaint(el) {
    const painted = String(el.getAttribute('data-sb-mapped')).split(' ');
    const own = tryCatchResult(() => JSON.parse(el.getAttribute('data-sb-inline') || '{}'), () => null);
    const inline = isOk(own) && own.value ? own.value : {};
    for (const prop of painted) {
      if (!TRACKED_PROPS.includes(prop) && !prop.startsWith('--sb-')) continue;
      // Without `!important` the page has written its own value since
      if (el.style.getPropertyPriority(prop) !== 'important') continue;
      const [value, priority] = Array.isArray(inline[prop]) ? inline[prop] : [];
      restoreProp(el, prop, TRACKED_PROPS.includes(prop) ? { value, priority } : null);
    }
    for (const mark of ['data-sb-mapped', 'data-sb-inline', 'data-sb-inherits', ...PSEUDO_NAMES.map((name) => `data-sb-${name}`)]) {
      el.removeAttribute(mark);
    }
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }

  function stripCopiesIn(root) {
    const marked = Array.from(root.querySelectorAll('[data-sb-mapped]'));
    if (root.hasAttribute('data-sb-mapped')) marked.push(root);
    for (const el of marked) if (!snapshots.has(el)) stripCopiedPaint(el);
  }

  /**
   * The text color that `root` gets from its painted parent, and the page's own color it stands for.
   * Null when the parent shows its own page color.
   */
  function inkFromAbove(root) {
    const rec = root.parentElement && snapshots.get(root.parentElement);
    if (!rec) return null;
    const painted = win.getComputedStyle(root.parentElement).color;
    return painted && painted !== rec.computed.color ? { painted, own: rec.computed.color } : null;
  }

  /** Puts the page's color back wherever a reading holds the painted one, also through `currentcolor`. */
  function withPageInk(reading) {
    if (typeof reading === 'string') return reading.split(inheritedInk.painted).join(inheritedInk.own);
    if (Array.isArray(reading)) return reading.map(withPageInk);
    if (!reading || typeof reading !== 'object') return reading;
    return Object.fromEntries(Object.entries(reading).map(([key, value]) => [key, withPageInk(value)]));
  }

  // Reads the whole subtree before any write, so children never observe a painted parent
  // and the browser recalculates style once instead of once per element.
  function captureSubtree(root) {
    stripCopiesIn(root);
    inheritedInk = inkFromAbove(root);
    const selector = pageStyles.pseudoHostSelector;
    const hosts = new Set(selector ? root.querySelectorAll(selector) : []);
    if (selector && root.matches(selector)) hosts.add(root);
    walkElements(root, (el) => {
      if (isPaintable(el)) captureSnapshot(el, hosts.has(el) || (pageStyles.opaque && blindPseudoReads-- > 0));
    });
  }

  function clearPaint(el, rec, cssProp) {
    if (!rec.applied.has(cssProp)) return;
    // A differing value means the page has since written its own style: leave it alone
    if (el.style.getPropertyValue(cssProp) === rec.applied.get(cssProp)) {
      restoreProp(el, cssProp, rec.inlineProps[cssProp]);
    }
    rec.applied.delete(cssProp);
  }

  function applyPaint(el, rec, cssProp, value) {
    if (value === null) {
      clearPaint(el, rec, cssProp);
      return;
    }
    el.style.setProperty(cssProp, value, 'important');
    rec.applied.set(cssProp, el.style.getPropertyValue(cssProp));
  }

  function decisionCss(decision) {
    return match(decision, {
      Preserve: () => null,
      Transparent: () => null,
      RemapSolid: ({ css }) => css,
      RemapGradient: ({ css }) => css,
      RemapShadow: ({ css }) => css,
      RemapBlendMode: ({ value }) => value,
    });
  }

  // The page's own inline style outranks its state rules, so only stylesheet colors react to state
  function withState(rec, cssProp, css) {
    const reacts = css !== null && stateProps.has(cssProp) && !(rec.inlineProps[cssProp] && rec.inlineProps[cssProp].value);
    return reacts ? `var(${STATE_VAR_PREFIX}${cssProp}, ${css})` : css;
  }

  /** Elements painted before any state rule set these properties do not react to states yet. */
  function letPaintReact(props) {
    if (props.length === 0) return;
    for (const el of mappedElements) {
      const rec = snapshots.get(el);
      const fixed = props.filter((prop) => {
        const paint = rec.applied.get(prop);
        // A differing value is the page's own, written since; `var(` means that it reacts already
        return paint && !paint.startsWith('var(') && el.style.getPropertyValue(prop) === paint;
      });
      for (const prop of fixed) applyPaint(el, rec, prop, withState(rec, prop, rec.applied.get(prop)));
      if (fixed.length > 0) syncMapped(el, rec);
    }
  }

  function interpretDecision(el, rec, cssProp, decision) {
    applyPaint(el, rec, cssProp, withState(rec, cssProp, decisionCss(decision)));
  }

  function syncMapped(el, rec) {
    for (const name of PSEUDO_NAMES) {
      const prefix = pseudoVar(name, '');
      const props = Array.from(rec.applied.keys()).filter((key) => key.startsWith(prefix));
      if (props.length > 0) el.setAttribute(`data-sb-${name}`, props.map((key) => key.slice(prefix.length)).join(' '));
      else if (el.hasAttribute(`data-sb-${name}`)) el.removeAttribute(`data-sb-${name}`);
    }
    if (rec.inheritsColor && rec.applied.has('color') && stateProps.has('color')) el.setAttribute('data-sb-inherits', '');
    else if (el.hasAttribute('data-sb-inherits')) el.removeAttribute('data-sb-inherits');
    if (rec.applied.size > 0) {
      mappedElements.add(el);
      el.setAttribute('data-sb-mapped', Array.from(rec.applied.keys()).join(' '));
      const own = Array.from(rec.applied.keys()).filter((prop) => rec.inlineProps[prop] && rec.inlineProps[prop].value);
      if (own.length > 0) {
        el.setAttribute('data-sb-inline', JSON.stringify(Object.fromEntries(own.map((prop) => [prop, Object.values(rec.inlineProps[prop])]))));
      } else if (el.hasAttribute('data-sb-inline')) el.removeAttribute('data-sb-inline');
      return;
    }
    mappedElements.delete(el);
    el.removeAttribute('data-sb-mapped');
    if (el.hasAttribute('data-sb-inline')) el.removeAttribute('data-sb-inline');
    // `getAttribute` also makes Chrome write out the emptied attribute; until then it cannot be removed
    if (!rec.hadStyleAttr && !el.getAttribute('style')) el.removeAttribute('style');
  }

  function releaseElement(el) {
    readInState.delete(el);
    const rec = snapshots.get(el);
    if (!rec) return;
    for (const cssProp of Array.from(rec.applied.keys())) clearPaint(el, rec, cssProp);
    if (mappedElements.has(el)) syncMapped(el, rec);
    snapshots.delete(el);
  }

  function releaseAll() {
    for (const el of Array.from(mappedElements)) releaseElement(el);
    snapshots = new WeakMap();
    readInState.clear();
    followedToggles = [];
  }

  function inheritedBgColor(el) {
    let cursor = el && el.parentElement;
    while (cursor) {
      const rec = snapshots.get(cursor);
      if (rec && rec.effectiveBgColor) return rec.effectiveBgColor;
      cursor = cursor.parentElement;
    }
    return activeTheme ? activeTheme.colors.bg0 : null;
  }

  /** Every fill and stroke used in the drawing `el` belongs to. */
  function paintsOfArtwork(el) {
    const root = el.ownerSVGElement || el;
    if (!artworkPaints.has(root)) {
      const paints = new Set();
      walkElements(root, (node) => {
        const rec = snapshots.get(node);
        if (rec && VECTOR_TAGS.has(String(node.tagName).toUpperCase())) paints.add(rec.computed.fill).add(rec.computed.stroke);
      });
      artworkPaints.set(root, Array.from(paints));
    }
    return artworkPaints.get(root);
  }

  function interpretVector(el, rec, bgColor) {
    for (const prop of ['fill', 'stroke']) {
      const paint = rec.computed[prop];
      const decision = decideVectorPaint(paint, bgColor, activeTheme, paintsOfArtwork(el), rec.computed.color);
      // Paint that matches the text color follows it, including on hover
      if (decision._tag === 'RemapSolid' && paint === rec.computed.color) applyPaint(el, rec, prop, 'currentcolor');
      else interpretDecision(el, rec, prop, decision);
    }
  }

  function interpretPseudo(el, rec, name, hostBgColor) {
    const orig = rec.pseudo && rec.pseudo[name];
    if (!orig) return;
    const paint = (prop, decision) => applyPaint(el, rec, pseudoVar(name, prop), decisionCss(decision));
    const isPhoto = isProtectedMedia('', orig.backgroundImage);

    const bgDecision = decideBackground(orig.backgroundColor, activeTheme);
    if (!isPhoto) paint('background-color', bgDecision);
    const parsedBg = parseCssColor(orig.backgroundColor);
    const pageBg = isOk(parsedBg) && parsedBg.value.a > 0.01 ? parsedBg.value : null;
    const ownBg = !isPhoto && bgDecision._tag === 'RemapSolid' ? bgDecision.color : pageBg;
    const solidBg = ownBg ? compositeOver(ownBg, hostBgColor) : hostBgColor;
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    paint('background-image', gradDecision);
    const bgColor = gradientBackdrop(decisionCss(gradDecision) || orig.backgroundImage, solidBg);

    // Same color as the host over the host's background: already inherits the host's painted color
    const inherits = orig.color === rec.computed.color && bgColor === hostBgColor;
    if (orig.hasText && !inherits) paint('color', decideText(orig.color, bgColor, activeTheme));
    for (const side of SIDES) {
      if (!(parseFloat(orig[`border${side}Width`]) > 0)) continue;
      const color = orig[`border${side}Color`];
      // A zero-size box is a CSS arrow: its border is the tip of the surface it points from
      paint(
        `border-${side.toLowerCase()}-color`,
        orig.isArrow ? decideBackground(color, activeTheme) : decideBorder(color, bgColor, activeTheme)
      );
    }
  }

  function interpretElement(el, parentBgColor) {
    if (!activeTheme || !isPaintable(el)) return parentBgColor;
    const tag = String(el.tagName).toUpperCase();
    const rec = captureSnapshot(el, false);
    const orig = rec.computed;

    if (activeProfile && activeProfile.shouldPreserve(el)) {
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    // Neutralize darkening blend modes over dark surfaces, for media and regular elements alike
    interpretDecision(el, rec, 'mix-blend-mode', decideBlendMode(orig.mixBlendMode, parentBgColor, activeTheme));

    if (isProtectedMedia(tag, orig.backgroundImage)) {
      syncMapped(el, rec);
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    const isInteractive = isInteractiveElement(el);
    const isLink = tag === 'A';
    const isLargeText = (parseFloat(orig.fontSize) || 16) >= 24;

    // 1. Background color, composited so translucent fills yield the color actually seen
    const bgDecision = decideBackground(orig.backgroundColor, activeTheme, { isInteractive });
    interpretDecision(el, rec, 'background-color', bgDecision);
    const solidBg = match(bgDecision, {
      RemapSolid: ({ color }) => compositeOver(color, parentBgColor),
      Preserve: () => {
        const parsed = parseCssColor(orig.backgroundColor);
        return isOk(parsed) ? compositeOver(parsed.value, parentBgColor) : parentBgColor;
      },
      _: () => parentBgColor,
    });

    // 2. Gradient layered above the background color
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    interpretDecision(el, rec, 'background-image', gradDecision);
    const paintedImage = match(gradDecision, {
      RemapGradient: ({ css }) => css,
      _: () => orig.backgroundImage,
    });
    const effectiveBgColor = gradientBackdrop(paintedImage, solidBg);

    // 3. Text (WCAG AA contrast-verified against effectiveBgColor)
    const parentRec = el.parentElement && snapshots.get(el.parentElement);
    rec.inheritsColor = Boolean(parentRec) && parentRec.computed.color === orig.color && !rec.inlineProps.color.value;
    interpretDecision(el, rec, 'color', decideText(orig.color, effectiveBgColor, activeTheme, { isLink, isLargeText }));

    // 4. Visible borders
    for (const [cssProp, color] of orig.borders) {
      interpretDecision(el, rec, cssProp, decideBorder(color, effectiveBgColor, activeTheme));
    }

    // 5. Box shadow, outline, underline
    interpretDecision(el, rec, 'box-shadow', decideBoxShadow(orig.boxShadow, activeTheme));
    if (orig.outlineColor !== null) {
      interpretDecision(el, rec, 'outline-color', decideBorder(orig.outlineColor, parentBgColor, activeTheme));
    }
    if (orig.textDecorationColor !== null) {
      if (orig.textDecorationColor === orig.color) applyPaint(el, rec, 'text-decoration-color', 'currentcolor');
      else interpretDecision(el, rec, 'text-decoration-color', decideText(orig.textDecorationColor, effectiveBgColor, activeTheme));
    }

    // 6. SVG shapes and generated content
    if (VECTOR_TAGS.has(tag)) interpretVector(el, rec, effectiveBgColor);
    for (const name of PSEUDO_NAMES) interpretPseudo(el, rec, name, effectiveBgColor);

    syncMapped(el, rec);
    rec.effectiveBgColor = effectiveBgColor;
    return effectiveBgColor;
  }

  function interpretSubtree(node, parentBgColor) {
    if (!node || node.nodeType !== 1) return;
    const nextBg = interpretElement(node, parentBgColor);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      interpretSubtree(children[i], nextBg);
    }
  }

  function withGuard(css, work) {
    const guard = doc.createElement('style');
    guard.setAttribute('data-safari-boost-style', '1');
    guard.textContent = css;
    (doc.head || doc.documentElement).appendChild(guard);
    try {
      return work();
    } finally {
      guard.parentNode.removeChild(guard);
    }
  }

  /** Turns off our state colors and color transitions inside `roots` only, so the rest is not restyled. */
  function whileReading(roots, work) {
    roots.forEach((root) => root.setAttribute(READING_ATTR, ''));
    try {
      return work();
    } finally {
      roots.forEach((root) => root.removeAttribute(READING_ATTR));
    }
  }

  const pageStylesAreStale = () => sheetsChanged || pageStylesVersion(doc) !== pageStyles.version;

  function refreshPageStyles() {
    sheetsChanged = false;
    stylesReadAt = Date.now();
    pageStyles = readPageStyles(doc);
    stateProps = statePropsOf(pageStyles.rules);
    watchMedia();
  }

  /** Follows the conditions of the page's color rules, such as breakpoints and the system appearance. */
  function watchMedia() {
    for (const [media, handle] of mediaHandles) {
      if (pageStyles.rulesByMedia.has(media)) continue;
      handle.disconnect();
      mediaHandles.delete(media);
    }
    for (const media of pageStyles.rulesByMedia.keys()) {
      if (mediaHandles.has(media)) continue;
      mediaHandles.set(media, win.observeMedia(media, () => switchRules((pageStyles && pageStyles.rulesByMedia.get(media)) || [])));
    }
  }

  function switchRules(rules) {
    if (!activeTheme || rules.length === 0) return;
    for (const rule of rules) switchedRules.push(rule);
    scheduleFlush();
  }

  /** Looks for rules changed by script once `ms` have passed, at most one look per delay at a time. */
  function queueStyleCheck(ms) {
    if (queuedStyleChecks.has(ms)) return;
    queuedStyleChecks.add(ms);
    win.delay(() => {
      queuedStyleChecks.delete(ms);
      if (!activeTheme || !pageStyles || !doc.body || !pageStylesAreStale()) return;
      if (Date.now() - stylesReadAt < PAGE_STYLES_REFRESH_MS && ms < PAGE_STYLES_REFRESH_MS) queueStyleCheck(PAGE_STYLES_REFRESH_MS);
      else noteSheetChange();
    }, ms);
  }

  /** Re-reads the page's rules and returns those that differ from the last reading. */
  function rereadPageStyles() {
    const before = pageStyles;
    refreshPageStyles();
    return changedColorRules(before, pageStyles);
  }

  /** The painted elements whose page colors a change to these rules can alter. */
  function elementsRecoloredBy(changed) {
    if (changed.length === 0 || !doc.body) return [];
    if (changed.includes(null) || changed.length > MAX_MATCHED_RULES) return [doc.body];
    const matching = (rules) => rules.flatMap(({ selector }) => restingTargets(selector)).join(', ');
    const all = matching(changed);
    if (!all) return [];
    // The root and body are not painted, but text color and variables set on them reach everything
    const inherited = matching(changed.filter(({ isInherited }) => isInherited));
    const isOnRoot = inherited && [doc.documentElement, doc.body].some((el) => el.matches(`:is(${inherited})`));
    return isOnRoot ? [doc.body] : Array.from(doc.body.querySelectorAll(`:is(${all})`)).filter(isPaintable);
  }

  /** Lets one re-read of the whole page through per interval, and queues one for the rest. */
  function limitFullRereads(nodes) {
    if (!nodes.includes(doc.body)) return nodes;
    const wait = FULL_REREAD_INTERVAL_MS - (Date.now() - fullyReadAt);
    if (wait <= 0) return nodes;
    if (!isFullRereadQueued) {
      isFullRereadQueued = true;
      win.delay(() => {
        isFullRereadQueued = false;
        if (doc.body) queue(restyledNodes, doc.body);
      }, wait);
    }
    return [];
  }

  function sampleResting(selector) {
    const found = tryCatchResult(() => doc.querySelector(selector), () => null);
    const el = isOk(found) ? found.value : null;
    const rec = el && snapshots.get(el);
    if (!rec || !rec.effectiveBgColor) {
      hasUnsampledStates = true;
      return null;
    }
    const painted = /^var\([^,]+,\s*(.+)\)$/.exec(rec.applied.get('color') || '');
    const ink = parseCssColor(painted ? painted[1] : rec.computed.color);
    return {
      isInteractive: isInteractiveElement(el),
      backdrop: rec.effectiveBgColor,
      color: rec.computed.color,
      ink: isOk(ink) ? ink.value : null,
    };
  }

  /** Runs after painting, because state colors are checked against the painted resting elements. */
  function refreshStateSheets() {
    hasUnsampledStates = false;
    const rootStyle = win.getComputedStyle(doc.documentElement);
    const lookup = (name) => (rootStyle && rootStyle.getPropertyValue ? rootStyle.getPropertyValue(name) : '');
    const { css, copied } = compileStateRules(pageStyles.rules, activeTheme, lookup, sampleResting);
    upsertStyle(doc, STYLE_IDS.stateReset, css ? compileStateResetCss(stateProps) : '', { first: true });
    upsertStyle(doc, STYLE_IDS.state, css);
    followToggles(copied);
  }

  /** The page's state rules that are on for some element right now, out of possibly thousands. */
  function liveStateRules() {
    const holders = [doc.documentElement, ...doc.documentElement.querySelectorAll(STATE_HOLDERS)];
    const findOn = (rules) => {
      const heads = isAnyOf(rules.map(({ head }) => head));
      if (!heads || !holders.some((el) => el.matches(heads))) return [];
      const middle = rules.length >> 1;
      return middle === 0 ? rules : [...findOn(rules.slice(0, middle)), ...findOn(rules.slice(middle))];
    };
    return [...pageStyles.stateRules.filter(({ head }) => !head), ...findOn(pageStyles.stateRules.filter(({ head }) => head))];
  }

  /**
   * Elements read while a state rule was on were read in that state's colors. Remembers those just
   * read below `roots`, with the selectors that matched, to read them again once one stops matching.
   */
  function noteReadStates(roots) {
    const { stateRules, opaque } = pageStyles;
    const remember = (el, held) => {
      if (held.length > 0) readInState.set(el, new Set([...(readInState.get(el) || []), ...held]));
    };
    const live = stateRules.length > 0 ? liveStateRules() : [];
    const isOn = ({ selector }) => `:is(${selector})`;
    const isLive = isAnyOf(live.map(({ selector }) => selector));
    const inheritedLive = live.filter(({ isInherited }) => isInherited);
    const isInheritedLive = isAnyOf(inheritedLive.map(({ selector }) => selector));
    for (const root of roots) {
      // What is on above the root can reach it by inheritance
      const above = isInheritedLive && root.parentElement && root.parentElement.closest(isInheritedLive) ? root.parentElement : null;
      if (above) remember(root, inheritedLive.map(isOn).filter((on) => above.closest(on)).map((on) => `${on} *`));
      for (const el of isLive ? [...(root.matches(isLive) ? [root] : []), ...root.querySelectorAll(isLive)] : []) {
        // The root and body are not painted themselves; only what they pass on matters
        remember(el, (isPaintable(el) ? live : inheritedLive).map(isOn).filter((on) => el.matches(on)));
      }
      // Rules we cannot read may color any state; large elements are not worth reading again for that
      for (const el of opaque ? [root, ...root.querySelectorAll(isAnyOf(PASSING_STATES))] : []) {
        if (isPaintable(el) && el.getElementsByTagName('*').length < MAX_GUESSED_ELEMENTS) {
          remember(el, PASSING_STATES.filter((state) => el.matches(state)));
        }
      }
      for (const { selector, matches } of followedToggles) {
        for (const el of [root, ...root.querySelectorAll(selector)]) if (el.matches(selector)) matches.add(el);
      }
    }
  }

  /** The elements to read again because a state they were read in has ended. */
  function takeEndedStates() {
    const ended = Array.from(readInState).filter(([el, held]) => !el.isConnected || !Array.from(held).every((on) => el.matches(on)));
    ended.forEach(([el]) => readInState.delete(el));
    return ended.map(([el]) => el);
  }

  const matchToggles = (selector) => {
    const html = doc.documentElement;
    return new Set([...(html.matches(selector) ? [html] : []), ...html.querySelectorAll(selector)]);
  };

  /**
   * Watches the `:checked` rules that are not among the `copied` state rules. Copied ones cannot
   * remove a painted gradient, so those that would are watched for the elements that have one.
   */
  function followToggles(copied) {
    const selectorOf = (test) => isAnyOf(pageStyles.toggleRules.filter(test).map(({ selector }) => selector));
    const hasPaintedImage = (el) => snapshots.has(el) && snapshots.get(el).applied.has('background-image');
    followedToggles = [
      { selector: selectorOf(({ copy }) => !copied.has(copy)), isNeeded: () => true },
      { selector: selectorOf(({ copy, clearsImage }) => clearsImage && copied.has(copy)), isNeeded: hasPaintedImage },
    ]
      .filter(({ selector }) => selector)
      .map((toggle) => {
        const same = followedToggles.find(({ selector }) => selector === toggle.selector);
        return { ...toggle, matches: same ? same.matches : matchToggles(toggle.selector) };
      });
  }

  /** The elements that a control turned on or off through a `:checked` rule our state rules cannot copy. */
  function takeToggled() {
    const changed = [];
    followedToggles = followedToggles.map(({ selector, isNeeded, matches }) => {
      const now = matchToggles(selector);
      const differing = [...Array.from(matches).filter((el) => !now.has(el)), ...Array.from(now).filter((el) => !matches.has(el))];
      changed.push(...differing.filter(isNeeded));
      return { selector, isNeeded, matches: now };
    });
    return changed.some((el) => el === doc.documentElement || el === doc.body) ? [doc.body] : changed;
  }

  function onStateEvent() {
    if (!activeTheme || !pageStyles || (readInState.size === 0 && followedToggles.length === 0)) return;
    mayHaveChangedStates = true;
    scheduleFlush();
  }

  function queue(set, node) {
    if (!activeTheme) return;
    set.add(node);
    scheduleFlush();
  }

  function scheduleFlush() {
    if (frameScheduled) return;
    frameScheduled = true;
    win.scheduleFrame(flushPending);
  }

  const outermost = (nodes) => {
    const set = new Set(nodes);
    return nodes.filter((node) => {
      for (let up = node.parentElement; up; up = up.parentElement) if (set.has(up)) return false;
      return true;
    });
  };

  function flushPending() {
    if (observerHandle && observerHandle.takeRecords) handleMutations(observerHandle.takeRecords());
    frameScheduled = false;
    const added = Array.from(pendingNodes);
    const removed = Array.from(removedNodes);
    const recolored = Array.from(restyledNodes);
    pendingNodes.clear();
    removedNodes.clear();
    restyledNodes.clear();
    if (!activeTheme) return;
    internalMutation = true;
    artworkPaints = new Map();
    blindPseudoReads = MAX_BLIND_PSEUDO_READS;
    try {
      // Nodes that left the page (not merely moved) must not stay referenced by mappedElements
      for (const node of removed) {
        if (!node.isConnected) walkElements(node, releaseElement);
      }
      // Rules inserted by script can arrive in a stream, so those alone are re-read at a limited rate
      const mayReread = Date.now() - stylesReadAt > PAGE_STYLES_REFRESH_MS;
      const rereadStyles = sheetsChanged || (mayReread && pageStylesAreStale());
      if (isRootDamaged && Date.now() - rootRepairedAt > ROOT_REPAIR_PAUSE_MS) rootRepairs = 0;
      const mustRepairRoot = isRootDamaged && rootRepairs < MAX_ROOT_REPAIRS;
      isRootDamaged = false;
      if (mustRepairRoot) {
        rootRepairs++;
        rootRepairedAt = Date.now();
        paintSheetsAndRoot(activeTheme, activeProfile, activeCustomCss);
      }
      // New styles replace the rules that are followed, so what the old ones noticed is taken first
      if ((mayHaveChangedStates || rereadStyles) && doc.body) recolored.push(...takeEndedStates(), ...takeToggled());
      mayHaveChangedStates = false;
      const changedRules = switchedRules.splice(0);
      const reactingProps = stateProps;
      if (rereadStyles) changedRules.push(...rereadPageStyles());
      letPaintReact(Array.from(stateProps).filter((prop) => !reactingProps.has(prop)));
      recolored.push(...limitFullRereads(elementsRecoloredBy(changedRules)));
      const restyled = outermost(Array.from(new Set(recolored)).filter((node) => node.isConnected));
      if (restyled.includes(doc.body)) fullyReadAt = Date.now();
      const roots = outermost([...added.filter((node) => node.isConnected), ...restyled]);
      whileReading(roots, () => {
        for (const node of restyled) walkElements(node, releaseElement);
        roots.forEach(captureSubtree);
        for (const node of roots) interpretSubtree(node, inheritedBgColor(node));
        // Commit the painted colors before transitions come back, or they would animate from the old ones
        if (roots.length > 0 && doc.body) void doc.body.offsetHeight;
      });
      if (roots.length > 0) noteReadStates(roots);
      // Styles written by script often follow the elements they are for
      if (roots.length > 0) queueStyleCheck(PAGE_STYLES_REFRESH_MS);
      if (rereadStyles || mustRepairRoot || (mayReread && added.length > 0 && hasUnsampledStates)) {
        stylesReadAt = Date.now();
        refreshStateSheets();
      }
      // Our own writes are not news
      if (observerHandle && observerHandle.takeRecords) observerHandle.takeRecords();
    } finally {
      internalMutation = false;
    }
  }

  function pageRewroteInlineStyle(el) {
    const rec = snapshots.get(el);
    if (!rec) return false;
    const rewritten = TRACKED_PROPS.some((prop) => {
      const expected = rec.applied.has(prop) ? rec.applied.get(prop) : rec.inlineProps[prop].value;
      return el.style.getPropertyValue(prop) !== expected;
    });
    if (!rewritten) return false;
    const now = Date.now();
    const last = inlineRepaints.get(el);
    const burst = last && now - last.since < INLINE_REPAINT_WINDOW_MS ? last : { since: now, count: 0, trailing: false };
    inlineRepaints.set(el, burst);
    burst.count++;
    if (burst.count <= MAX_INLINE_REPAINTS) return true;
    if (!burst.trailing) {
      burst.trailing = true;
      win.delay(() => queue(restyledNodes, el), INLINE_REPAINT_WINDOW_MS - (now - burst.since));
    }
    return false;
  }

  /** The elements around `el` that a `:has()` in their selector could be looking at it from. */
  function holdersAround(el, { holder, sibling }) {
    const found = [];
    for (let up = el; up; up = up.parentElement) {
      if (up !== el && up.matches(`:is(${holder})`)) found.push(up);
      for (let near = sibling && up.previousElementSibling; near; near = sibling === '~' && near.previousElementSibling) {
        if (near.matches(`:is(${holder})`)) found.push(near);
      }
    }
    return found;
  }

  /** The elements whose page colors can differ now that `el` gained or lost these classes or attributes. */
  function reachedBy(el, tokens) {
    const scope = el === doc.documentElement ? doc.body : el;
    const reached = [];
    for (const reach of tokens.map((token) => pageStyles.reachByToken.get(token)).filter(Boolean)) {
      const within = reach.within ? `:is(${Array.from(reach.within).join(', ')})` : '';
      if (isPaintable(el)) {
        if (reach.self) reached.push(el);
      } else if (reach.setsVars && (reach.self || (within && scope.matches(within)))) {
        // The root and body are not painted here, but variables set on them can recolor anything
        return [scope];
      }
      // Painting an element covers everything below it
      if (within && !reached.includes(el)) reached.push(...scope.querySelectorAll(within));
      for (const above of reach.above ? reach.above.values() : []) {
        for (const holder of holdersAround(el, above)) {
          const start = above.beside ? holder.parentElement : holder;
          if (above.within || above.beside) reached.push(...(start ? start.querySelectorAll(`:is(${above.within || above.beside})`) : []));
          else if (isPaintable(holder)) reached.push(holder);
          else if (reach.setsVars) return [doc.body];
        }
      }
      if (reach.beside && el.parentElement) {
        reached.push(...el.parentElement.querySelectorAll(`:is(${Array.from(reach.beside).join(', ')})`));
      }
    }
    return reached.filter((node) => isPaintable(node));
  }

  /** Rules we have not read could react to this change; `html` and `body` change too often to guess there. */
  function guessReached(el) {
    if (!isPaintable(el)) return [];
    if (pageStyles.opaque) return el.getElementsByTagName('*').length < MAX_GUESSED_ELEMENTS ? [el] : [];
    if (foundStale === null) foundStale = pageStylesAreStale();
    return foundStale ? [el] : [];
  }

  function reachedByClassChange(el, oldValue) {
    const names = (value) => new Set(String(value || '').split(/\s+/).filter(Boolean));
    const before = names(oldValue);
    const after = names(el.getAttribute('class'));
    const changed = [...before].filter((name) => !after.has(name)).concat([...after].filter((name) => !before.has(name)));
    if (changed.length === 0) return [];
    const reached = reachedBy(el, changed.map(classToken));
    return reached.includes(el) ? reached : reached.concat(guessReached(el));
  }

  function reachedByAttributeChange({ target, attributeName, oldValue }) {
    if (!pageStyles || attributeName.startsWith('data-sb-') || attributeName.startsWith('data-safari-boost')) return [];
    if (attributeName === 'style') return pageRewroteInlineStyle(target) ? [target] : [];
    if (attributeName === 'class') return reachedByClassChange(target, oldValue);
    if (target.getAttribute(attributeName) === oldValue) return [];
    const reached = reachedBy(target, [attributeToken(attributeName)]);
    return reached.length === 0 && STATE_ATTRS.has(attributeName) ? guessReached(target) : reached;
  }

  const isPageSheet = (node) =>
    SHEET_TAGS.has(String(node.tagName || '').toUpperCase()) && node.getAttribute('data-safari-boost-style') !== '1';

  function noteRootDamage() {
    isRootDamaged = true;
    scheduleFlush();
  }

  function noteSheetChange() {
    if (!activeTheme || !doc.body) return;
    sheetsChanged = true;
    scheduleFlush();
  }

  function handleMutations(records) {
    if (internalMutation || !activeTheme) return;
    foundStale = null;
    for (const rec of records) {
      if (isPageSheet(rec.target) && (rec.type !== 'attributes' || SHEET_ATTRS.has(rec.attributeName))) noteSheetChange();
      if (rec.type === 'attributes') {
        if (rec.target === doc.documentElement && rec.attributeName.startsWith('data-safari-boost')) noteRootDamage();
        if (doc.body && rec.target.isConnected) {
          for (const node of reachedByAttributeChange(rec)) queue(restyledNodes, node);
        }
        continue;
      }
      for (const [nodes, set] of [[rec.addedNodes, pendingNodes], [rec.removedNodes, removedNodes]]) {
        for (const node of Array.from(nodes || [])) {
          if (node.nodeType !== 1) continue;
          const isOwnSheet = node.getAttribute('data-safari-boost-style') === '1';
          if (set === removedNodes && (isOwnSheet || String(node.tagName).toUpperCase() === 'HEAD')) noteRootDamage();
          if (isOwnSheet) continue;
          // A link without its sheet yet changes nothing; its load is reported separately
          if (isPageSheet(node) && (set === removedNodes || node.sheet)) noteSheetChange();
          queue(set, node);
        }
      }
    }
  }

  function ensureObserver() {
    if (observerHandle || !doc.documentElement) return;
    observerHandle = win.observeMutations(doc.documentElement, handleMutations);
    // A linked sheet takes effect when it finishes loading, long after its element was added
    const onLoad = (node) => {
      if (!node || node.nodeType !== 1 || !isPageSheet(node)) return;
      if (sheetsChanged || !pageStyles || !hasReadSheet(pageStyles, node.sheet)) noteSheetChange();
    };
    const onResize = () => {
      const count = ++resizeCount;
      win.delay(() => {
        if (count === resizeCount && pageStyles) switchRules(pageStyles.opaque ? [null] : pageStyles.containerRules);
      }, RESIZE_END_MS);
    };
    eventHandles = [
      win.observeEvents(['load'], onLoad),
      win.observeEvents(['resize'], onResize),
      win.observeEvents(['pointerup', 'keyup'], () => queueStyleCheck(INPUT_CHECK_MS)),
      // Read in the next frame, when the states have settled and a click handler has checked its controls
      win.observeEvents(STATE_EVENTS, onStateEvent),
    ];
  }

  function stopObserver() {
    if (observerHandle) {
      observerHandle.disconnect();
      observerHandle = null;
      eventHandles.forEach((handle) => handle.disconnect());
      eventHandles = [];
    }
    mediaHandles.forEach((handle) => handle.disconnect());
    mediaHandles.clear();
    switchedRules.length = 0;
    isRootDamaged = false;
    pendingNodes.clear();
    removedNodes.clear();
    restyledNodes.clear();
  }

  function paintSheetsAndRoot(theme, siteProfile, customCss) {
    const html = doc.documentElement;
    html.setAttribute('data-safari-boost', 'on');
    html.setAttribute('data-safari-boost-mode', theme.isDark ? 'dark' : 'light');
    if (siteProfile && siteProfile.id !== 'generic') {
      html.setAttribute('data-safari-boost-site', siteProfile.id);
    } else {
      html.removeAttribute('data-safari-boost-site');
    }
    if (theme.tuning.preserveWhiteProductCards) {
      html.setAttribute('data-safari-boost-product-frames', 'on');
    } else {
      html.removeAttribute('data-safari-boost-product-frames');
    }
    for (const sheet of compileStylesheets(theme, siteProfile, customCss)) {
      upsertStyle(doc, sheet.id, sheet.css);
    }
  }

  /**
   * Repaints from the page's own styles: drops all previous paint, then captures and maps the tree.
   * Transitions are suppressed meanwhile, since a running one would make computed colors stale.
   */
  function repaintDocument(theme, siteProfile, customCss) {
    activeCustomCss = customCss;
    switchedRules.length = 0;
    withGuard(TRANSITION_GUARD_CSS, () => {
      releaseAll();
      artworkPaints = new Map();
      blindPseudoReads = MAX_BLIND_PSEUDO_READS;
      inlineRepaints = new WeakMap();
      paintSheetsAndRoot(theme, siteProfile, customCss);
      if (!doc.body) return;
      refreshPageStyles();
      stylesReadAt = Date.now();
      whileReading([doc.body], () => captureSubtree(doc.body));
      interpretSubtree(doc.body, theme.colors.bg0);
      refreshStateSheets();
      // Commit the painted styles before transitions come back, or they would animate from the old ones
      void doc.body.offsetHeight;
    });
    if (doc.body) noteReadStates([doc.body]);
  }

  function revertAll() {
    stopObserver();
    internalMutation = true;
    try {
      releaseAll();
      if (doc.body) stripCopiesIn(doc.body);
      removeAllStyles(doc);
      const html = doc.documentElement;
      if (html) {
        html.removeAttribute('data-safari-boost');
        html.removeAttribute('data-safari-boost-mode');
        html.removeAttribute('data-safari-boost-site');
        html.removeAttribute('data-safari-boost-product-frames');
      }
      activeTheme = null;
      activeProfile = null;
      pageStyles = null;
      stateProps = new Set();
    } finally {
      internalMutation = false;
    }
  }

  function execute(plan) {
    if (!doc || !doc.documentElement) {
      return Err(DomError.DocumentUnavailable());
    }

    return tryCatchResult(
      () =>
        match(plan, {
          Revert: () => {
            revertAll();
            return { applied: false, mappedCount: 0 };
          },
          PaintEarly: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              paintSheetsAndRoot(theme, siteProfile, customCss);
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
          PaintFull: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              repaintDocument(theme, siteProfile, customCss);
              ensureObserver();
              if (observerHandle && observerHandle.takeRecords) observerHandle.takeRecords();
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
        }),
      (err) => DomError.ExecutionFailed(String(err && err.message ? err.message : err))
    );
  }

  return Object.freeze({
    execute,
    isActive: () => Boolean(activeTheme),
    mappedCount: () => mappedElements.size,
  });
}
