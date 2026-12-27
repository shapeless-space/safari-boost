/**
 * DOM Interpreter: executes pure `RenderPlan` and `SurfaceDecision` ADTs against a `DomPort`.
 * Records every element's original inline styles & computed snapshot in a `WeakMap` for
 * 100% idempotent live re-theming and clean teardown.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, isOk, tryCatchResult } from '../foundation/result.js';
import { parseCssColor } from '../domain/color.js';
import {
  decideBackground,
  decideBackgroundImage,
  decideBlendMode,
  decideBorder,
  decideBoxShadow,
  decideText,
  isProtectedMedia,
} from '../domain/surface.js';
import { STYLE_IDS, compileStylesheets } from './stylesheet.js';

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

const TRACKED_PROPS = Object.freeze([
  ['backgroundColor', 'background-color'],
  ['color', 'color'],
  ['borderTopColor', 'border-top-color'],
  ['borderRightColor', 'border-right-color'],
  ['borderBottomColor', 'border-bottom-color'],
  ['borderLeftColor', 'border-left-color'],
  ['backgroundImage', 'background-image'],
  ['boxShadow', 'box-shadow'],
  ['mixBlendMode', 'mix-blend-mode'],
]);

function restoreProp(el, cssProp, orig) {
  if (!el.style) return;
  if (orig.value) {
    el.style.setProperty(cssProp, orig.value, orig.priority || '');
  } else {
    el.style.removeProperty(cssProp);
  }
}

function upsertStyle(doc, id, css) {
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
    if (host) host.appendChild(el);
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
  const snapshots = new WeakMap();
  const mappedElements = new Set();

  let activeTheme = null;
  let activeProfile = null;
  let observerHandle = null;
  let pendingNodes = new Set();
  let frameScheduled = false;
  let internalMutation = false;

  function captureSnapshot(el) {
    const existing = snapshots.get(el);
    if (existing) return existing;

    const computed = win.getComputedStyle(el) || {};
    const hadStyleAttr = el.hasAttribute('style');
    const inlineProps = {};
    for (const [camel, cssProp] of TRACKED_PROPS) {
      inlineProps[camel] = {
        value: el.style ? el.style.getPropertyValue(cssProp) : '',
        priority: el.style ? el.style.getPropertyPriority(cssProp) : '',
      };
    }

    const record = {
      hadStyleAttr,
      inlineProps,
      computed: {
        backgroundColor: computed.backgroundColor || '',
        color: computed.color || '',
        borderTopColor: computed.borderTopColor || '',
        borderRightColor: computed.borderRightColor || '',
        borderBottomColor: computed.borderBottomColor || '',
        borderLeftColor: computed.borderLeftColor || '',
        borderTopWidth: computed.borderTopWidth || '0px',
        borderRightWidth: computed.borderRightWidth || '0px',
        borderBottomWidth: computed.borderBottomWidth || '0px',
        borderLeftWidth: computed.borderLeftWidth || '0px',
        backgroundImage: computed.backgroundImage || 'none',
        boxShadow: computed.boxShadow || 'none',
        mixBlendMode: computed.mixBlendMode || 'normal',
        fontSize: computed.fontSize || '16px',
      },
      effectiveBgColor: null,
    };
    snapshots.set(el, record);
    return record;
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

  function interpretElement(el, parentBgColor) {
    if (!el || el.nodeType !== 1 || !activeTheme) return parentBgColor;
    const tag = String(el.tagName || '').toUpperCase();
    if (SKIP_TAGS.has(tag)) return parentBgColor;
    if (el.getAttribute('data-safari-boost-style') === '1') return parentBgColor;
    if (tag === 'HTML' || tag === 'BODY') return activeTheme.colors.bg0;

    const rec = captureSnapshot(el);
    const orig = rec.computed;

    if (activeProfile && activeProfile.shouldPreserve(el)) {
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    if (isProtectedMedia(tag, orig.backgroundImage)) {
      // Never color-remap media, but still neutralize darkening mix-blend-mode over dark surfaces
      const mediaBlend = decideBlendMode(orig.mixBlendMode, parentBgColor, activeTheme);
      match(mediaBlend, {
        RemapBlendMode: ({ value }) => {
          el.style.setProperty('mix-blend-mode', value, 'important');
          mappedElements.add(el);
          el.setAttribute('data-sb-mapped', '1');
        },
        _: () => {
          if (mappedElements.has(el)) restoreProp(el, 'mix-blend-mode', rec.inlineProps.mixBlendMode);
        },
      });
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    const isInteractive = INTERACTIVE_TAGS.has(tag) || el.getAttribute('role') === 'button';
    const isLink = tag === 'A';
    const isLargeText = (parseFloat(orig.fontSize) || 16) >= 24;

    let touched = false;
    let effectiveBgColor = parentBgColor;

    // 1. Background decision
    const bgDecision = decideBackground(orig.backgroundColor, activeTheme, { isInteractive });
    match(bgDecision, {
      RemapSolid: ({ color, css }) => {
        el.style.setProperty('background-color', css, 'important');
        effectiveBgColor = color;
        touched = true;
      },
      Transparent: () => {
        if (mappedElements.has(el)) restoreProp(el, 'background-color', rec.inlineProps.backgroundColor);
      },
      Preserve: () => {
        const parsed = parseCssColor(orig.backgroundColor);
        if (isOk(parsed)) effectiveBgColor = parsed.value;
      },
      RemapGradient: () => {},
      RemapShadow: () => {},
      RemapBlendMode: () => {},
    });

    // 1b. Blend mode neutralization (prevents blacked-out wrappers/badges over dark surfaces)
    const blendDecision = decideBlendMode(orig.mixBlendMode, parentBgColor, activeTheme);
    match(blendDecision, {
      RemapBlendMode: ({ value }) => {
        el.style.setProperty('mix-blend-mode', value, 'important');
        touched = true;
      },
      _: () => {
        if (mappedElements.has(el)) restoreProp(el, 'mix-blend-mode', rec.inlineProps.mixBlendMode);
      },
    });

    // 2. Gradient decision
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    match(gradDecision, {
      RemapGradient: ({ css }) => {
        el.style.setProperty('background-image', css, 'important');
        touched = true;
      },
      _: () => {},
    });

    // 3. Text decision (WCAG AA contrast-verified against effectiveBgColor)
    const textDecision = decideText(orig.color, effectiveBgColor, activeTheme, { isLink, isLargeText });
    match(textDecision, {
      RemapSolid: ({ css }) => {
        el.style.setProperty('color', css, 'important');
        touched = true;
      },
      _: () => {},
    });

    // 4. Visible borders
    const sides = [
      ['borderTopColor', 'border-top-color', orig.borderTopWidth],
      ['borderRightColor', 'border-right-color', orig.borderRightWidth],
      ['borderBottomColor', 'border-bottom-color', orig.borderBottomWidth],
      ['borderLeftColor', 'border-left-color', orig.borderLeftWidth],
    ];
    for (const [camel, cssProp, width] of sides) {
      if (parseFloat(width) > 0) {
        const borderDecision = decideBorder(orig[camel], effectiveBgColor, activeTheme);
        match(borderDecision, {
          RemapSolid: ({ css }) => {
            el.style.setProperty(cssProp, css, 'important');
            touched = true;
          },
          _: () => {},
        });
      }
    }

    // 5. Box shadow decision
    const shadowDecision = decideBoxShadow(orig.boxShadow, activeTheme);
    match(shadowDecision, {
      RemapShadow: ({ css }) => {
        el.style.setProperty('box-shadow', css, 'important');
        touched = true;
      },
      _: () => {},
    });

    rec.effectiveBgColor = effectiveBgColor;
    if (touched) {
      mappedElements.add(el);
      el.setAttribute('data-sb-mapped', '1');
    }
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

  function flushPending() {
    frameScheduled = false;
    if (!activeTheme) {
      pendingNodes.clear();
      return;
    }
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();
    internalMutation = true;
    try {
      for (const node of batch) {
        if (node && node.nodeType === 1 && node.isConnected) {
          interpretSubtree(node, inheritedBgColor(node));
        }
      }
    } finally {
      internalMutation = false;
    }
  }

  function ensureObserver() {
    if (observerHandle || !doc.documentElement) return;
    observerHandle = win.observeMutations(doc.documentElement, (records) => {
      if (internalMutation || !activeTheme) return;
      let queued = false;
      for (const rec of records) {
        if (rec.type === 'childList' && rec.addedNodes) {
          for (let i = 0; i < rec.addedNodes.length; i++) {
            const node = rec.addedNodes[i];
            if (node && node.nodeType === 1 && node.getAttribute('data-safari-boost-style') !== '1') {
              pendingNodes.add(node);
              queued = true;
            }
          }
        }
      }
      if (queued && !frameScheduled) {
        frameScheduled = true;
        win.scheduleFrame(flushPending);
      }
    });
  }

  function stopObserver() {
    if (observerHandle) {
      observerHandle.disconnect();
      observerHandle = null;
    }
    pendingNodes.clear();
    frameScheduled = false;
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

  function revertAll() {
    stopObserver();
    internalMutation = true;
    try {
      for (const el of mappedElements) {
        const rec = snapshots.get(el);
        if (rec) {
          for (const [camel, cssProp] of TRACKED_PROPS) {
            restoreProp(el, cssProp, rec.inlineProps[camel]);
          }
          if (!rec.hadStyleAttr && (!el.style || !el.style.cssText)) {
            el.removeAttribute('style');
          }
        }
        el.removeAttribute('data-sb-mapped');
      }
      mappedElements.clear();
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
              paintSheetsAndRoot(theme, siteProfile, customCss);
              if (doc.body) {
                interpretSubtree(doc.body, theme.colors.bg0);
              }
              ensureObserver();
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
